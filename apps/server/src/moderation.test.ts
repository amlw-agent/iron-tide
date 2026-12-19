// Chat report delivery (stored first, emailed with retries) and moderation (bans, the operator commands).
import { beforeAll, afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://game:game@localhost:5432/game_test";
process.env.AUTH_RATE_LIMIT_PER_MIN = "1000";
process.env.APPLE_BUNDLE_ID = "com.johntyler.irontide";
process.env.GOOGLE_WEB_CLIENT_ID = "web-client.apps.googleusercontent.com";
process.env.MODERATOR_EMAIL = "mod@mod.dev";
const { buildApp } = await import("./index");
const { migrate, pool } = await import("./db");
const { setKeySet, BANNED_MESSAGE } = await import("./auth");
const { createMailer, setMailer } = await import("./mailer");
const { settled } = await import("./background");
const { notifyReport, retryReportNotifications, REPORT_NOTIFY_MAX_ATTEMPTS } = await import("./safety");
const { runModeration, banUser } = await import("./moderation");
const { passOverdue } = await import("./games");
const { caller, lastCode, signIn } = await import("./test-helpers");

let app: Awaited<ReturnType<typeof buildApp>>;
let call: ReturnType<typeof caller>;
let key: CryptoKey;

beforeAll(async () => {
  await migrate();
  await pool.query("truncate users, games, outbox, email_codes, chat_reports, bans cascade");
  const pair = await generateKeyPair("RS256");
  key = pair.privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "test", alg: "RS256" };
  setKeySet("apple", createLocalJWKSet({ keys: [jwk] }));
  setKeySet("google", createLocalJWKSet({ keys: [jwk] }));
  app = await buildApp();
  await app.ready();
  call = caller(app);
});
afterAll(async () => { setKeySet("apple", null); setKeySet("google", null); setMailer(createMailer()); await app.close(); await pool.end(); });
afterEach(() => { vi.restoreAllMocks(); setMailer(createMailer()); });

const idToken = (p: "apple" | "google", claims: Record<string, unknown>) =>
  new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: "test" })
    .setIssuer(p === "apple" ? "https://appleid.apple.com" : "https://accounts.google.com")
    .setAudience(p === "apple" ? "com.johntyler.irontide" : "web-client.apps.googleusercontent.com")
    .setIssuedAt().setExpirationTime("10m").sign(key);
const social = async (p: "apple" | "google", claims: Record<string, unknown>) =>
  call("POST", `/auth/${p}`, undefined, { idToken: await idToken(p, claims), device: { platform: "ios" } });
const emailSignIn = async (email: string) => {
  await call("POST", "/auth/email/start", undefined, { email });
  return call("POST", "/auth/email/verify", undefined, { email, code: await lastCode(email) });
};

/** A fake real mail provider for report emails: records them, or fails with a provider status. Sign-in codes still go to the outbox. */
function fakeProvider(fail: number | null = null) {
  const sent: { to: string; subject: string; text: string }[] = [];
  const outbox = createMailer();
  setMailer({ name: "http", send: async (m) => {
    if (!m.subject.startsWith("Iron Tide chat report")) return outbox.send(m);
    if (fail) throw new Error(`mail provider ${fail}`);
    sent.push(m);
  } });
  return sent;
}

/** Two players in a running game; Ben says something, Ann reports it. */
async function reportedGame(tag: string) {
  const ann = await signIn(app, `ann@${tag}.dev`, "Ann"), ben = await signIn(app, `ben@${tag}.dev`, "Ben");
  const g = (await call("POST", "/games", ann.accessToken, { name: `Game ${tag}`, power: "J", seats: { G: "bot", A: "bot", R: "bot" } })).body;
  await call("POST", "/games/join", ben.accessToken, { code: g.inviteCode, power: "B" });
  await call("POST", `/games/${g.id}/start`, ann.accessToken);
  await call("POST", `/games/${g.id}/action`, ben.accessToken, { action: { type: "chat", from: "B", channel: "all", text: `rude words ${tag}` } });
  const msg = (await call("GET", `/games/${g.id}`, ann.accessToken)).body.state.chat.at(-1);
  const report = (id: number = msg.id) => call("POST", `/games/${g.id}/report`, ann.accessToken, { messageId: id, reason: "rude" });
  return { ann, ben, gameId: g.id as string, msg, report };
}
const row = async (id: number) => (await pool.query("select * from chat_reports where id = $1", [id])).rows[0];
const due = (id: number) => pool.query("update chat_reports set next_notify_at = now() - interval '1 second' where id = $1", [id]);

describe("report delivery", () => {
  it("stores the report, answers, then emails the moderator", async () => {
    const sent = fakeProvider();
    const t = await reportedGame("deliver");
    const r = await t.report();
    expect(r.status).toBe(200);
    await settled();
    expect(await row(r.body.id)).toMatchObject({ notify_state: "sent", notify_attempts: 1, last_error: null, text: "rude words deliver" });
    expect((await row(r.body.id)).notified_at).toBeTruthy();
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ to: "mod@mod.dev", subject: `Iron Tide chat report #${r.body.id}` });
    expect(sent[0]!.text).toContain(`@${t.ben.user.handle}`);
    expect(sent[0]!.text).toContain("rude words deliver");
    expect(await retryReportNotifications()).toBe(0); // nothing left to send
  });
  it("answers success when the provider fails, then a retry succeeds", async () => {
    fakeProvider(503);
    const t = await reportedGame("retry");
    const r = await t.report();
    expect(r.status).toBe(200);
    await settled();
    const failed = await row(r.body.id);
    expect(failed).toMatchObject({ notify_state: "retrying", notify_attempts: 1, last_error: "provider status 503", notified_at: null });
    expect(failed.next_notify_at.getTime()).toBeGreaterThan(Date.now()); // backed off
    expect(await retryReportNotifications()).toBe(0); // not due yet
    const sent = fakeProvider();
    await due(r.body.id);
    expect(await retryReportNotifications()).toBe(1);
    expect(await row(r.body.id)).toMatchObject({ notify_state: "sent", notify_attempts: 2, last_error: null });
    expect(sent).toHaveLength(1);
  });
  it("gives up after the cap and logs a line without the message, emails or IPs", async () => {
    fakeProvider(500);
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const t = await reportedGame("cap");
    const { body: { id } } = await t.report();
    await settled();
    for (let i = 1; i < REPORT_NOTIFY_MAX_ATTEMPTS; i++) { await due(id); await retryReportNotifications(); }
    expect(await row(id)).toMatchObject({ notify_state: "failed", notify_attempts: REPORT_NOTIFY_MAX_ATTEMPTS, next_notify_at: null, last_error: "provider status 500" });
    const lines = errors.mock.calls.map((c) => c.join(" "));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toContain(`chat report #${id}`);
    expect(lines[0]).toContain(`after ${REPORT_NOTIFY_MAX_ATTEMPTS} attempts`);
    for (const secret of ["rude words", "@", "mod.dev", t.ben.user.handle]) expect(lines[0]).not.toContain(secret);
    await due(id);
    expect(await retryReportNotifications()).toBe(0); // given up for good
  });
  it("records that no mail provider is set, and sends once one is", async () => {
    setMailer(createMailer()); // the outbox stub
    const t = await reportedGame("noprov");
    const { body: { id } } = await t.report();
    await settled();
    expect(await row(id)).toMatchObject({ notify_state: "no_provider", notified_at: null, last_error: "no mail provider configured" });
    expect(await retryReportNotifications()).toBe(0); // still no provider: nothing to retry
    const sent = fakeProvider();
    expect(await retryReportNotifications()).toBeGreaterThanOrEqual(1);
    expect(await row(id)).toMatchObject({ notify_state: "sent" });
    expect(sent.some((m) => m.subject === `Iron Tide chat report #${id}`)).toBe(true);
  });
  it("never sends one report twice at once", async () => {
    const sent = fakeProvider();
    const t = await reportedGame("twice");
    const { body: { id } } = await t.report();
    await Promise.all([notifyReport(id), notifyReport(id), settled()]);
    expect(sent.filter((m) => m.subject.endsWith(`#${id}`))).toHaveLength(1);
  });
});

describe("bans", () => {
  it("refuses each banned identity at sign-in: Apple, Google, a verified email, an emailed code", async () => {
    const a = await social("apple", { sub: "apple-ban-1", email: "Banned@Ban.dev", email_verified: "true" });
    expect(a.status).toBe(200);
    const g = await social("google", { sub: "google-ban-1", email: "other@ban.dev", email_verified: true });
    expect(g.status).toBe(200);
    await banUser(a.body.user.id, "other");
    await banUser(g.body.user.id, "other");

    const again = await social("apple", { sub: "apple-ban-1" });
    expect(again).toMatchObject({ status: 403, body: { error: BANNED_MESSAGE } });
    // a new Google account with the banned address can't make a fresh account
    expect((await social("google", { sub: "google-new", email: "banned@ban.dev", email_verified: true })).status).toBe(403);
    // ... but the same address unverified isn't trusted either way, so it gets a separate new account
    expect((await social("google", { sub: "google-unverified", email: "banned@ban.dev", email_verified: false })).status).toBe(200);
    expect((await social("google", { sub: "google-ban-1" })).status).toBe(403);
    expect((await emailSignIn("banned@ban.dev")).status).toBe(403);
    expect((await emailSignIn("other@ban.dev")).status).toBe(403);
    // nothing new was created for the banned address
    expect((await pool.query("select count(*)::int as n from users where email = 'banned@ban.dev'")).rows[0].n).toBe(1);
  });
  it("stops existing sessions, and the refresh token", async () => {
    const p = await signIn(app, "sess@ban.dev");
    expect((await call("GET", "/me", p.accessToken)).status).toBe(200);
    // a ban row alone (sessions not yet deleted) already locks the session out
    await pool.query("insert into bans (user_id, handle, reason_category) values ($1, $2, 'other')", [p.user.id, p.user.handle]);
    expect((await call("GET", "/me", p.accessToken)).status).toBe(401);
    expect((await call("GET", "/games", p.accessToken)).status).toBe(401);
    expect((await call("POST", "/auth/refresh", undefined, { refreshToken: p.refreshToken })).status).toBe(401);
    // banUser also signs them out everywhere
    const q = await signIn(app, "sess2@ban.dev");
    await banUser(q.user.id, "other");
    expect((await pool.query("select 1 from sessions where user_id = $1", [q.user.id])).rowCount).toBe(0);
    expect((await call("GET", "/me", q.accessToken)).status).toBe(401);
  });
  it("gives a banned player's seats to the CPU, as when leaving", async () => {
    const host = await signIn(app, "host@seat.dev"), bad = await signIn(app, "bad@seat.dev");
    const g = (await call("POST", "/games", bad.accessToken, { name: "Seats", power: "J", seats: { G: "bot", A: "bot", R: "bot" } })).body;
    await call("POST", "/games/join", host.accessToken, { code: g.inviteCode, power: "B" });
    await call("POST", `/games/${g.id}/start`, bad.accessToken);
    const lobby = (await call("POST", "/games", bad.accessToken, { name: "Bad lobby", power: "G" })).body;
    await banUser(bad.user.id, "other"); // banned on their own turn (Japan), as host
    expect((await pool.query("select 1 from games where id = $1", [lobby.id])).rowCount).toBe(0);
    const gr = (await pool.query("select host_id, turn_deadline <= now() as due from games where id = $1", [g.id])).rows[0];
    expect(gr).toEqual({ host_id: host.user.id, due: true });
    expect((await pool.query("select kind, user_id from seats where game_id = $1 and power = 'J'", [g.id])).rows[0]).toEqual({ kind: "bot", user_id: null });
    await passOverdue();
    expect((await call("GET", `/games/${g.id}`, host.accessToken)).body.state.active).toBe("B");
  });
  it("unban restores access to the same account", async () => {
    const a = await social("apple", { sub: "apple-unban", email: "un@ban.dev", email_verified: true });
    await banUser(a.body.user.id, "other");
    expect((await social("apple", { sub: "apple-unban" })).status).toBe(403);
    const out: string[] = [];
    expect(await runModeration(["unban", a.body.user.handle], (l) => out.push(l))).toBe(0);
    const back = await social("apple", { sub: "apple-unban" });
    expect(back.status).toBe(200);
    expect(back.body).toMatchObject({ created: false, user: { id: a.body.user.id } });
    expect((await call("GET", "/me", back.body.accessToken)).status).toBe(200);
    expect((await emailSignIn("un@ban.dev")).body.user.id).toBe(a.body.user.id);
  });
  it("lets a ban with an expiry run out", async () => {
    const a = await social("apple", { sub: "apple-expiry" });
    await banUser(a.body.user.id, "other", { days: 1 });
    expect((await social("apple", { sub: "apple-expiry" })).status).toBe(403);
    await pool.query("update bans set expires_at = now() - interval '1 minute' where user_id = $1", [a.body.user.id]);
    expect((await social("apple", { sub: "apple-expiry" })).status).toBe(200);
  });
  it("still blocks the identities after the banned account is deleted", async () => {
    const a = await social("apple", { sub: "apple-gone", email: "gone@ban.dev", email_verified: true });
    await banUser(a.body.user.id, "other");
    const { deleteAccount } = await import("./accounts");
    await deleteAccount(a.body.user.id);
    expect((await social("apple", { sub: "apple-gone" })).status).toBe(403);
    expect((await emailSignIn("gone@ban.dev")).status).toBe(403);
  });
  it("keeps banned identities only as hashes", async () => {
    const a = await social("apple", { sub: "apple-hashed", email: "hashed@ban.dev", email_verified: true });
    const id = await banUser(a.body.user.id, "other");
    const { rows } = await pool.query("select * from ban_identities where ban_id = $1 order by provider", [id]);
    expect(rows.map((r) => r.provider)).toEqual(["apple", "email"]);
    const { banHash } = await import("./auth");
    expect(rows.map((r) => r.subject_hash)).toEqual([banHash("apple", "apple-hashed"), banHash("email", "hashed@ban.dev")]);
    const dump = JSON.stringify(rows);
    expect(dump).not.toContain("apple-hashed");
    expect(dump).not.toContain("hashed@ban.dev");
  });
});

describe("the outbox log line", () => {
  it("names no address, subject or code", async () => {
    setMailer(createMailer());
    const logs = vi.spyOn(console, "log").mockImplementation(() => {});
    await call("POST", "/auth/email/start", undefined, { email: "Quiet.Person@Log.dev" });
    const t = await reportedGame("log");
    await t.report();
    await settled();
    const lines = logs.mock.calls.map((c) => c.join(" ")).filter((l) => l.includes("[mail:outbox]"));
    expect(lines.length).toBeGreaterThanOrEqual(3); // sign-in codes and the report
    expect(lines.some((l) => l.includes("(sign-in code)"))).toBe(true);
    expect(lines.some((l) => l.includes("(chat report)"))).toBe(true);
    for (const l of lines) {
      expect(l).not.toMatch(/[^\s@]+@[^\s@]+\.[a-z]+/i); // no email address
      expect(l).not.toMatch(/\b\d{6}\b/); // no sign-in code
      expect(l).not.toContain("rude words");
      expect(l).not.toContain("Game log");
    }
  });
});

describe("moderation commands", () => {
  const run = async (...args: string[]) => { const out: string[] = []; const code = await runModeration(args, (l) => out.push(l)); return { code, text: out.join("\n") }; };

  it("lists, shows, bans from and resolves reports, printing no email addresses", async () => {
    fakeProvider();
    const t = await reportedGame("cli");
    // a second message from Ben, for the second report below (#194: one report per player per message, a repeat is 409)
    await call("POST", `/games/${t.gameId}/action`, t.ben.accessToken, { action: { type: "chat", from: "B", channel: "all", text: "more words cli" } });
    const msg2 = (await call("GET", `/games/${t.gameId}`, t.ann.accessToken)).body.state.chat.at(-1).id as number;
    const { body: { id } } = await t.report();
    await settled();
    const list = await run("list-reports");
    expect(list.code).toBe(0);
    expect(list.text).toContain(`#${id}`);
    expect(list.text).toContain("rude words cli");
    expect(list.text).toContain(`@${t.ben.user.handle} reported by @${t.ann.user.handle}`);
    expect(list.text).toContain("emailed");
    const show = await run("show-report", String(id));
    expect(show.code).toBe(0);
    expect(show.text).toContain(`moderation ban ${t.ben.user.handle} --category <harassment|hate|spam|cheating|other> --report ${id}`);
    for (const r of [list, show]) expect(r.text).not.toMatch(/@[\w.-]+\.dev/);

    const ban = await run("ban", `@${t.ben.user.handle}`, "--category", "hate", "--note", "Slurs in chat", "--report", String(id));
    expect(ban.code).toBe(0);
    expect(ban.text).toContain(`Banned @${t.ben.user.handle}`);
    expect(ban.text).toContain("1 sign-in identity blocked"); // the emailed-code identity and the same address, once
    expect(await row(id)).toMatchObject({ status: "actioned" });
    expect((await run("list-reports")).text).not.toContain(`#${id} `);
    expect((await run("list-reports", "--all")).text).toContain(`#${id} `);
    expect((await run("ban", t.ben.user.id, "--category", "spam")).text).toContain("already banned");
    expect((await call("GET", "/me", t.ben.accessToken)).status).toBe(401);
    expect((await emailSignIn(`ben@cli.dev`)).status).toBe(403);
    const bans = await run("list-bans");
    expect(bans.text).toContain(`@${t.ben.user.handle}`);
    expect(bans.text).toContain("Slurs in chat");
    expect(bans.text).toContain(`report #${id}`);
    expect(bans.text).not.toContain("ben@cli.dev");

    expect((await run("unban", t.ben.user.handle)).code).toBe(0);
    expect((await run("list-bans")).text).not.toContain(`@${t.ben.user.handle}`);
    expect((await run("list-bans", "--all")).text).toContain("lifted");
    expect((await emailSignIn(`ben@cli.dev`)).status).toBe(200);

    // a second report, dismissed
    const second = (await t.report(msg2)).body.id;
    expect((await run("resolve-report", String(second), "--dismiss", "--note", "banter")).text).toBe(`Report #${second} dismissed.`);
    expect(await row(second)).toMatchObject({ status: "dismissed", resolution: "banter" });
  });
  it("checks its arguments", async () => {
    expect((await run("ban", "nobody_here", "--category", "spam")).code).toBe(1);
    const p = await signIn(app, "args@cli.dev");
    expect((await run("ban", p.user.handle)).code).toBe(2); // no reason
    expect((await run("ban", p.user.handle, "--category", "spam", "--days", "-3")).code).toBe(2);
    expect((await run("unban", p.user.handle)).code).toBe(1); // not banned
    expect((await run("show-report", "abc")).code).toBe(2);
    expect((await run("resolve-report", "999999")).code).toBe(1);
    expect((await run("frobnicate")).code).toBe(2);
    expect((await run("help")).text).toContain("Usage: node server.mjs moderation");
    expect((await call("GET", "/me", p.accessToken)).status).toBe(200); // nothing happened to them
  });
  it("deletes a banned player's account on request, keeping the ban", async () => {
    const a = await social("apple", { sub: "apple-del-req", email: "Req@Del.dev", email_verified: true });
    const handle = a.body.user.handle;
    await run("ban", handle, "--category", "harassment", "--note", "Abuse");
    // the request has to come from an address on the account
    expect((await run("delete-account", handle)).code).toBe(2);
    const wrong = await run("delete-account", handle, "--confirm-email", "someone@else.dev");
    expect(wrong.code).toBe(1);
    expect(wrong.text).not.toContain("req@del.dev");
    expect((await pool.query("select 1 from users where id = $1", [a.body.user.id])).rowCount).toBe(1);

    const ok = await run("delete-account", handle, "--confirm-email", "REQ@del.dev");
    expect(ok).toEqual({ code: 0, text: `Deleted @${handle}. Their ban stays in force: the blocked sign-in identities are kept as hashes only.` });
    // personal data gone ...
    expect((await pool.query("select 1 from users where id = $1", [a.body.user.id])).rowCount).toBe(0);
    expect((await pool.query("select 1 from identities where user_id = $1 or subject = 'apple-del-req'", [a.body.user.id])).rowCount).toBe(0);
    const ban = (await pool.query("select * from bans where reason_category = 'harassment' and created_at > now() - interval '1 minute' order by id desc limit 1")).rows[0];
    expect(ban).toMatchObject({ user_id: null, handle: null, note: null, reason_category: "harassment" }); // B3
    expect(JSON.stringify((await pool.query("select * from ban_identities where ban_id = $1", [ban.id])).rows)).not.toMatch(/req@del\.dev|apple-del-req/i);
    // ... and the ban still holds against the same Apple ID and address
    expect((await social("apple", { sub: "apple-del-req" })).status).toBe(403);
    expect((await emailSignIn("req@del.dev")).status).toBe(403);
    expect((await run("list-bans")).text).toContain(`ban #${ban.id}  - (account deleted)`);
  });
  it("can delete without an email check when told to", async () => {
    const p = await signIn(app, "nocheck@del.dev");
    expect((await run("delete-account", p.user.handle, "--no-email-check")).text).toBe(`Deleted @${p.user.handle}.`);
    expect((await pool.query("select 1 from users where id = $1", [p.user.id])).rowCount).toBe(0);
  });
});
