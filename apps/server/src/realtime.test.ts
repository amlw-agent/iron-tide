import { beforeAll, afterAll, describe, expect, it } from "vitest";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://game:game@localhost:5432/game_test";
process.env.AUTH_RATE_LIMIT_PER_MIN = "1000";
const { buildApp } = await import("./index");
const { migrate, pool } = await import("./db");
const { notifyUser } = await import("./realtime");
const { settled } = await import("./background");
const { caller, signIn } = await import("./test-helpers");

let app: Awaited<ReturnType<typeof buildApp>>;
let call: ReturnType<typeof caller>;
let ann: Awaited<ReturnType<typeof signIn>>, ben: Awaited<ReturnType<typeof signIn>>, cy: Awaited<ReturnType<typeof signIn>>;
let gameId = "";

beforeAll(async () => {
  await migrate();
  await pool.query("truncate users, games, outbox, email_codes cascade");
  app = await buildApp();
  await app.ready();
  call = caller(app);
  ann = await signIn(app, "ann@rt.dev", "Ann");
  ben = await signIn(app, "ben@rt.dev", "Ben");
  cy = await signIn(app, "cy@rt.dev", "Cy");
  // Ann plays Japan (Axis), Ben plays UK (Allies); the rest are bots.
  const g = (await call("POST", "/games", ann.accessToken, { name: "Live", power: "J", seats: { G: "bot", A: "bot", R: "bot" } })).body;
  gameId = g.id;
  await call("POST", "/games/join", ben.accessToken, { code: g.inviteCode, power: "B" });
  await call("POST", `/games/${gameId}/start`, ann.accessToken);
});
afterAll(async () => { await app.close(); await pool.end(); });

/** A test socket that collects messages and can wait for one matching a predicate. */
async function socket() {
  const ws = await app.injectWS("/ws");
  const got: any[] = [];
  const waiters: { pred: (m: any) => boolean; done: (m: any) => void }[] = [];
  ws.on("message", (raw: Buffer) => {
    const m = JSON.parse(raw.toString());
    got.push(m);
    for (const w of [...waiters]) if (w.pred(m)) { waiters.splice(waiters.indexOf(w), 1); w.done(m); }
  });
  const next = (pred: (m: any) => boolean, ms = 3000) => new Promise<any>((ok, fail) => {
    const hit = got.find(pred);
    if (hit) { got.splice(got.indexOf(hit), 1); return ok(hit); }
    const t = setTimeout(() => fail(new Error(`timed out; got ${JSON.stringify(got)}`)), ms);
    waiters.push({ pred, done: (m) => { clearTimeout(t); got.splice(got.indexOf(m), 1); ok(m); } });
  });
  const send = (m: unknown) => ws.send(JSON.stringify(m));
  return { ws, got, next, send };
}

describe("live updates over /ws", () => {
  it("needs a valid token before anything else", async () => {
    const s = await socket();
    s.send({ type: "subscribe", game: gameId });
    expect((await s.next((m) => m.type === "error")).error).toBe("Sign in first");
    s.send({ type: "auth", token: "nope" });
    expect((await s.next((m) => m.type === "error")).error).toBe("Sign in again");
    s.ws.terminate();
  });
  it("pushes a change to every subscriber when a player acts", async () => {
    const s = await socket();
    s.send({ type: "auth", token: ben.accessToken });
    await s.next((m) => m.type === "ready");
    s.send({ type: "subscribe", game: gameId });
    await s.next((m) => m.type === "subscribed");
    const before = (await call("GET", `/games/${gameId}`, ben.accessToken)).body.version;
    expect((await call("POST", `/games/${gameId}/action`, ann.accessToken, { action: { type: "endPhase" } })).status).toBe(200);
    const ev = await s.next((m) => m.type === "game");
    expect(ev.id).toBe(gameId);
    expect(ev.version).toBeGreaterThan(before);
    s.ws.terminate();
  });
  it("delivers off-turn chat live, and keeps alliance chat from the other side", async () => {
    const s = await socket();
    s.send({ type: "auth", token: ann.accessToken });
    await s.next((m) => m.type === "ready");
    s.send({ type: "subscribe", game: gameId });
    await s.next((m) => m.type === "subscribed");
    // Ben (UK) is not on turn but can still talk
    expect((await call("POST", `/games/${gameId}/action`, ben.accessToken, { action: { type: "chat", from: "B", channel: "all", text: "Hello Japan" } })).status).toBe(200);
    await s.next((m) => m.type === "game");
    await call("POST", `/games/${gameId}/action`, ben.accessToken, { action: { type: "chat", from: "B", channel: "team", text: "Allies only" } });
    const annView = (await call("GET", `/games/${gameId}`, ann.accessToken)).body;
    expect(annView.state.chat.map((m: any) => m.text)).toEqual(["Hello Japan"]);
    const benView = (await call("GET", `/games/${gameId}`, ben.accessToken)).body;
    expect(benView.state.chat.map((m: any) => m.text)).toEqual(["Hello Japan", "Allies only"]);
    // the engine's language filter applies on the server
    expect((await call("POST", `/games/${gameId}/action`, ben.accessToken, { action: { type: "chat", from: "B", channel: "all", text: "" } })).status).toBe(422);
    s.ws.terminate();
  });
  it("won't subscribe an outsider", async () => {
    const s = await socket();
    s.send({ type: "auth", token: cy.accessToken });
    await s.next((m) => m.type === "ready");
    s.send({ type: "subscribe", game: gameId });
    expect((await s.next((m) => m.type === "error")).error).toBe("You're not in this game");
    s.ws.terminate();
  });
  it("forwards user events to all of a user's devices", async () => {
    const a = await socket(), b = await socket();
    for (const s of [a, b]) { s.send({ type: "auth", token: cy.accessToken }); await s.next((m) => m.type === "ready"); }
    await notifyUser(cy.user.id, "invite");
    expect((await a.next((m) => m.type === "user")).what).toBe("invite");
    expect((await b.next((m) => m.type === "user")).what).toBe("invite");
    a.ws.terminate(); b.ws.terminate();
  });
});

describe("secrets in the game view", () => {
  it("hides another power's research until it is revealed, and never sends the dice state", async () => {
    await pool.query(`update games set state = jsonb_set(jsonb_set(state, '{tech,J}', '["radar"]'), '{tech,B}', '["sonar"]') where id = $1`, [gameId]);
    const benSees = (await call("GET", `/games/${gameId}`, ben.accessToken)).body.state;
    expect(benSees.tech.J).toEqual([]);
    expect(benSees.tech.B).toEqual(["sonar"]);
    expect(benSees.rng).toBe(0);
    await pool.query(`update games set state = jsonb_set(state, '{revealed}', '{"J":["radar"]}') where id = $1`, [gameId]);
    expect((await call("GET", `/games/${gameId}`, ben.accessToken)).body.state.tech.J).toEqual(["radar"]);
    expect((await call("GET", `/games/${gameId}`, ann.accessToken)).body.state.tech.B).toEqual([]);
  });
});

describe("reports and blocks", () => {
  it("records a report and emails the moderator", async () => {
    const v = (await call("GET", `/games/${gameId}`, ann.accessToken)).body;
    const msg = v.state.chat.find((m: any) => m.text === "Hello Japan");
    const r = await call("POST", `/games/${gameId}/report`, ann.accessToken, { messageId: msg.id, reason: "test" });
    expect(r.status).toBe(200);
    const row = (await pool.query("select * from chat_reports where id = $1", [r.body.id])).rows[0];
    expect(row).toMatchObject({ reporter_id: ann.user.id, reported_id: ben.user.id, text: "Hello Japan" });
    await settled(); // the email goes out after the answer
    expect((await pool.query("select 1 from outbox where subject like 'Iron Tide chat report%'")).rowCount).toBe(1);
    expect((await call("POST", `/games/${gameId}/report`, cy.accessToken, { messageId: msg.id })).status).toBe(404);
  });
  it("hides a blocked player's messages, in every response", async () => {
    expect((await call("POST", "/blocks", ann.accessToken, { game: gameId, power: "B" })).status).toBe(200);
    expect((await call("GET", `/games/${gameId}`, ann.accessToken)).body.state.chat).toEqual([]);
    const after = (await call("POST", `/games/${gameId}/action`, ann.accessToken, { action: { type: "chat", from: "J", channel: "all", text: "Anyone?" } })).body;
    expect(after.state.chat.map((m: any) => m.text)).toEqual(["Anyone?"]);
    expect((await call("GET", "/blocks", ann.accessToken)).body.blocks.map((b: any) => b.handle)).toEqual([ben.user.handle]);
    expect((await call("DELETE", `/blocks/${ben.user.id}`, ann.accessToken)).status).toBe(200);
    expect((await call("GET", `/games/${gameId}`, ann.accessToken)).body.state.chat.length).toBe(2);
    expect((await call("POST", "/blocks", ann.accessToken, { userId: ann.user.id })).status).toBe(400);
  });
});
