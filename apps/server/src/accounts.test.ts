import crypto from "node:crypto";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://game:game@localhost:5432/game_test";
process.env.AUTH_RATE_LIMIT_PER_MIN = "1000";
process.env.APPLE_BUNDLE_ID = "com.johntyler.irontide";
process.env.APPLE_SERVICE_ID = "com.johntyler.irontide.web";
process.env.GOOGLE_WEB_CLIENT_ID = "web-client.apps.googleusercontent.com";
const { buildApp } = await import("./index");
const { migrate, pool } = await import("./db");
const { setKeySet, hashPassword } = await import("./auth");
const { passOverdue } = await import("./games");
const { caller, lastCode, signIn } = await import("./test-helpers");

let app: Awaited<ReturnType<typeof buildApp>>;
let call: ReturnType<typeof caller>;
let key: CryptoKey;
const otherKey = (await generateKeyPair("RS256")).privateKey;

beforeAll(async () => {
  await migrate();
  await pool.query("truncate users, games, outbox, email_codes cascade");
  const pair = await generateKeyPair("RS256");
  key = pair.privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "test", alg: "RS256" };
  setKeySet("apple", createLocalJWKSet({ keys: [jwk] }));
  setKeySet("google", createLocalJWKSet({ keys: [jwk] }));
  app = await buildApp();
  call = caller(app);
});
afterAll(async () => { setKeySet("apple", null); setKeySet("google", null); await app.close(); await pool.end(); });

const idToken = (p: "apple" | "google", claims: Record<string, unknown>, opts: { aud?: string; signWith?: CryptoKey; exp?: string } = {}) =>
  new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: "test" })
    .setIssuer(p === "apple" ? "https://appleid.apple.com" : "https://accounts.google.com")
    .setAudience(opts.aud ?? (p === "apple" ? "com.johntyler.irontide" : "web-client.apps.googleusercontent.com"))
    .setIssuedAt().setExpirationTime(opts.exp ?? "10m").sign(opts.signWith ?? key);

describe("email code sign-in", () => {
  it("sends a code and signs in with it once", async () => {
    expect((await call("POST", "/auth/email/start", undefined, { email: "Cara@Test.dev" })).status).toBe(200);
    const code = await lastCode("cara@test.dev");
    const r = await call("POST", "/auth/email/verify", undefined, { email: "cara@test.dev", code, device: { platform: "ios", label: "iPhone" } });
    expect(r.status).toBe(200);
    expect(r.body.created).toBe(true);
    expect(r.body.user.email).toBe("cara@test.dev");
    expect(r.body.user.handle).toMatch(/^cara_\d{4}$/);
    expect(r.body.accessToken).toBeTruthy();
    expect(r.body.refreshToken).toBeTruthy();
    // a code works once
    expect((await call("POST", "/auth/email/verify", undefined, { email: "cara@test.dev", code })).status).toBe(401);
  });
  it("locks a code after too many wrong guesses", async () => {
    await call("POST", "/auth/email/start", undefined, { email: "dan@test.dev" });
    const code = await lastCode("dan@test.dev");
    const wrong = code === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) expect((await call("POST", "/auth/email/verify", undefined, { email: "dan@test.dev", code: wrong })).status).toBe(401);
    expect((await call("POST", "/auth/email/verify", undefined, { email: "dan@test.dev", code })).status).toBe(401);
  });
  it("rejects an expired code", async () => {
    await call("POST", "/auth/email/start", undefined, { email: "eve@test.dev" });
    const code = await lastCode("eve@test.dev");
    await pool.query("update email_codes set expires_at = now() - interval '1 second' where email = 'eve@test.dev'");
    expect((await call("POST", "/auth/email/verify", undefined, { email: "eve@test.dev", code })).status).toBe(401);
  });
  it("answers the same for unknown addresses and rejects bad ones", async () => {
    expect((await call("POST", "/auth/email/start", undefined, { email: "nobody@test.dev" })).status).toBe(200);
    expect((await call("POST", "/auth/email/start", undefined, { email: "not-an-email" })).status).toBe(400);
  });
});

describe("Apple and Google sign-in", () => {
  it("creates an account from Apple, with the name the app passes on", async () => {
    const t = await idToken("apple", { sub: "apple-001", email: "relay@privaterelay.appleid.com", email_verified: "true" });
    const r = await call("POST", "/auth/apple", undefined, { idToken: t, name: "Fay" });
    expect(r.status).toBe(200);
    expect(r.body.created).toBe(true);
    expect(r.body.user.name).toBe("Fay");
    const again = await call("POST", "/auth/apple", undefined, { idToken: await idToken("apple", { sub: "apple-001" }) });
    expect(again.body.user.id).toBe(r.body.user.id);
    expect(again.body.created).toBe(false);
  });
  it("accepts the web Services ID as an Apple audience and checks the nonce", async () => {
    const nonce = "n-123";
    const hashed = crypto.createHash("sha256").update(nonce).digest("hex");
    const t = await idToken("apple", { sub: "apple-002", nonce: hashed }, { aud: "com.johntyler.irontide.web" });
    expect((await call("POST", "/auth/apple", undefined, { idToken: t, nonce })).status).toBe(200);
    expect((await call("POST", "/auth/apple", undefined, { idToken: t, nonce: "other" })).status).toBe(401);
  });
  it("links Google to the account with the same verified email", async () => {
    const viaCode = await signIn(app, "gus@test.dev");
    const t = await idToken("google", { sub: "g-77", email: "gus@test.dev", email_verified: true, name: "Gus G" });
    const r = await call("POST", "/auth/google", undefined, { idToken: t });
    expect(r.status).toBe(200);
    expect(r.body.user.id).toBe(viaCode.user.id);
    const ids = (await pool.query("select provider from identities where user_id = $1 order by provider", [viaCode.user.id])).rows.map((x) => x.provider);
    expect(ids).toEqual(["email", "google"]);
  });
  it("does not link on an unverified email", async () => {
    const viaCode = await signIn(app, "hal@test.dev");
    const t = await idToken("google", { sub: "g-88", email: "hal@test.dev", email_verified: false });
    const r = await call("POST", "/auth/google", undefined, { idToken: t });
    expect(r.body.user.id).not.toBe(viaCode.user.id);
    expect(r.body.user.email).toBe(null);
  });
  it("rejects a wrong audience, a bad signature and an expired token", async () => {
    expect((await call("POST", "/auth/google", undefined, { idToken: await idToken("google", { sub: "x" }, { aud: "someone-else" }) })).status).toBe(401);
    expect((await call("POST", "/auth/apple", undefined, { idToken: await idToken("apple", { sub: "x" }, { signWith: otherKey }) })).status).toBe(401);
    expect((await call("POST", "/auth/apple", undefined, { idToken: await idToken("apple", { sub: "x" }, { exp: "-1m" }) })).status).toBe(401);
    expect((await call("POST", "/auth/apple", undefined, { idToken: "garbage" })).status).toBe(401);
  });
  it("publishes which providers are set up", async () => {
    expect((await call("GET", "/auth/config")).body).toEqual({
      email: true, apple: { serviceId: "com.johntyler.irontide.web" }, google: { clientId: "web-client.apps.googleusercontent.com" } });
  });
});

describe("sessions", () => {
  it("refreshes, rotating the refresh token", async () => {
    const s = await signIn(app, "ivy@test.dev");
    const r = await call("POST", "/auth/refresh", undefined, { refreshToken: s.refreshToken });
    expect(r.status).toBe(200);
    expect(r.body.refreshToken).not.toBe(s.refreshToken);
    expect((await call("GET", "/me", r.body.accessToken)).status).toBe(200);
    expect((await call("GET", "/me", s.accessToken)).status).toBe(401); // the old access token is replaced
    expect((await call("POST", "/auth/refresh", undefined, { refreshToken: s.refreshToken })).status).toBe(401);
  });
  it("expires access tokens", async () => {
    const s = await signIn(app, "jon@test.dev");
    await pool.query("update sessions set access_expires_at = now() - interval '1 second' where user_id = $1", [s.user.id]);
    expect((await call("GET", "/me", s.accessToken)).status).toBe(401);
  });
  it("lists devices and signs one out", async () => {
    const web = await signIn(app, "kim@test.dev", undefined, "web");
    const phone = await signIn(app, "kim@test.dev", undefined, "ios");
    const list = (await call("GET", "/me/sessions", web.accessToken)).body.sessions;
    expect(list.map((x: any) => x.platform).sort()).toEqual(["ios", "web"]);
    const other = list.find((x: any) => !x.current);
    expect((await call("DELETE", `/me/sessions/${other.id}`, web.accessToken)).status).toBe(200);
    expect((await call("GET", "/me", phone.accessToken)).status).toBe(401);
    expect((await call("POST", "/auth/logout", web.accessToken)).status).toBe(200);
    expect((await call("GET", "/me", web.accessToken)).status).toBe(401);
  });
  it("still signs in a legacy password account, but offers no registration", async () => {
    await pool.query("insert into users (email, name, handle, pass_hash) values ('old@test.dev', 'Old', 'old_timer', $1)", [hashPassword("password1")]);
    expect((await call("POST", "/auth/login", undefined, { email: "old@test.dev", password: "password1" })).status).toBe(200);
    expect((await call("POST", "/auth/login", undefined, { email: "old@test.dev", password: "nope" })).status).toBe(401);
    expect((await call("POST", "/auth/register", undefined, { email: "n@test.dev", password: "password1", name: "N" })).status).toBe(404);
  });
});

describe("the account", () => {
  it("changes handle, name and avatar, with checks", async () => {
    const a = await signIn(app, "lou@test.dev");
    const b = await signIn(app, "max@test.dev");
    expect((await call("PATCH", "/me", a.accessToken, { handle: "Lou_The_Great" })).body.user.handle).toBe("lou_the_great");
    expect((await call("PATCH", "/me", b.accessToken, { handle: "lou_the_great" })).status).toBe(409);
    expect((await call("PATCH", "/me", b.accessToken, { handle: "no spaces" })).status).toBe(400);
    expect((await call("PATCH", "/me", b.accessToken, { avatar: "dragon" })).status).toBe(400);
    expect((await call("PATCH", "/me", b.accessToken, { avatar: "eagle", name: "Max" })).body.user).toMatchObject({ avatar: "eagle", name: "Max" });
  });
  it("imports a device profile once and summarizes it", async () => {
    const a = await signIn(app, "ned@test.dev");
    const wars = [
      { id: "w1", finishedAt: "2026-12-01T10:00:00Z", power: "G", result: "win", rounds: 9, winner: "Axis", reason: "Capitals", html: "<html>big</html>" },
      { id: "w2", finishedAt: "2026-12-02T10:00:00Z", power: "B", result: "loss", rounds: 12, winner: "Axis", reason: "" },
      { id: "bad", finishedAt: "nope", power: "G", result: "win" },
    ];
    expect((await call("POST", "/me/profile/wars", a.accessToken, { wars })).body.added).toBe(2);
    expect((await call("POST", "/me/profile/wars", a.accessToken, { wars })).body.added).toBe(0);
    const p = (await call("GET", "/me/profile", a.accessToken)).body;
    expect(p.wars.map((w: any) => w.id)).toEqual(["w2", "w1"]);
    expect(p.wars[0].html).toBeUndefined();
    expect(p.summary.total).toEqual({ wins: 1, losses: 1, draws: 0, played: 2 });
    expect(p.summary.byTeam.Axis.wins).toBe(1);
  });
});

describe("online wars in the profile", () => {
  it("records a finished online game once for each human player", async () => {
    const { newGame } = await import("@game/engine");
    const { recordOnlineWar } = await import("./accounts");
    const a = await signIn(app, "sam@test.dev");
    const state = { ...newGame(7, {}), winner: "Axis", winReason: "Test", round: 6 } as any;
    const seats = [{ power: "G", kind: "human", user_id: a.user.id }, { power: "J", kind: "human", user_id: a.user.id }, { power: "B", kind: "bot", user_id: null }] as any;
    const db = await pool.connect();
    try { await recordOnlineWar(db, "00000000-0000-0000-0000-000000000001", state, seats); await recordOnlineWar(db, "00000000-0000-0000-0000-000000000001", state, seats); }
    finally { db.release(); }
    const p = (await call("GET", "/me/profile", a.accessToken)).body;
    expect(p.wars).toHaveLength(1);
    expect(p.wars[0]).toMatchObject({ power: "J", team: "Axis", result: "win", rounds: 6 }) // first power in turn order, as on devices;
  });
});

describe("deleting an account", () => {
  it("removes the person; their running game continues with the CPU", async () => {
    const host = await signIn(app, "oli@test.dev", "Oli");
    const guest = await signIn(app, "pia@test.dev", "Pia");
    const g = (await call("POST", "/games", host.accessToken, { name: "Doomed", power: "J", seats: { G: "bot", A: "bot", R: "bot" } })).body;
    await call("POST", "/games/join", guest.accessToken, { code: g.inviteCode, power: "B" });
    await call("POST", `/games/${g.id}/start`, host.accessToken);
    // a lobby the guest hosts disappears
    const lobby = (await call("POST", "/games", guest.accessToken, { name: "Pia's lobby", power: "G" })).body;

    expect((await call("DELETE", "/me", guest.accessToken)).status).toBe(200);
    expect((await call("GET", "/me", guest.accessToken)).status).toBe(401);
    expect((await pool.query("select 1 from users where email = 'pia@test.dev'")).rowCount).toBe(0);
    expect((await pool.query("select 1 from identities where subject = 'pia@test.dev'")).rowCount).toBe(0);
    expect((await pool.query("select 1 from outbox where to_email = 'pia@test.dev'")).rowCount).toBe(0);
    expect((await pool.query("select 1 from games where id = $1", [lobby.id])).rowCount).toBe(0);

    const v = (await call("GET", `/games/${g.id}`, host.accessToken)).body;
    expect(v.seats.find((s: any) => s.power === "B")).toMatchObject({ kind: "bot", userName: null });
    expect(v.status).toBe("active");
  });
  it("hands the host role on, and the CPU plays a deleted player's turn", async () => {
    const host = await signIn(app, "quin@test.dev");
    const guest = await signIn(app, "rex@test.dev");
    const g = (await call("POST", "/games", host.accessToken, { name: "Handover", power: "J", seats: { G: "bot", A: "bot", R: "bot" } })).body;
    await call("POST", "/games/join", guest.accessToken, { code: g.inviteCode, power: "B" });
    await call("POST", `/games/${g.id}/start`, host.accessToken);
    expect((await call("DELETE", "/me", host.accessToken)).status).toBe(200); // host deleted on their own turn (Japan)
    const row = (await pool.query("select host_id, turn_deadline <= now() as due from games where id = $1", [g.id])).rows[0];
    expect(row.host_id).toBe(guest.user.id);
    expect(row.due).toBe(true);
    await passOverdue();
    const v = (await call("GET", `/games/${g.id}`, guest.accessToken)).body;
    expect(v.state.active).toBe("B"); // Japan (now CPU) was passed, the turn reached the remaining human
  });
});
