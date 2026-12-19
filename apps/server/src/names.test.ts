// Names other players see: new ones are checked by the engine's name filter, stored ones are starred out for others.
import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { generateKeyPairSync } from "node:crypto";
import { SignJWT, createLocalJWKSet, exportJWK, generateKeyPair } from "jose";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://game:game@localhost:5432/game_test";
process.env.AUTH_RATE_LIMIT_PER_MIN = "1000";
process.env.APPLE_BUNDLE_ID = "com.johntyler.irontide";
process.env.GOOGLE_WEB_CLIENT_ID = "web-client.apps.googleusercontent.com";
const { privateKey: apnsKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
process.env.APNS_KEY = apnsKey.export({ type: "pkcs8", format: "pem" }).toString();
process.env.APNS_KEY_ID = "ABC123DEFG";
process.env.APNS_TEAM_ID = "K2D5T4JT6T";
const { buildApp } = await import("./index");
const { migrate, pool } = await import("./db");
const { setKeySet } = await import("./auth");
const { setPushSender, pushesSettled } = await import("./push");
const { NAME_MESSAGE, REPORT_EMAIL } = await import("@game/engine");
const { caller, lastCode, signIn } = await import("./test-helpers");
const { viewerRef } = await import("./refs");

// Offensive examples are ROT13 here, as in the engine's tests, so none sits in plain text.
const r = (s: string) => s.replace(/[a-z]/gi, (c) => String.fromCharCode(c.charCodeAt(0) + (c.toLowerCase() < "n" ? 13 : -13)));
const BAD = r("snttbg"), BAD2 = r("fyhg");
const stars = (s: string) => "*".repeat(s.length);

let app: Awaited<ReturnType<typeof buildApp>>;
let call: ReturnType<typeof caller>;
let key: CryptoKey;
const pushes: { token: string; payload: any }[] = [];
type S = Awaited<ReturnType<typeof signIn>>;

beforeAll(async () => {
  await migrate();
  await pool.query("truncate users, games, outbox, email_codes, devices cascade");
  const pair = await generateKeyPair("RS256");
  key = pair.privateKey;
  const jwk = { ...(await exportJWK(pair.publicKey)), kid: "test", alg: "RS256" };
  setKeySet("apple", createLocalJWKSet({ keys: [jwk] }));
  setKeySet("google", createLocalJWKSet({ keys: [jwk] }));
  app = await buildApp();
  await app.ready();
  call = caller(app);
  setPushSender(async (_env, token, payload) => { pushes.push({ token, payload }); return 200; });
});
afterAll(async () => { setKeySet("apple", null); setKeySet("google", null); await app.close(); await pool.end(); });

const idToken = (p: "apple" | "google", claims: Record<string, unknown>) =>
  new SignJWT(claims).setProtectedHeader({ alg: "RS256", kid: "test" })
    .setIssuer(p === "apple" ? "https://appleid.apple.com" : "https://accounts.google.com")
    .setAudience(p === "apple" ? "com.johntyler.irontide" : "web-client.apps.googleusercontent.com")
    .setIssuedAt().setExpirationTime("10m").sign(key);
const emailSignIn = async (email: string) => {
  await call("POST", "/auth/email/start", undefined, { email });
  return call("POST", "/auth/email/verify", undefined, { email, code: await lastCode(email) });
};
const raw = async (sql: string, args: unknown[]) => (await pool.query(sql, args)).rows[0];
const befriend = async (a: S, b: S) => {
  await call("POST", "/friends", a.accessToken, { handle: b.user.handle });
  await call("POST", `/friends/${a.user.id}/accept`, b.accessToken);
};

describe("new names are checked", () => {
  it("refuses a display name or handle on edit, with a clear message, and keeps the old one", async () => {
    const a = await signIn(app, "edit@names.dev", "Edith");
    for (const body of [{ name: `Big ${BAD}` }, { name: r("avttre").split("").join(" ") }, { handle: `the_${BAD}_1` }, { handle: `${BAD2}99` }, { name: "Ok", handle: `x${BAD}` }]) {
      const res = await call("PATCH", "/me", a.accessToken, body);
      expect(res, JSON.stringify(body)).toMatchObject({ status: 400, body: { error: NAME_MESSAGE, code: "name_not_allowed", report: REPORT_EMAIL } });
    }
    // The field to put focus back in, for each kind of name.
    expect((await call("PATCH", "/me", a.accessToken, { name: `Big ${BAD}` })).body.field).toBe("name");
    expect((await call("PATCH", "/me", a.accessToken, { handle: `the_${BAD}_1` })).body.field).toBe("handle");
    expect(NAME_MESSAGE).toBe("That name can't be used. Try a different spelling or another name.");
    expect((await call("GET", "/me", a.accessToken)).body.user).toMatchObject({ name: "Edith", handle: a.user.handle, nameNeedsChange: false });
    // ordinary names that only look rude, and the character rules for handles still apply
    expect((await call("PATCH", "/me", a.accessToken, { name: "Cassandra Hancock", handle: "scunthorpe_fc" })).body.user).toMatchObject({ name: "Cassandra Hancock", handle: "scunthorpe_fc" });
    expect((await call("PATCH", "/me", a.accessToken, { handle: "no spaces" })).status).toBe(400);
  });
  it("refuses a game name when a game or lobby is created", async () => {
    const a = await signIn(app, "host@names.dev", "Hosta");
    expect(await call("POST", "/lobbies", a.accessToken, { name: `${BAD} war`, players: 2 })).toMatchObject({ status: 400, body: { error: NAME_MESSAGE, code: "name_not_allowed", field: "gameName" } });
    expect(await call("POST", "/games", a.accessToken, { name: `War${BAD2}`, power: "J" })).toMatchObject({ status: 400, body: { error: NAME_MESSAGE, field: "gameName" } });
    // An unnamed game from the iOS app is called "<your name> war"; with a refused stored name it becomes "My war".
    await pool.query("update users set name = $2 where id = $1", [a.user.id, `Lord ${BAD}`]);
    const auto = (await call("POST", "/lobbies", a.accessToken, { name: `Lord ${BAD} war`, players: 2 })).body.id;
    expect((await pool.query("select name from games where id = $1", [auto])).rows[0].name).toBe("My war");
    expect((await call("POST", "/lobbies", a.accessToken, { name: `Lady ${BAD} war`, players: 2 })).status).toBe(400);
    await pool.query("update users set name = 'Hosta' where id = $1", [a.user.id]);
    // Other 400s keep their plain shape.
    expect((await call("POST", "/lobbies", a.accessToken, { name: " ", players: 2 })).body).toEqual({ error: "Name the game" });
    expect((await call("POST", "/lobbies", a.accessToken, { name: "Essex Grape Assassin's Creed", players: 2 })).status).toBe(200);
    expect((await call("POST", "/games", a.accessToken, { name: "Battle of Midway", power: "J" })).status).toBe(200);
    expect((await pool.query("select count(*)::int n from games where host_id = $1", [a.user.id])).rows[0].n).toBe(3);
  });
});

describe("names a new account starts with", () => {
  it("falls back to a neutral name when the email's local part fails, and keeps a good one", async () => {
    const bad = (await emailSignIn(`${BAD}.lord@names.dev`)).body;
    expect(bad.user.name).toMatch(/^Player \d{4}$/);
    expect(bad.user.handle).toMatch(/^player\d{4}_\d{4}$/);
    const good = (await emailSignIn("dickens@names.dev")).body;
    expect(good.user).toMatchObject({ name: "dickens", nameNeedsChange: false });
    expect(good.user.handle).toMatch(/^dickens_\d{4}$/);
  });
  it("falls back for an Apple name passed by the app and a Google name in the token", async () => {
    const apple = (await call("POST", "/auth/apple", undefined, { idToken: await idToken("apple", { sub: "nm-apple-1" }), name: `${BAD2} Queen` })).body;
    expect(apple.user.name).toMatch(/^Player \d{4}$/);
    const google = (await call("POST", "/auth/google", undefined, { idToken: await idToken("google", { sub: "nm-g-1", email: "gg@names.dev", email_verified: true, name: `Mr ${BAD}` }) })).body;
    expect(google.user.name).toMatch(/^Player \d{4}$/);
    expect(google.user.handle).not.toContain(BAD);
    const fine = (await call("POST", "/auth/apple", undefined, { idToken: await idToken("apple", { sub: "nm-apple-2" }), name: "Grace Hancock" })).body;
    expect(fine.user.name).toBe("Grace Hancock");
  });
  it("builds a handle from the name with the words run together, and checks that too", async () => {
    // Each word is fine on its own; together they spell a listed term, so the handle falls back to player_NNNN.
    const g = (await call("POST", "/auth/google", undefined, { idToken: await idToken("google", { sub: "nm-g-2", name: "Tusk " + r("Nax") + "le" }) })).body;
    expect(g.user.name).toBe("Tusk " + r("Nax") + "le");
    expect(g.user.handle).toMatch(/^player_\d{4}$/);
  });
});

describe("names already stored", () => {
  let owner: S, other: S, gameId: string, lobbyId: string;
  const badName = `Captain ${BAD}`, badHandle = `${BAD2}_1234`, badGame = `${BAD} Front`;
  beforeAll(async () => {
    owner = await signIn(app, "owner@names.dev", "Owner");
    other = await signIn(app, "other@names.dev", "Olive");
    await befriend(owner, other);
    // Three groups, so the lobby waits for a third player (or start-now) after Olive joins.
    const g = (await call("POST", "/lobbies", owner.accessToken, { name: "Placeholder", players: 3, invite: [other.user.id] })).body;
    gameId = g.id;
    lobbyId = (await call("POST", "/lobbies", owner.accessToken, { name: "Second", players: 3 })).body.id;
    await call("POST", "/lobbies/join", other.accessToken, { code: g.inviteCode });
    await call("POST", "/blocks", other.accessToken, { userId: (await signIn(app, "blocked@names.dev", "Bea")).user.id });
    // Data from before the filter: written straight to the database, as an old row would be.
    await pool.query("update users set name = $2, handle = $3 where id = $1", [owner.user.id, badName, badHandle]);
    await pool.query("update users set name = $1 where email = 'blocked@names.dev'", [badName]);
    await pool.query("update games set name = $2 where id = any($1)", [[gameId, lobbyId], badGame]);
  });

  it("stars them out for other players in game views, game lists, friends, search, invites and blocks", async () => {
    const v = (await call("GET", `/games/${gameId}`, other.accessToken)).body;
    expect(v.name).toBe(`${stars(BAD)} Front`);
    const seat = v.seats.find((s: any) => s.userId === viewerRef(other.user.id, owner.user.id));
    expect(seat).toMatchObject({ userName: `Captain ${stars(BAD)}`, handle: `${stars(BAD2)}_1234` });
    expect(v.seats.find((s: any) => s.userId === other.user.id)).toMatchObject({ userName: "Olive" });
    const list = (await call("GET", "/games", other.accessToken)).body.games;
    expect(list.find((x: any) => x.id === gameId).name).toBe(`${stars(BAD)} Front`);
    expect(list[0]).not.toHaveProperty("host_id");
    const friends = (await call("GET", "/friends", other.accessToken)).body.friends;
    expect(friends[0]).toMatchObject({ id: viewerRef(other.user.id, owner.user.id), name: `Captain ${stars(BAD)}`, handle: `${stars(BAD2)}_1234` });
    expect((await call("GET", `/users/search?handle=${badHandle}`, other.accessToken)).body.user).toMatchObject({ id: viewerRef(other.user.id, owner.user.id), name: `Captain ${stars(BAD)}` });
    expect((await call("GET", "/blocks", other.accessToken)).body.blocks[0]).toMatchObject({ name: `Captain ${stars(BAD)}` });
    // Invites list the game and the sender as the invited player sees them.
    await call("POST", `/games/${lobbyId}/invites`, owner.accessToken, { userId: other.user.id });
    const inv = (await call("GET", "/invites", other.accessToken)).body.invites.find((i: any) => i.gameId === lobbyId);
    expect(inv).toMatchObject({ name: `${stars(BAD)} Front`, from: { name: `Captain ${stars(BAD)}`, handle: `${stars(BAD2)}_1234` } });
  });
  it("stars them out in the Open games list", async () => {
    const pub = (await call("POST", "/lobbies", owner.accessToken, { name: "Public one", players: 3, public: true })).body.id;
    await pool.query("update games set name = $2 where id = $1", [pub, badGame]);
    const stranger = await signIn(app, "stranger2@names.dev", "Sam");
    const row = (await call("GET", "/lobbies/open", stranger.accessToken)).body.lobbies.find((l: any) => l.id === pub);
    expect(row).toMatchObject({ name: `${stars(BAD)} Front`, host: { handle: `${stars(BAD2)}_1234` } });
    expect(row.groups.find((g: any) => g.player)).toMatchObject({ player: `${stars(BAD2)}_1234` });
    expect(JSON.stringify(row)).not.toContain(BAD);
    await pool.query("delete from games where id = $1", [pub]);
  });
  it("shows the owner their own name as stored, with a prompt to change it", async () => {
    const v = (await call("GET", `/games/${gameId}`, owner.accessToken)).body;
    expect(v.name).toBe(badGame);
    expect(v.seats.find((s: any) => s.userId === owner.user.id)).toMatchObject({ userName: badName, handle: badHandle });
    expect((await call("GET", "/games", owner.accessToken)).body.games.find((x: any) => x.id === gameId).name).toBe(badGame);
    expect((await call("GET", "/me", owner.accessToken)).body.user).toMatchObject({ name: badName, handle: badHandle, nameNeedsChange: true });
    // Changing other settings still works; saving the old name again is refused.
    expect((await call("PATCH", "/me", owner.accessToken, { notify: false })).status).toBe(200);
    expect((await call("PATCH", "/me", owner.accessToken, { name: badName })).status).toBe(400);
  });
  it("never rewrites the stored names", async () => {
    expect(await raw("select name, handle from users where id = $1", [owner.user.id])).toEqual({ name: badName, handle: badHandle });
    expect((await pool.query("select name from games where id = any($1)", [[gameId, lobbyId]])).rows.map((x) => x.name)).toEqual([badGame, badGame]);
  });
  it("stars them out in pushes and emails to other players", async () => {
    await call("POST", "/me/devices", other.accessToken, { token: "ab".repeat(32) });
    await pool.query("update users set notify = true where id = $1", [other.user.id]);
    pushes.length = 0;
    await pool.query("delete from game_invites where game_id = $1", [lobbyId]);
    await call("POST", `/games/${lobbyId}/invites`, owner.accessToken, { userId: other.user.id });
    const invite = pushes.find((p) => p.payload.kind === "invite")!;
    expect(invite.payload.aps.alert.body).toMatch(new RegExp(`^Captain \\*{${BAD.length}} invited you to play .+ in "\\*{${BAD.length}} Front"$`));
    const mail = await raw("select subject, body from outbox where to_email = 'other@names.dev' order by id desc limit 1", []);
    expect(mail.subject).toBe(`Captain ${stars(BAD)} invited you to "${stars(BAD)} Front"`);
    expect(mail.body).toContain(`(@${stars(BAD2)}_1234)`);
    expect(mail.body).not.toContain(BAD);

    // Invite by email (to any address): both names starred out.
    const old = (await call("POST", "/games", owner.accessToken, { name: "Old style", power: "J" })).body.id;
    await pool.query("update games set name = $2 where id = $1", [old, badGame]);
    await call("POST", `/games/${old}/invite`, owner.accessToken, { email: "stranger@names.dev" });
    const m2 = await raw("select subject, body from outbox where to_email = 'stranger@names.dev' order by id desc limit 1", []);
    expect(m2.subject).toBe(`Captain ${stars(BAD)} invited you to "${stars(BAD)} Front"`);
    expect(m2.body).not.toContain(BAD);

    // A friend request from a player with a stored bad name.
    const third = await signIn(app, "third@names.dev", "Theo");
    await call("POST", "/me/devices", third.accessToken, { token: "cd".repeat(32) });
    pushes.length = 0;
    await call("POST", "/friends", owner.accessToken, { handle: third.user.handle });
    expect(pushes.find((p) => p.payload.kind === "friends")!.payload.aps.alert.body).toBe(`Captain ${stars(BAD)} (@${stars(BAD2)}_1234) wants to be friends`);

    // Turn notices: the game starts with the owner (host) moving first; when Olive is up her push and email star it out.
    pushes.length = 0;
    await call("POST", `/games/${gameId}/start-now`, owner.accessToken);
    let v = (await call("GET", `/games/${gameId}`, owner.accessToken)).body;
    let guard = 0;
    while (v.mine.includes(v.state.active) && guard++ < 40) {
      let res = await call("POST", `/games/${gameId}/action`, owner.accessToken, { action: v.state.phase === "research" ? { type: "research", attempts: 0 } : { type: "endPhase" } });
      if (res.status !== 200) res = await call("POST", `/games/${gameId}/action`, owner.accessToken, { action: { type: "endPhase" } });
      v = res.body;
    }
    await pushesSettled();
    const turn = pushes.find((p) => p.payload.kind === "turn" && p.token === "ab".repeat(32))!;
    expect(turn.payload.aps.alert.body).toMatch(new RegExp(`in "\\*{${BAD.length}} Front"$`));
    const turnMail = await raw("select subject, body from outbox where to_email = 'other@names.dev' and subject like 'Your turn%' order by id desc limit 1", []);
    expect(turnMail.subject).toMatch(new RegExp(`in "\\*{${BAD.length}} Front"$`));
    expect(turnMail.body).not.toContain(BAD);
  });
});
