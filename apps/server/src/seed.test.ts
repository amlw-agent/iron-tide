// The dice seed never leaves the server. The engine's dice are a deterministic stream from the game's seed, so a
// client holding the seed and the public move history could predict every roll. These tests drive every route that
// carries a game, a game list, a lobby or a join, plus the live socket, and check no JSON they send has a "seed" key.
import { beforeAll, afterAll, describe, expect, it } from "vitest";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://game:game@localhost:5432/game_test";
process.env.AUTH_RATE_LIMIT_PER_MIN = "1000";
const { buildApp } = await import("./index");
const { migrate, pool } = await import("./db");
const { caller, signIn } = await import("./test-helpers");
const { newGame, apply } = await import("@game/engine");
const { playDigest } = await import("./analytics");

let app: Awaited<ReturnType<typeof buildApp>>;
let call: ReturnType<typeof caller>;
type S = Awaited<ReturnType<typeof signIn>>;
let ann: S, ben: S, cy: S;

/** Every path to a "seed" key anywhere inside `v`. */
function seedPaths(v: unknown, at = "$"): string[] {
  if (Array.isArray(v)) return v.flatMap((x, i) => seedPaths(x, `${at}[${i}]`));
  if (!v || typeof v !== "object") return [];
  return Object.entries(v).flatMap(([k, x]) => [...(k === "seed" ? [`${at}.${k}`] : []), ...seedPaths(x, `${at}.${k}`)]);
}

/** Every response this file receives, so the last test can check them all at once. */
const seen: { route: string; status: number; body: unknown }[] = [];
const hit = async (method: string, url: string, token?: string, body?: any) => {
  const r = await call(method, url, token, body);
  seen.push({ route: `${method} ${url}`, status: r.status, body: r.body });
  expect(seedPaths(r.body), `${method} ${url}`).toEqual([]);
  return r;
};

beforeAll(async () => {
  await migrate();
  await pool.query("truncate users, games, outbox, email_codes, analytics_games cascade");
  app = await buildApp();
  await app.ready();
  call = caller(app);
  ann = await signIn(app, "ann@seed.dev", "Ann");
  ben = await signIn(app, "ben@seed.dev", "Ben");
  cy = await signIn(app, "cy@seed.dev", "Cy");
});
afterAll(async () => { await app.close(); await pool.end(); });

describe("the dice seed stays on the server", () => {
  it("finds seeds at any depth (the check itself)", () => {
    expect(seedPaths({ a: [{ b: { seed: 1 } }], seed: 2 })).toEqual(["$.a[0].b.seed", "$.seed"]);
    expect(seedPaths({ seeds: 1, config: { turnHours: 24 } })).toEqual([]);
  });

  it("per-power games: create, join, list, view, start, act, undo", async () => {
    const g = (await hit("POST", "/games", ann.accessToken, { name: "Hidden", power: "J", toggles: { research: false }, seats: { G: "bot", A: "bot", R: "bot" } })).body;
    expect((await pool.query("select (config->>'seed')::int as seed from games where id = $1", [g.id])).rows[0].seed).toBeGreaterThan(0); // kept server-side
    await hit("POST", "/games/join", ben.accessToken, { code: g.inviteCode, power: "B" });
    const lobbyView = (await hit("GET", `/games/${g.id}`, ann.accessToken)).body;
    expect(lobbyView.config).toEqual({ toggles: { research: false }, turnHours: 24 }); // the rest of the settings still arrive
    const list = (await hit("GET", "/games", ben.accessToken)).body.games;
    expect(list.map((x: any) => x.id)).toContain(g.id);
    expect(list.find((x: any) => x.id === g.id).config.turnHours).toBe(24);
    const started = (await hit("POST", `/games/${g.id}/start`, ann.accessToken)).body;
    expect(started.state.rng).toBe(0);
    await hit("POST", `/games/${g.id}/action`, ann.accessToken, { action: { type: "buy", unit: "infantry", n: 1 } });
    await hit("POST", `/games/${g.id}/action`, ben.accessToken, { action: { type: "chat", from: "B", channel: "all", text: "hello" } });
    await hit("POST", `/games/${g.id}/undo`, ann.accessToken);
    await hit("GET", `/games/${g.id}`, ben.accessToken);
    await hit("GET", `/games/${g.id}/version`, ben.accessToken);
    await hit("GET", "/games", ann.accessToken);
  });

  it("group lobbies, invites, matchmaking, start now and leave", async () => {
    await hit("POST", "/friends", ann.accessToken, { handle: cy.user.handle });
    await hit("POST", `/friends/${ann.user.id}/accept`, cy.accessToken);
    const lobby = (await hit("POST", "/lobbies", ann.accessToken, { name: "Three", players: 3, invite: [cy.user.id] })).body;
    const invites = (await hit("GET", "/invites", cy.accessToken)).body.invites;
    expect(invites.map((i: any) => i.gameId)).toContain(lobby.id);
    await hit("POST", `/invites/${invites[0].id}/accept`, cy.accessToken);
    await hit("GET", `/games/${lobby.id}`, cy.accessToken);
    await hit("POST", `/games/${lobby.id}/start-now`, ann.accessToken);
    await hit("GET", "/games", cy.accessToken);

    const open = (await hit("POST", "/lobbies", ann.accessToken, { name: "Pair", players: 2, hostGroup: 1 })).body;
    await hit("POST", "/lobbies/join", ben.accessToken, { code: open.inviteCode });
    await hit("GET", `/games/${open.id}`, ben.accessToken);

    const made = (await hit("POST", "/matchmaking", ben.accessToken, { players: 4 })).body;
    expect(made.created).toBe(true);
    expect((await hit("POST", "/matchmaking", cy.accessToken, { players: 4 })).body).toMatchObject({ id: made.id, created: false });
    await hit("GET", `/games/${made.id}`, cy.accessToken);
    await hit("POST", `/games/${made.id}/leave`, cy.accessToken);
    await hit("GET", "/games", ben.accessToken);
    await hit("GET", "/me/profile", ben.accessToken);
  });

  it("live socket messages carry no game settings", async () => {
    const g = (await hit("GET", "/games", ann.accessToken)).body.games.find((x: any) => x.status === "active" && x.mine?.length);
    const ws = await app.injectWS("/ws");
    const got: any[] = [];
    ws.on("message", (raw: Buffer) => got.push(JSON.parse(raw.toString())));
    const wait = async (pred: (m: any) => boolean) => { for (let i = 0; i < 100 && !got.some(pred); i++) await new Promise((r) => setTimeout(r, 30)); expect(got.some(pred)).toBe(true); };
    ws.send(JSON.stringify({ type: "auth", token: ann.accessToken }));
    await wait((m) => m.type === "ready");
    ws.send(JSON.stringify({ type: "subscribe", game: g.id }));
    await wait((m) => m.type === "subscribed");
    const view = (await hit("GET", `/games/${g.id}`, ann.accessToken)).body;
    await hit("POST", `/games/${g.id}/action`, ann.accessToken, { action: { type: "chat", from: view.mine[0], channel: "all", text: "ping" } });
    await wait((m) => m.type === "game");
    ws.send(JSON.stringify({ type: "ping" }));
    await wait((m) => m.type === "pong");
    ws.terminate();
    expect(got.flatMap((m) => seedPaths(m))).toEqual([]);
  });

  it("a solo game upload carries the player's own seed in, and nothing seeded comes back", async () => {
    let g = newGame(11, { research: false });
    const actions = [{ type: "endPhase" as const }];
    g = apply(g, actions[0]!);
    const r = await hit("POST", "/telemetry/games", ben.accessToken, { id: "solo-seed", platform: "web", seed: 11, toggles: { research: false },
      controllers: { J: "human", G: "bot", B: "bot", A: "bot", R: "bot" }, actions, finalDigest: playDigest(g), finished: false });
    expect(r.body).toEqual({ ok: true, stored: true, actions: 1 });
  });

  it("checked every response", () => {
    expect(seen.length).toBeGreaterThan(30);
    expect(seen.filter((s) => s.status >= 400).map((s) => `${s.route} -> ${s.status}`)).toEqual([]);
    expect(seen.flatMap((s) => seedPaths(s.body).map((p) => `${s.route} ${p}`))).toEqual([]);
  });
});
