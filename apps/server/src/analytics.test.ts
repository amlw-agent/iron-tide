import { beforeAll, afterAll, describe, expect, it } from "vitest";
import { apply, botAction, botDefenderDive, newGame, type Action, type GameState } from "@game/engine";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://game:game@localhost:5432/game_test";
process.env.AUTH_RATE_LIMIT_PER_MIN = "1000";
const { buildApp } = await import("./index");
const { migrate, pool } = await import("./db");
const { playDigest } = await import("./analytics");
const { caller, signIn } = await import("./test-helpers");

let app: Awaited<ReturnType<typeof buildApp>>;
let call: ReturnType<typeof caller>;
type S = Awaited<ReturnType<typeof signIn>>;
let ann: S, ben: S;

beforeAll(async () => {
  await migrate();
  await pool.query("truncate users, games, outbox, email_codes, analytics_games cascade");
  app = await buildApp();
  await app.ready();
  call = caller(app);
  ann = await signIn(app, "ann@an.dev", "Ann");
  ben = await signIn(app, "ben@an.dev", "Ben");
});
afterAll(async () => { await app.close(); await pool.end(); });

/** A solo game the way the apps play it: every power a CPU, step by step (with the CPU's defensive dives). */
function soloGame(seed: number, steps: number) {
  const toggles = { research: false };
  let g: GameState = newGame(seed, toggles);
  const actions: Action[] = [];
  for (let i = 0; i < steps && !g.winner; i++) {
    let a = botAction(g);
    let next: GameState;
    try { next = apply(g, a); } catch { a = { type: "endPhase" }; next = apply(g, a); }
    g = botDefenderDive(next, a, () => true);
    actions.push(a);
  }
  return { seed, toggles, actions, state: g, controllers: { J: "bot", G: "bot", B: "bot", A: "bot", R: "bot" } as Record<string, "bot"> };
}

describe("online games", () => {
  let gameId = "";
  it("records the start, each human action, undo and the CPU's turns", async () => {
    const g = (await call("POST", "/lobbies", ann.accessToken, { name: "Logged", players: 2, hostGroup: 1, toggles: { research: false } })).body; // Ann: Axis
    gameId = g.id;
    await call("POST", "/lobbies/join", ben.accessToken, { code: g.inviteCode });
    const row = (await pool.query("select * from analytics_games where id = $1", [`online:${gameId}`])).rows[0];
    expect(row.source).toBe("online");
    const annAid = (await pool.query("select analytics_id from users where id = $1", [ann.user.id])).rows[0].analytics_id;
    expect(row.players.find((p: any) => p.power === "J")).toEqual({ power: "J", kind: "human", analytics_id: annAid });
    expect(JSON.stringify(row)).not.toContain(ann.user.id); // the account id never appears

    expect((await call("POST", `/games/${gameId}/action`, ann.accessToken, { action: { type: "buy", unit: "infantry", n: 1 } })).status).toBe(200);
    await call("POST", `/games/${gameId}/undo`, ann.accessToken);
    await call("POST", `/games/${gameId}/action`, ann.accessToken, { action: { type: "chat", from: "J", channel: "all", text: "not logged" } });
    const acts = (await pool.query("select * from analytics_actions where game_id = $1 order by seq", [`online:${gameId}`])).rows;
    expect(acts).toHaveLength(1);
    expect(acts[0]).toMatchObject({ power: "J", actor: "human", undone: true, action: { type: "buy", unit: "infantry", n: 1 } });
  });
  it("applies a retried request once", async () => {
    const body = { action: { type: "buy", unit: "infantry", n: 1 }, requestId: "req-1" };
    const first = (await call("POST", `/games/${gameId}/action`, ann.accessToken, body)).body;
    const again = (await call("POST", `/games/${gameId}/action`, ann.accessToken, body)).body;
    expect(again.version).toBe(first.version);
    expect(again.state.reserve.J).toEqual(first.state.reserve.J);
  });
  it("leaves out a player who turned sharing off", async () => {
    expect((await call("PATCH", "/me", ann.accessToken, { shareAnalytics: false })).body.user.share_analytics).toBe(false);
    const before = (await pool.query("select count(*)::int as n from analytics_actions where game_id = $1", [`online:${gameId}`])).rows[0].n;
    await call("POST", `/games/${gameId}/action`, ann.accessToken, { action: { type: "buy", unit: "infantry", n: 1 } });
    expect((await pool.query("select count(*)::int as n from analytics_actions where game_id = $1", [`online:${gameId}`])).rows[0].n).toBe(before);
    await call("PATCH", "/me", ann.accessToken, { shareAnalytics: true });
  });
});

describe("solo uploads", () => {
  const solo = soloGame(4242, 400);
  const upload = (over: Record<string, unknown> = {}) => ({
    id: "w-test-1", platform: "web", appVersion: "0.2.0", seed: solo.seed, toggles: solo.toggles, controllers: solo.controllers,
    actions: solo.actions, finalDigest: playDigest(solo.state), finished: !!solo.state.winner, ...over });

  it("replays and stores a signed-in player's game under their analytics id", async () => {
    const r = await call("POST", "/telemetry/games", ben.accessToken, upload());
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ stored: true, actions: solo.actions.length });
    const row = (await pool.query("select * from analytics_games where source = 'solo'")).rows[0];
    const benAid = (await pool.query("select analytics_id from users where id = $1", [ben.user.id])).rows[0].analytics_id;
    expect(row).toMatchObject({ analytics_id: benAid, platform: "web", verified: true, rounds: solo.state.round });
    expect((await pool.query("select count(*)::int as n from analytics_actions where game_id = $1", [row.id])).rows[0].n).toBe(solo.actions.length);
    // uploading the same game again replaces it rather than doubling it
    await call("POST", "/telemetry/games", ben.accessToken, upload());
    expect((await pool.query("select count(*)::int as n from analytics_games where source = 'solo'")).rows[0].n).toBe(1);
  });
  it("rejects a game that doesn't replay to the reported position", async () => {
    expect((await call("POST", "/telemetry/games", ben.accessToken, upload({ finalDigest: "0000000000000000" }))).status).toBe(422);
    const tampered = [...solo.actions]; tampered.splice(3, 1);
    expect((await call("POST", "/telemetry/games", ben.accessToken, upload({ actions: tampered }))).status).toBe(422);
    expect((await call("POST", "/telemetry/games", ben.accessToken, upload({ actions: [{ type: "chat", from: "J", channel: "all", text: "hi" }] }))).status).toBe(422);
  });
  it("takes signed-out uploads with an install id only", async () => {
    expect((await call("POST", "/telemetry/games", undefined, upload({ id: "anon" }))).status).toBe(400);
    const r = await call("POST", "/telemetry/games", undefined, upload({ id: "anon", installId: "6c0d2c55-6a8e-4b0e-9a3a-7f3a2a0c9b11" }));
    expect(r.body.stored).toBe(true);
  });
  it("follows the CPU taking over a power mid-game", async () => {
    const g0 = newGame(7, { research: false });
    let g = g0;
    const actions: any[] = [{ type: "endPhase" }];
    g = apply(g, { type: "endPhase" });
    actions.push({ type: "$controllers", controllers: { J: "bot" } });
    const r = await call("POST", "/telemetry/games", ben.accessToken, { id: "switch", platform: "ios", seed: 7, toggles: { research: false }, controllers: { J: "human", G: "bot", B: "bot", A: "bot", R: "bot" }, actions, finalDigest: playDigest(g), finished: false });
    expect(r.status).toBe(200);
  });
});
