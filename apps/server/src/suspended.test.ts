// A3 hardening, synthetic data only: replayed ID tokens, concurrent requests, a failure mid-way, and that the path never
// issues a session or token. Apple's endpoints are mocked; the key is a throwaway made here.
import crypto, { generateKeyPairSync } from "node:crypto";
import { beforeAll, afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://game:game@localhost:5432/game_test";
process.env.AUTH_RATE_LIMIT_PER_MIN = "1000";
process.env.APPLE_BUNDLE_ID = "com.johntyler.irontide";
// A throwaway key standing in for a Sign in with Apple key, so sign-in stores a (synthetic, mocked) token to revoke.
process.env.APPLE_SIGNIN_KEY_ID = "SYNTHETIC1"; process.env.APPLE_TEAM_ID = "TEAMID1234";
process.env.APPLE_SIGNIN_KEY = generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey.export({ type: "pkcs8", format: "pem" }).toString();
const { buildApp } = await import("./index");
const { migrate, pool } = await import("./db");
const { setKeySet } = await import("./auth");
const { banUser } = await import("./moderation");
const { setAppleFetch } = await import("./apple");
const { settled } = await import("./background");
const { caller } = await import("./test-helpers");

let app: Awaited<ReturnType<typeof buildApp>>;
let call: ReturnType<typeof caller>;
let key: CryptoKey;
const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const revokes: string[] = [];
setAppleFetch(async (url, init) => {
  if (url.endsWith("/auth/revoke")) revokes.push(new URLSearchParams(init.body).get("token")!);
  return { status: 200, json: async () => (url.endsWith("/auth/token") ? { refresh_token: "synthetic-refresh" } : {}) };
});

beforeAll(async () => {
  await migrate();
  await pool.query("truncate users, games, outbox, email_codes, bans, apple_tokens, apple_revocations, used_id_tokens cascade");
  const pair = await generateKeyPair("RS256");
  key = pair.privateKey;
  setKeySet("apple", createLocalJWKSet({ keys: [{ ...(await exportJWK(pair.publicKey)), kid: "test", alg: "RS256" }] }));
  app = await buildApp();
  await app.ready();
  call = caller(app);
});
afterAll(async () => {
  for (const k of ["APPLE_SIGNIN_KEY_ID", "APPLE_TEAM_ID", "APPLE_SIGNIN_KEY"]) delete process.env[k];
  setKeySet("apple", null); setAppleFetch(null); await app.close(); await pool.end();
});
afterEach(() => { vi.restoreAllMocks(); revokes.length = 0; });

const token = (sub: string, nonce: string) =>
  new SignJWT({ sub, nonce: sha256(nonce) }).setProtectedHeader({ alg: "RS256", kid: "test" }).setJti(crypto.randomUUID())
    .setIssuer("https://appleid.apple.com").setAudience("com.johntyler.irontide").setIssuedAt().setExpirationTime("10m").sign(key);
async function suspended(sub: string) {
  const r = await call("POST", "/auth/apple", undefined, { idToken: await token(sub, "s"), nonce: "s", authorizationCode: "c", device: { platform: "ios" } });
  await settled();
  await banUser(r.body.user.id, "harassment");
  return r.body.user.id as string;
}
const del = async (idToken: string, nonce = "d") => call("POST", "/auth/delete-suspended", undefined, { provider: "apple", idToken, nonce });
const exists = async (id: string) => !!(await pool.query("select 1 from users where id = $1", [id])).rowCount;
const tokenCount = async () => (await pool.query("select (select count(*) from sessions)::int as s, (select count(*) from devices)::int as d")).rows[0];

describe("delete-suspended", () => {
  it("never issues a session or token, on success or failure", async () => {
    const id = await suspended("s-none");
    const before = await tokenCount();
    for (const r of [await del("garbage"), await del(await token("s-none", "x"), "y"), await del(await token("s-none", "d"))]) {
      for (const k of ["accessToken", "refreshToken", "token", "user"]) expect(r.body[k]).toBeUndefined();
    }
    expect(await exists(id)).toBe(false);
    expect((await tokenCount()).s).toBeLessThanOrEqual(before.s); // only the deleted account's sign-in went
  });
  it("rejects a replayed ID token", async () => {
    const id = await suspended("s-replay");
    const t = await token("s-replay", "d");
    // first use: refused for another reason after the token is claimed (not suspended yet → lift the ban first)
    await pool.query("update bans set lifted_at = now() where user_id = $1", [id]);
    expect((await del(t)).body).toMatchObject({ code: "not_suspended" });
    await banUser(id, "spam");
    // the same token again: refused as a replay, nothing deleted
    expect(await del(t)).toMatchObject({ status: 401, body: { code: "replayed" } });
    expect(await exists(id)).toBe(true);
    // a fresh token works
    expect((await del(await token("s-replay", "d"))).body).toEqual({ ok: true, deleted: true });
    // only a hash of the token is kept, until it expires
    const row = (await pool.query("select * from used_id_tokens where token_hash = $1", [sha256(t)])).rows[0];
    expect(row.expires_at.getTime()).toBeGreaterThan(Date.now());
    expect(JSON.stringify((await pool.query("select * from used_id_tokens")).rows)).not.toContain(t.slice(0, 40));
  });
  it("gives exactly one deletion and one clean error for two simultaneous requests", async () => {
    const id = await suspended("s-race");
    const [a, b] = await Promise.all([del(await token("s-race", "d")), del(await token("s-race", "d"))]);
    const statuses = [a.status, b.status].sort();
    expect(statuses[0]).toBe(200);
    expect([404, 409]).toContain(statuses[1]);
    const loser = a.status === 200 ? b : a;
    expect(["in_progress", "not_found", "already_deleted"]).toContain(loser.body.code);
    expect(await exists(id)).toBe(false);
    expect(revokes).toEqual(["synthetic-refresh"]); // revoked once
    const ban = (await pool.query("select user_id, handle, note from bans where reason_category = 'harassment' order by id desc limit 1")).rows[0];
    expect(ban).toEqual({ user_id: null, handle: null, note: null });
  });
  it("rolls back cleanly when the database fails after the Apple revocation, and a retry completes", async () => {
    const id = await suspended("s-fail");
    try {
      expect((await pool.query("select count(*)::int as n from apple_tokens where user_id = $1", [id])).rows[0].n).toBe(1);
      // simulate a database error inside the deletion transaction
      await pool.query(`create or replace function it_test_fail() returns trigger language plpgsql as $$ begin raise exception 'synthetic failure'; end $$`);
      await pool.query(`create trigger it_test_fail before delete on users for each row when (old.id = '${id}') execute function it_test_fail()`);
      const errors = vi.spyOn(console, "error").mockImplementation(() => {});
      const r = await del(await token("s-fail", "d"));
      expect(r.status).toBe(500);
      expect(revokes).toEqual(["synthetic-refresh"]); // Apple was asked first
      // nothing was deleted, the ban is intact, no half-deleted state
      expect(await exists(id)).toBe(true);
      expect((await pool.query("select count(*)::int as n from identities where user_id = $1", [id])).rows[0].n).toBe(1);
      expect((await pool.query("select user_id, handle from bans where user_id = $1", [id])).rows[0].user_id).toBe(id);
      // the revoked token is already gone (Apple confirmed it); nothing left half-done
      expect((await pool.query("select count(*)::int as n from apple_tokens where user_id = $1", [id])).rows[0].n).toBe(0);
      expect((await pool.query("select count(*)::int as n from apple_revocations")).rows[0].n).toBe(0);
      errors.mockRestore();
      await pool.query("drop trigger it_test_fail on users");
      // retrying with a fresh token completes
      expect((await del(await token("s-fail", "d"))).body).toEqual({ ok: true, deleted: true });
      expect(await exists(id)).toBe(false);
    } finally {
      await pool.query("drop trigger if exists it_test_fail on users");
      await pool.query("drop function if exists it_test_fail()");
    }
  });
  it("after a deletion that committed but whose answer was lost, the status check (and a retry) says it was deleted", async () => {
    const id = await suspended("s-lost");
    const sent = await token("s-lost", "d");
    // the server processes and commits; the client never sees this answer (dropped by the network)
    void (await del(sent));
    expect(await exists(id)).toBe(false);
    // the old proof is refused: it was used once already
    expect((await call("POST", "/auth/delete-suspended/status", undefined, { provider: "apple", idToken: sent, nonce: "d" })).body).toMatchObject({ code: "replayed" });
    // Check status with a fresh proof: deleted
    const st = await call("POST", "/auth/delete-suspended/status", undefined, { provider: "apple", idToken: await token("s-lost", "d"), nonce: "d" });
    expect(st).toEqual({ status: 200, body: { status: "deleted" } });
    // a retry of the deletion itself with a fresh proof says so too, rather than "nothing to delete"
    expect(await del(await token("s-lost", "d"))).toMatchObject({ status: 404, body: { code: "already_deleted", error: "This account has already been deleted." } });
  });
  it("the status check is read-only, issues nothing and tells only the holder of the proof", async () => {
    const id = await suspended("s-status");
    const before = await tokenCount();
    const st = await call("POST", "/auth/delete-suspended/status", undefined, { provider: "apple", idToken: await token("s-status", "d"), nonce: "d" });
    expect(st.body).toEqual({ status: "exists", suspended: true });
    expect(await exists(id)).toBe(true);
    expect(await tokenCount()).toEqual(before);
    // no account and no ban for this identity
    expect((await call("POST", "/auth/delete-suspended/status", undefined, { provider: "apple", idToken: await token("s-nobody", "d"), nonce: "d" })).body).toEqual({ status: "none" });
    // without a valid proof it says nothing about anyone
    expect((await call("POST", "/auth/delete-suspended/status", undefined, { provider: "apple", idToken: "not.a.jwt", nonce: "d" })).status).toBe(401);
    expect((await call("POST", "/auth/delete-suspended/status", undefined, { provider: "apple" })).status).toBe(400);
  });
  it("after a deletion and a B2 purge of the ended ban, the status check says none, the same as never existed", async () => {
    const id = await suspended("s-purged");
    const banId = (await pool.query("select id from bans where user_id = $1", [id])).rows[0].id;
    expect((await del(await token("s-purged", "d"))).body).toEqual({ ok: true, deleted: true });
    const status = async (sub: string) => (await call("POST", "/auth/delete-suspended/status", undefined, { provider: "apple", idToken: await token(sub, "d"), nonce: "d" })).body;
    expect(await status("s-purged")).toEqual({ status: "deleted" });
    // the ban is lifted long ago, then the retention purge runs (flag on in this test only)
    await pool.query("update bans set lifted_at = now() - interval '91 days' where id = $1", [banId]);
    const { scheduledBanPurge } = await import("./moderation");
    process.env.BAN_RETENTION_PURGE = "1";
    vi.spyOn(console, "log").mockImplementation(() => {});
    try { expect(await scheduledBanPurge()).toBeGreaterThanOrEqual(1); } finally { delete process.env.BAN_RETENTION_PURGE; }
    expect((await pool.query("select 1 from bans where id = $1", [banId])).rowCount).toBe(0);
    expect(await status("s-purged")).toEqual({ status: "none" });
    expect(await status("s-never-existed")).toEqual({ status: "none" }); // indistinguishable, by design
  });
  it("logs nothing personal", async () => {
    const id = await suspended("s-logs");
    const lines: string[] = [];
    const logged = await buildApp({ logStream: { write: (l: string) => { lines.push(l); } } });
    const logs = vi.spyOn(console, "log").mockImplementation((...a) => { lines.push(a.join(" ")); });
    try {
      const t = await token("s-logs", "d");
      expect((await logged.inject({ method: "POST", url: "/auth/delete-suspended", payload: { provider: "apple", idToken: t, nonce: "d" } })).statusCode).toBe(200);
      const all = lines.join("\n");
      for (const secret of [t.slice(0, 30), "s-logs", id]) expect(all).not.toContain(secret);
      expect(all).toContain("/auth/delete-suspended");
    } finally { logs.mockRestore(); await logged.close(); }
  });
});
