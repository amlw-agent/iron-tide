import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { generateKeyPairSync } from "node:crypto";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://game:game@localhost:5432/game_test";
process.env.AUTH_RATE_LIMIT_PER_MIN = "1000";
const { privateKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
process.env.APNS_KEY = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
process.env.APNS_KEY_ID = "ABC123DEFG";
process.env.APNS_TEAM_ID = "K2D5T4JT6T";
const { buildApp } = await import("./index");
const { migrate, pool } = await import("./db");
const { setPushSender, setFcmSender, pushUser, pushesSettled } = await import("./push");
const { caller, signIn } = await import("./test-helpers");

let app: Awaited<ReturnType<typeof buildApp>>;
let call: ReturnType<typeof caller>;
const sent: { env: string; token: string; payload: any }[] = [];
let status = 200;

beforeAll(async () => {
  await migrate();
  await pool.query("truncate users, games, outbox, email_codes, devices cascade");
  app = await buildApp();
  await app.ready();
  call = caller(app);
  setPushSender(async (env, token, payload) => { sent.push({ env, token, payload }); return status; });
});
afterAll(async () => { await app.close(); await pool.end(); });

describe("push", () => {
  it("registers a device and pushes the turn to it, without private text", async () => {
    const ann = await signIn(app, "ann@push.dev", "Ann");
    const ben = await signIn(app, "ben@push.dev", "Ben");
    expect((await call("POST", "/me/devices", ann.accessToken, { token: "ab".repeat(32), env: "sandbox" })).body).toEqual({ ok: true, push: true });
    expect((await call("POST", "/me/devices", ann.accessToken, { token: "not hex" })).status).toBe(400);
    const g = (await call("POST", "/lobbies", ben.accessToken, { name: "Pushy", players: 2, hostGroup: 1, invite: [] })).body; // Ben: Axis, moves first
    await call("POST", "/lobbies/join", ann.accessToken, { code: g.inviteCode });
    sent.length = 0;
    // Ben plays Japan and Germany through to Britain's turn, which is Ann's
    let v = (await call("GET", `/games/${g.id}`, ben.accessToken)).body;
    let guard = 0;
    while (v.mine.includes(v.state.active) && guard++ < 30) {
      const phase = v.state.phase;
      let r = await call("POST", `/games/${g.id}/action`, ben.accessToken, { action: phase === "research" ? { type: "research", attempts: 0 } : { type: "endPhase" } });
      if (r.status !== 200) r = await call("POST", `/games/${g.id}/action`, ben.accessToken, { action: { type: "endPhase" } });
      v = r.body;
    }
    expect(v.state.active).toBe("B");
    const turn = sent.find((s) => s.payload.kind === "turn");
    expect(turn).toMatchObject({ env: "sandbox", token: "ab".repeat(32), payload: { game: g.id, aps: { alert: { title: "Your turn" } } } });
    expect(turn!.payload.aps.alert.body).toMatch(/United Kingdom, round 1 in "Pushy"/);
  });
  it("forgets a token Apple says is dead, and devices go with their session", async () => {
    const cy = await signIn(app, "cy@push.dev", "Cy");
    await call("POST", "/me/devices", cy.accessToken, { token: "cd".repeat(32) });
    status = 410;
    await pushUser(cy.user.id, { kind: "friends", title: "t", body: "b" });
    status = 200;
    expect((await pool.query("select count(*)::int n from devices where user_id = $1", [cy.user.id])).rows[0].n).toBe(0);
    await call("POST", "/me/devices", cy.accessToken, { token: "ef".repeat(32) });
    await call("POST", "/auth/logout", cy.accessToken);
    expect((await pool.query("select count(*)::int n from devices where user_id = $1", [cy.user.id])).rows[0].n).toBe(0);
  });

  it("registers an Android FCM token, pushes to it preserving case, unregisters via body, and forgets only confirmed dead tokens", async () => {
    const fcmSent: any[] = [];
    let fcmResult: { status: number; errorCode?: string; invalidToken?: boolean } = { status: 200 };
    process.env.FCM_SERVICE_ACCOUNT_JSON = JSON.stringify({
      project_id: "iron-tide-test",
      client_email: "fcm@iron-tide-test.iam.gserviceaccount.com",
      private_key: "unused-in-mock",
    });
    const prevFcm = (await import("./push")).sendOneFcm;
    setFcmSender(async (payload) => { fcmSent.push(payload); return fcmResult; });
    try {
      const droid = await signIn(app, "droid@push.dev", "Droid");
      // Realistic 152-char FCM registration token (exceeds Fastify's default 100-char URL param limit).
      const tok = `cXyZ_0123456789AbCdEf:APA91b${"AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_".repeat(3)}End99`;
      expect(tok.length).toBeGreaterThan(140);
      expect((await call("POST", "/me/devices", droid.accessToken, { token: tok, platform: "android" })).body).toEqual({ ok: true, push: true });
      expect((await call("POST", "/me/devices", droid.accessToken, { token: "a bad token with spaces in it", platform: "android" })).status).toBe(400);

      await pushUser(droid.user.id, { kind: "turn", game: "game-1", title: "Your turn", body: "Japan, round 1" });
      expect(fcmSent).toHaveLength(1);
      expect(fcmSent[0]).toMatchObject({
        message: {
          token: tok,
          notification: { title: "Your turn", body: "Japan, round 1" },
          data: { kind: "turn", game: "game-1" },
          android: { priority: "HIGH", notification: { channel_id: "irontide_turns", tag: "turn:game-1" } },
        },
      });

      // A generic 400 payload error must NOT delete the device token.
      fcmResult = { status: 400, errorCode: "INVALID_ARGUMENT", invalidToken: false };
      await pushUser(droid.user.id, { kind: "chat", game: "game-1", title: "Chat", body: "Hi" });
      expect(fcmSent[1]!.message.android).toMatchObject({ priority: "NORMAL", notification: { channel_id: "irontide_chat", tag: "chat:game-1" } });
      expect((await pool.query("select count(*)::int n from devices where user_id = $1", [droid.user.id])).rows[0].n).toBe(1);

      // A confirmed UNREGISTERED error deletes the dead device token.
      fcmResult = { status: 404, errorCode: "UNREGISTERED", invalidToken: true };
      await pushUser(droid.user.id, { kind: "chat", game: "game-1", title: "Chat", body: "Hi" });
      expect((await pool.query("select count(*)::int n from devices where user_id = $1", [droid.user.id])).rows[0].n).toBe(0);

      // Re-register and verify DELETE /me/devices with JSON body removes a >140-char FCM token cleanly.
      expect((await call("POST", "/me/devices", droid.accessToken, { token: tok, platform: "android" })).status).toBe(200);
      expect((await call("DELETE", "/me/devices", droid.accessToken, { token: tok })).status).toBe(200);
      expect((await pool.query("select count(*)::int n from devices where user_id = $1", [droid.user.id])).rows[0].n).toBe(0);
    } finally {
      setFcmSender(prevFcm);
      delete process.env.FCM_SERVICE_ACCOUNT_JSON;
    }
  });
});

describe("chat push", () => {
  // Ann: United Kingdom (Allies). Ben: United States and Soviet Union (Allies). Cy: Japan and Germany (Axis).
  let ann: any, ben: any, cy: any, game = "";
  const tokens: Record<string, string> = {};
  const chatTo = () => sent.filter((s) => s.payload.kind === "chat").map((s) => ({ who: tokens[s.token], ...s.payload }));
  const say = async (who: any, from: string, channel: "team" | "all", text: string) => {
    sent.length = 0;
    const r = await call("POST", `/games/${game}/action`, who.accessToken, { action: { type: "chat", from, channel, text } });
    expect(r.status).toBe(200);
    await pushesSettled();
    return chatTo();
  };
  const fresh = () => pool.query("delete from chat_push_log");

  beforeAll(async () => {
    ann = await signIn(app, "ann@chat.dev", "Ann");
    ben = await signIn(app, "ben@chat.dev", "Ben");
    cy = await signIn(app, "cy@chat.dev", "Cy");
    for (const [name, p, t] of [["ann", ann, "a1"], ["ben", ben, "b1"], ["cy", cy, "c1"]] as const) {
      const token = t.repeat(32);
      tokens[token] = name;
      await call("POST", "/me/devices", p.accessToken, { token, env: "sandbox" });
    }
    const g = (await call("POST", "/lobbies", ann.accessToken, { name: "Chatty", players: 3, hostGroup: 0, invite: [] })).body;
    game = g.id;
    await call("POST", "/lobbies/join", ben.accessToken, { code: g.inviteCode, group: 1 });
    await call("POST", "/lobbies/join", cy.accessToken, { code: g.inviteCode, group: 2 });
    expect((await call("GET", `/games/${game}`, ann.accessToken)).body.status).toBe("active");
  });

  it("defaults to team chat on and global chat off, and saves both", async () => {
    const me = (await call("GET", "/me", ann.accessToken)).body.user;
    expect(me).toMatchObject({ push_team_chat: true, push_global_chat: false });
    const r = (await call("PATCH", "/me", ann.accessToken, { pushTeamChat: false, pushGlobalChat: true })).body.user;
    expect(r).toMatchObject({ push_team_chat: false, push_global_chat: true });
    await call("PATCH", "/me", ann.accessToken, { pushTeamChat: true, pushGlobalChat: false });
    expect((await call("PATCH", "/me", ann.accessToken, { pushTeamChat: "yes" })).status).toBe(400);
  });

  it("sends team chat to the sender's alliance only, never to the sender", async () => {
    await fresh();
    const pushes = await say(ann, "B", "team", "Hold the Channel.");
    expect(pushes).toEqual([{ who: "ben", kind: "chat", game,
      aps: { alert: { title: "United Kingdom · Team chat · Chatty", body: "Hold the Channel." }, sound: "default", "thread-id": game } }]);
    // A player with several seats is not told about their own message from any of them.
    await fresh();
    expect((await say(ben, "R", "team", "Coming.")).map((p) => p.who)).toEqual(["ann"]);
    await fresh();
    expect((await say(cy, "G", "team", "Push east.")).map((p) => p.who)).toEqual([]); // no other Axis player
  });

  it("sends global chat only to players who turned it on", async () => {
    await fresh();
    expect(await say(cy, "J", "all", "Good luck, gentlemen.")).toEqual([]);
    await call("PATCH", "/me", ben.accessToken, { pushGlobalChat: true });
    const pushes = await say(cy, "J", "all", "Good luck, gentlemen.");
    expect(pushes.map((p) => [p.who, p.aps.alert.title])).toEqual([["ben", "Japan · Global chat · Chatty"]]);
    await call("PATCH", "/me", ben.accessToken, { pushTeamChat: false });
    await fresh();
    expect(await say(ann, "B", "team", "Ben?")).toEqual([]);
    await call("PATCH", "/me", ben.accessToken, { pushTeamChat: true, pushGlobalChat: false });
  });

  it("sends one push per game and channel in 30 seconds", async () => {
    await fresh();
    expect((await say(ann, "B", "team", "One")).map((p) => p.who)).toEqual(["ben"]);
    expect(await say(ann, "B", "team", "Two")).toEqual([]);
    await call("PATCH", "/me", ben.accessToken, { pushGlobalChat: true });
    expect((await say(ann, "B", "all", "Other channel")).map((p) => p.who)).toEqual(["ben"]); // the gap is per channel
    await pool.query("update chat_push_log set sent_at = now() - interval '31 seconds'");
    expect((await say(ann, "B", "team", "Three")).map((p) => p.who)).toEqual(["ben"]);
    await call("PATCH", "/me", ben.accessToken, { pushGlobalChat: false });
  });

  it("never pushes a blocked player's messages", async () => {
    await call("POST", "/blocks", ben.accessToken, { userId: ann.user.id });
    await fresh();
    expect(await say(ann, "B", "team", "Still there?")).toEqual([]);
    await call("DELETE", `/blocks/${ann.user.id}`, ben.accessToken);
    expect((await say(ann, "B", "team", "Still there?")).map((p) => p.who)).toEqual(["ben"]);
  });

  it("shortens long messages", async () => {
    await fresh();
    const long = "Advance ".repeat(40).trim(); // 319 characters; the engine keeps 280
    const [p] = await say(ann, "B", "team", long);
    expect(p!.aps.alert.body).toHaveLength(180);
    expect(p!.aps.alert.body.endsWith("…")).toBe(true);
  });
});

describe("the request log", () => {
  it("never records a push token or another player's account id from the path", async () => {
    const lines: string[] = [];
    const logged = await buildApp({ logStream: { write: (l: string) => { lines.push(l); } } });
    await logged.ready();
    const send = caller(logged);
    try {
      const cy = await signIn(logged, "cy@log.dev"), dee = await signIn(logged, "dee@log.dev");
      const token = "c0ffee".repeat(8), other = "beef".repeat(10);
      await send("POST", "/me/devices", cy.accessToken, { token, env: "sandbox" });
      await send("POST", "/me/devices", cy.accessToken, { token: other, env: "sandbox" });
      // the old path form, still used by installed builds, and the new body form both work
      expect((await send("DELETE", `/me/devices/${token}`, cy.accessToken)).status).toBe(200);
      expect((await send("DELETE", `/api/me/devices/${token}`, cy.accessToken)).status).toBe(200);
      expect((await send("DELETE", "/me/devices", cy.accessToken, { token: other })).status).toBe(200);
      expect((await pool.query("select count(*)::int as n from devices where token in ($1, $2)", [token, other])).rows[0].n).toBe(0);
      await send("DELETE", `/friends/${dee.user.id}`, cy.accessToken);
      await send("POST", `/friends/${dee.user.id}/accept`, cy.accessToken);
      await send("DELETE", `/blocks/${dee.user.id}`, cy.accessToken);
      await send("GET", `/users/search?handle=${dee.user.handle}`, cy.accessToken);
      const urls = lines.map((l) => JSON.parse(l)).filter((e) => e.req).map((e) => e.req.url);
      expect(urls).toContain("/me/devices/:token");
      expect(urls.filter((u) => u === "/me/devices/:token")).toHaveLength(2); // the /api form is logged after the rewrite
      expect(urls).toContain("/me/devices");
      expect(urls).toContain("/friends/:id");
      expect(urls).toContain("/friends/:id/accept");
      expect(urls).toContain("/blocks/:id");
      const all = lines.join("\n");
      for (const secret of [token, other, dee.user.id, dee.user.handle, "dee@log.dev", "cy@log.dev"]) expect(all).not.toContain(secret);
    } finally { await logged.close(); }
  });
});

describe("[0.3.0 candidate 2] no push after the sign-in on that device has ended", () => {
  const tokenOf = (n: number) => n.toString(16).padStart(2, "0").repeat(32);
  const sentTo = async (userId: string) => { sent.length = 0; await pushUser(userId, { kind: "friends", title: "t", body: "b" }); return sent.map((x) => x.token); };
  it("skips a device whose session has expired, keeps its token, and resumes once the player signs in there again", async () => {
    const dee = await signIn(app, "dee@push.dev", "Dee");
    await call("POST", "/me/devices", dee.accessToken, { token: tokenOf(0xd1) });
    expect(await sentTo(dee.user.id)).toEqual([tokenOf(0xd1)]);
    await pool.query("update sessions set access_expires_at = now() - interval '1 minute', refresh_expires_at = now() - interval '1 minute' where user_id = $1", [dee.user.id]);
    expect(await sentTo(dee.user.id)).toEqual([]); // expired: nothing sent
    expect((await pool.query("select count(*)::int n from devices where token = $1", [tokenOf(0xd1)])).rows[0].n).toBe(1); // kept
    const again = await signIn(app, "dee@push.dev");
    await call("POST", "/me/devices", again.accessToken, { token: tokenOf(0xd1) }); // the app registers on every sign-in
    expect(await sentTo(dee.user.id)).toEqual([tokenOf(0xd1)]);
  });
  it("sends only to the devices that are still signed in when the player has several", async () => {
    const eve = await signIn(app, "eve@push.dev", "Eve");
    const phone = await signIn(app, "eve@push.dev");
    await call("POST", "/me/devices", eve.accessToken, { token: tokenOf(0xe1) });
    await call("POST", "/me/devices", phone.accessToken, { token: tokenOf(0xe2) });
    expect((await sentTo(eve.user.id)).sort()).toEqual([tokenOf(0xe1), tokenOf(0xe2)].sort());
    await pool.query("update sessions set refresh_expires_at = now() - interval '1 second' where id = (select session_id from devices where token = $1)", [tokenOf(0xe1)]);
    expect(await sentTo(eve.user.id)).toEqual([tokenOf(0xe2)]);
  });
  it("sign-out, a ban and account deletion end the session, so nothing goes to that device", async () => {
    const fay = await signIn(app, "fay@push.dev", "Fay");
    await call("POST", "/me/devices", fay.accessToken, { token: tokenOf(0xf1) });
    await call("POST", "/auth/logout", fay.accessToken, { refreshToken: fay.refreshToken });
    expect(await sentTo(fay.user.id)).toEqual([]);
    const gil = await signIn(app, "gil@push.dev", "Gil");
    await call("POST", "/me/devices", gil.accessToken, { token: tokenOf(0xa1) });
    const { banUser } = await import("./moderation");
    await banUser(gil.user.id, "spam");
    expect(await sentTo(gil.user.id)).toEqual([]);
    const hal = await signIn(app, "hal@push.dev", "Hal");
    await call("POST", "/me/devices", hal.accessToken, { token: tokenOf(0xb1) });
    await call("DELETE", "/me", hal.accessToken);
    expect(await sentTo(hal.user.id)).toEqual([]);
  });
});
