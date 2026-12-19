// Draft proposals on top of #175, synthetic data only: A3 (a suspended player deletes their account from the sign-in
// screen), B3/B2 (ban categories, clearing on deletion, the off-by-default retention purge) and C2 (re-encrypting
// Apple tokens after a key rotation).
import crypto, { generateKeyPairSync } from "node:crypto";
import { beforeAll, afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://game:game@localhost:5432/game_test";
process.env.AUTH_RATE_LIMIT_PER_MIN = "1000";
process.env.APPLE_BUNDLE_ID = "com.johntyler.irontide";
process.env.GOOGLE_WEB_CLIENT_ID = "web-client.apps.googleusercontent.com";
const { buildApp } = await import("./index");
const { migrate, pool } = await import("./db");
const { setKeySet, BANNED_MESSAGE } = await import("./auth");
const { banUser, runModeration, purgeEndedBans, scheduledBanPurge, reencryptAppleTokens } = await import("./moderation");
const { appleSigninConfig, openToken, sealToken } = await import("./apple");
const { caller, lastCode, signIn } = await import("./test-helpers");

let app: Awaited<ReturnType<typeof buildApp>>;
let call: ReturnType<typeof caller>;
let key: CryptoKey;
const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

beforeAll(async () => {
  await migrate();
  await pool.query("truncate users, games, outbox, email_codes, chat_reports, bans, apple_tokens, apple_revocations cascade");
  const pair = await generateKeyPair("RS256");
  key = pair.privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "test", alg: "RS256" };
  setKeySet("apple", createLocalJWKSet({ keys: [jwk] }));
  setKeySet("google", createLocalJWKSet({ keys: [jwk] }));
  app = await buildApp();
  await app.ready();
  call = caller(app);
});
afterAll(async () => { setKeySet("apple", null); setKeySet("google", null); await app.close(); await pool.end(); });
afterEach(() => { vi.restoreAllMocks(); delete process.env.BAN_RETENTION_PURGE; delete process.env.BAN_RETENTION_DAYS; });

const appleToken = (sub: string, nonce?: string) => {
  const t = new SignJWT({ sub, ...(nonce ? { nonce: sha256(nonce) } : {}) }).setProtectedHeader({ alg: "RS256", kid: "test" }).setJti(crypto.randomUUID())
    .setIssuer("https://appleid.apple.com").setAudience("com.johntyler.irontide").setIssuedAt().setExpirationTime("10m");
  return t.sign(key);
};
const appleSignIn = async (sub: string) => call("POST", "/auth/apple", undefined, { idToken: await appleToken(sub), device: { platform: "ios" } });
const sessions = async (userId: string) => (await pool.query("select count(*)::int as n from sessions where user_id = $1", [userId])).rows[0].n;
const exists = async (userId: string) => !!(await pool.query("select 1 from users where id = $1", [userId])).rowCount;

describe("A3: a suspended player deletes their account from the sign-in screen", () => {
  it("tells the apps the sign-in was refused because of a suspension", async () => {
    const a = await appleSignIn("a3-flag");
    await banUser(a.body.user.id, "spam");
    expect(await appleSignIn("a3-flag")).toMatchObject({ status: 403, body: { error: BANNED_MESSAGE, suspended: true } });
  });
  it("deletes a suspended Apple account on a fresh ID token, without issuing a session", async () => {
    const a = await appleSignIn("a3-apple");
    const id = a.body.user.id;
    const banId = await banUser(id, "harassment", { note: "synthetic" });
    const logs = vi.spyOn(console, "log").mockImplementation(() => {});
    const r = await call("POST", "/auth/delete-suspended", undefined, { provider: "apple", idToken: await appleToken("a3-apple", "n-1"), nonce: "n-1" });
    expect(r).toEqual({ status: 200, body: { ok: true, deleted: true } }); // no tokens of any kind
    expect(await exists(id)).toBe(false);
    expect(await sessions(id)).toBe(0);
    // the ban stays, unlinked, so the same Apple ID still can't come back
    expect((await pool.query("select user_id, handle, note, reason_category from bans where id = $1", [banId])).rows[0])
      .toEqual({ user_id: null, handle: null, note: null, reason_category: "harassment" });
    expect((await appleSignIn("a3-apple")).status).toBe(403);
    const lines = logs.mock.calls.map((c) => c.join(" ")).filter((l) => l.startsWith("moderation:"));
    expect(lines).toEqual(["moderation: a suspended account was deleted at the player's request (sign-in: apple)"]);
  });
  it("a ban made before migration 10 keeps its text as the note and loses it with the account (additive migration)", async () => {
    const a = await appleSignIn("b3-legacy");
    const id = a.body.user.id;
    // what candidate 1's code writes: free text in "reason", no category or note (the column default gives 'other')
    const { rows: [b] } = await pool.query("insert into bans (user_id, handle, reason) values ($1, $2, 'legacy words') returning id, reason_category", [id, a.body.user.handle]);
    expect(b.reason_category).toBe("other");
    const out: string[] = [];
    await runModeration(["list-bans"], (l) => out.push(l));
    expect(out.join("\n")).toContain('note: "legacy words"');
    const r = await call("POST", "/auth/delete-suspended", undefined, { provider: "apple", idToken: await appleToken("b3-legacy", "n-l"), nonce: "n-l" });
    expect(r.status).toBe(200);
    expect((await pool.query("select user_id, handle, note, reason, reason_category from bans where id = $1", [b.id])).rows[0])
      .toEqual({ user_id: null, handle: null, note: null, reason: null, reason_category: "other" });
  });
  it("needs the nonce, a valid token, a suspended account, and never creates one", async () => {
    const a = await appleSignIn("a3-checks");
    const id = a.body.user.id;
    // not suspended: refused, account and its session untouched
    const before = await sessions(id);
    expect((await call("POST", "/auth/delete-suspended", undefined, { provider: "apple", idToken: await appleToken("a3-checks", "n"), nonce: "n" })).status).toBe(409);
    expect(await exists(id)).toBe(true);
    expect(await sessions(id)).toBe(before);
    await banUser(id, "spam");
    expect((await call("POST", "/auth/delete-suspended", undefined, { provider: "apple", idToken: await appleToken("a3-checks", "n") })).status).toBe(400); // no nonce
    expect((await call("POST", "/auth/delete-suspended", undefined, { provider: "apple", idToken: await appleToken("a3-checks", "n"), nonce: "other" })).status).toBe(401);
    expect((await call("POST", "/auth/delete-suspended", undefined, { provider: "apple", idToken: "not.a.jwt", nonce: "n" })).status).toBe(401);
    expect(await exists(id)).toBe(true);
    // an identity with no account: nothing created
    const users = (await pool.query("select count(*)::int as n from users")).rows[0].n;
    expect((await call("POST", "/auth/delete-suspended", undefined, { provider: "apple", idToken: await appleToken("a3-nobody", "n"), nonce: "n" })).status).toBe(404);
    expect((await pool.query("select count(*)::int as n from users")).rows[0].n).toBe(users);
  });
  it("deletes a suspended email-code account with a fresh code", async () => {
    const p = await signIn(app, "a3@mail.dev");
    await banUser(p.user.id, "hate");
    expect((await call("POST", "/auth/email/start", undefined, { email: "a3@mail.dev" })).status).toBe(200);
    const code = await lastCode("a3@mail.dev");
    expect((await call("POST", "/auth/delete-suspended", undefined, { provider: "email", email: "a3@mail.dev", code: code === "000000" ? "111111" : "000000" })).status).toBe(401);
    const r = await call("POST", "/auth/delete-suspended", undefined, { provider: "email", email: "A3@mail.dev", code });
    expect(r.body).toEqual({ ok: true, deleted: true });
    expect(await exists(p.user.id)).toBe(false);
  });
  it("is rate-limited like sign-in", async () => {
    process.env.AUTH_RATE_LIMIT_PER_MIN = "3";
    const limited = await buildApp();
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 4; i++) statuses.push((await limited.inject({ method: "POST", url: "/auth/delete-suspended", payload: { provider: "apple" } })).statusCode);
      expect(statuses).toEqual([400, 400, 400, 429]);
    } finally { process.env.AUTH_RATE_LIMIT_PER_MIN = "1000"; await limited.close(); }
  });
});

describe("B3: categories, and clearing on deletion", () => {
  it("keeps only the category, dates and hashes after the banned account is deleted", async () => {
    const a = await appleSignIn("b3-del");
    const out: string[] = [];
    expect(await runModeration(["ban", a.body.user.handle, "--category", "cheating", "--note", "Synthetic note"], (l) => out.push(l))).toBe(0);
    const banId = (await pool.query("select id from bans where user_id = $1", [a.body.user.id])).rows[0].id;
    expect(await runModeration(["delete-account", a.body.user.handle, "--no-email-check"], () => {})).toBe(0);
    const row = (await pool.query("select * from bans where id = $1", [banId])).rows[0];
    expect(row).toMatchObject({ user_id: null, handle: null, note: null, reason_category: "cheating" });
    expect((await pool.query("select count(*)::int as n from ban_identities where ban_id = $1", [banId])).rows[0].n).toBe(1);
  });
  it("refuses a ban without a known category", async () => {
    const p = await signIn(app, "b3-cat@mail.dev");
    const out: string[] = [];
    expect(await runModeration(["ban", p.user.handle, "--category", "rude"], (l) => out.push(l))).toBe(2);
    expect(await runModeration(["ban", p.user.handle, "--note", "only a note"], (l) => out.push(l))).toBe(2);
    await expect(banUser(p.user.id, "rude" as any)).rejects.toThrow("unknown ban category");
  });
});

describe("B2: the retention purge (off by default)", () => {
  async function bans() {
    const mk = async (tag: string) => banUser((await signIn(app, `b2-${tag}@mail.dev`)).user.id, "spam");
    const ids = { lifted91: await mk("l91"), expired91: await mk("e91"), lifted10: await mk("l10"), active: await mk("act"), activeExpiring: await mk("exp") };
    await pool.query("update bans set lifted_at = now() - interval '91 days' where id = $1", [ids.lifted91]);
    await pool.query("update bans set expires_at = now() - interval '91 days' where id = $1", [ids.expired91]);
    await pool.query("update bans set lifted_at = now() - interval '10 days' where id = $1", [ids.lifted10]);
    await pool.query("update bans set expires_at = now() + interval '30 days' where id = $1", [ids.activeExpiring]);
    return ids;
  }
  const left = async (ids: Record<string, number>) => {
    const { rows } = await pool.query("select id from bans where id = any($1)", [Object.values(ids)]);
    const have = new Set(rows.map((r) => Number(r.id)));
    return Object.keys(ids).filter((k) => have.has(Number(ids[k]))).sort();
  };

  it("does nothing while the flag is unset", async () => {
    await pool.query("delete from bans");
    const ids = await bans();
    expect(await scheduledBanPurge()).toBe(0);
    expect(await left(ids)).toEqual(["active", "activeExpiring", "expired91", "lifted10", "lifted91"]);
  });
  it("with the flag on, deletes bans that ended over 90 days ago and keeps the rest", async () => {
    await pool.query("delete from bans");
    const ids = await bans();
    const lifted91Hashes = (await pool.query("select count(*)::int as n from ban_identities where ban_id = $1", [ids.lifted91])).rows[0].n;
    expect(lifted91Hashes).toBe(1);
    process.env.BAN_RETENTION_PURGE = "1";
    vi.spyOn(console, "log").mockImplementation(() => {});
    expect(await scheduledBanPurge()).toBe(2);
    expect(await left(ids)).toEqual(["active", "activeExpiring", "lifted10"]);
    expect((await pool.query("select count(*)::int as n from ban_identities where ban_id = any($1)", [[ids.lifted91, ids.expired91]])).rows[0].n).toBe(0);
    process.env.BAN_RETENTION_DAYS = "5";
    expect(await scheduledBanPurge()).toBe(1); // lifted 10 days ago; active bans are never purged
    expect(await left(ids)).toEqual(["active", "activeExpiring"]);
  });
  it("runs from the operator command as a dry run unless --apply", async () => {
    await pool.query("delete from bans");
    const ids = await bans();
    const out: string[] = [];
    expect(await runModeration(["purge-ended-bans"], (l) => out.push(l))).toBe(0);
    expect(out.pop()).toBe("Dry run: 2 ban(s) ended more than 90 days ago. Add --apply to delete them.");
    expect((await left(ids)).length).toBe(5);
    expect(await purgeEndedBans(90, true)).toBe(2);
    expect(await runModeration(["purge-ended-bans", "--apply"], (l) => out.push(l))).toBe(0);
    expect(out.pop()).toBe("Deleted 2 ban(s) that ended more than 90 days ago.");
    expect(await left(ids)).toEqual(["active", "activeExpiring", "lifted10"]);
  });
});

describe("C2: re-encrypting Apple tokens under the current key", () => {
  const pem = () => generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
  const A = { id: "KEYAAAAAAA", key: pem() }, B = { id: "KEYBBBBBBB", key: pem() }, C = { id: "KEYCCCCCCC", key: pem() };
  const use = (cur: typeof A, prev?: typeof A) => {
    process.env.APPLE_SIGNIN_KEY_ID = cur.id; process.env.APPLE_SIGNIN_KEY = cur.key; process.env.APPLE_TEAM_ID = "TEAMID1234";
    if (prev) { process.env.APPLE_SIGNIN_KEY_ID_PREVIOUS = prev.id; process.env.APPLE_SIGNIN_KEY_PREVIOUS = prev.key; }
    else { delete process.env.APPLE_SIGNIN_KEY_ID_PREVIOUS; delete process.env.APPLE_SIGNIN_KEY_PREVIOUS; }
    return appleSigninConfig()!;
  };
  afterAll(() => { for (const k of ["APPLE_SIGNIN_KEY_ID", "APPLE_SIGNIN_KEY", "APPLE_TEAM_ID", "APPLE_SIGNIN_KEY_ID_PREVIOUS", "APPLE_SIGNIN_KEY_PREVIOUS"]) delete process.env[k]; });

  it("re-encrypts previous-key tokens only with --apply, leaving current and unreadable ones", async () => {
    await pool.query("delete from apple_tokens; delete from apple_revocations");
    const u1 = (await signIn(app, "c2-one@mail.dev")).user.id, u2 = (await signIn(app, "c2-two@mail.dev")).user.id;
    // synthetic tokens: two under A (one stored, one queued), one under B, one under C (gone)
    const a = use(A), c = use(C), b = use(B, A);
    await pool.query("insert into apple_tokens (user_id, client_id, token_enc, key_id) values ($1,'com.johntyler.irontide',$2,$3)", [u1, sealToken(a, "synthetic-A1"), A.id]);
    await pool.query("insert into apple_tokens (user_id, client_id, token_enc, key_id) values ($1,'com.johntyler.irontide',$2,$3)", [u2, sealToken(b, "synthetic-B1"), B.id]);
    await pool.query("insert into apple_tokens (user_id, client_id, token_enc, key_id) values ($1,'com.johntyler.irontide.web',$2,$3)", [u2, sealToken(c, "synthetic-C1"), C.id]);
    await pool.query("insert into apple_revocations (client_id, token_enc, key_id) values ('com.johntyler.irontide',$1,$2)", [sealToken(a, "synthetic-A2"), A.id]);

    const out: string[] = [];
    expect(await runModeration(["reencrypt-apple-tokens"], (l) => out.push(l))).toBe(0);
    expect(out).toEqual(["1 under the current key, 2 under the previous key, 1 unreadable (under a key that is no longer set).",
      "Dry run: add --apply to re-encrypt the previous-key tokens under the current key."]);
    expect((await pool.query("select count(*)::int as n from apple_tokens where key_id = $1", [A.id])).rows[0].n).toBe(1); // unchanged
    out.length = 0;
    expect(await runModeration(["reencrypt-apple-tokens", "--apply"], (l) => out.push(l))).toBe(0);
    expect(out[1]).toBe("Re-encrypted 2 under the current key.");
    for (const l of out) expect(l).not.toMatch(/synthetic/);
    // now readable with B alone, and the same tokens
    const onlyB = use(B);
    const { rows } = await pool.query("select token_enc, key_id from apple_tokens where user_id = $1 union all select token_enc, key_id from apple_revocations", [u1]);
    expect(rows.map((r) => [r.key_id, openToken(onlyB, r.key_id, r.token_enc)]).sort()).toEqual([[B.id, "synthetic-A1"], [B.id, "synthetic-A2"]]);
    expect((await reencryptAppleTokens(true))).toMatchObject({ previous: 0, unreadable: 1 }); // C's token stays unreadable
  });
  it("does nothing without the configuration", async () => {
    for (const k of ["APPLE_SIGNIN_KEY_ID", "APPLE_SIGNIN_KEY", "APPLE_TEAM_ID"]) delete process.env[k];
    const out: string[] = [];
    expect(await runModeration(["reencrypt-apple-tokens", "--apply"], (l) => out.push(l))).toBe(1);
    expect(out[0]).toContain("isn't configured");
  });
});
