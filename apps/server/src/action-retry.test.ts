// POST /games/:id/action checks a request's requestId before its version: a retry of a move that was already applied
// gets the view (the game has moved on by that very move), not a 409, and a refused request leaves its id unused.
import { beforeAll, afterAll, describe, expect, it } from "vitest";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://game:game@localhost:5432/game_test";
process.env.AUTH_RATE_LIMIT_PER_MIN = "1000";
const { buildApp } = await import("./index");
const { migrate, pool } = await import("./db");
const { caller, signIn } = await import("./test-helpers");

let app: Awaited<ReturnType<typeof buildApp>>;
let call: ReturnType<typeof caller>;
let ann: Awaited<ReturnType<typeof signIn>>;
let gameId = "";

beforeAll(async () => {
  await migrate();
  await pool.query("truncate users, games, outbox, email_codes cascade");
  app = await buildApp();
  await app.ready();
  call = caller(app);
  ann = await signIn(app, "ann@retry.dev", "Ann");
  const ben = await signIn(app, "ben@retry.dev", "Ben");
  const g = (await call("POST", "/lobbies", ann.accessToken, { name: "Retries", players: 2, hostGroup: 1, toggles: { research: false } })).body; // Ann: Axis, Japan first
  gameId = g.id;
  await call("POST", "/lobbies/join", ben.accessToken, { code: g.inviteCode });
});
afterAll(async () => { await app.close(); await pool.end(); });

const buy = (requestId: string, version: number) => ({ action: { type: "buy", unit: "infantry", n: 1 }, requestId, version });
const post = (body: unknown) => call("POST", `/games/${gameId}/action`, ann.accessToken, body);
const view = async () => (await call("GET", `/games/${gameId}`, ann.accessToken)).body;
const requestRows = async (requestId: string) =>
  (await pool.query("select count(*)::int as n from action_requests where game_id = $1 and request_id = $2", [gameId, requestId])).rows[0].n as number;

describe("action requestId before version", () => {
  it("a retry of an applied move gets the original success, not a 409, and applies nothing new", async () => {
    const v0 = await view();
    expect(v0.state.active).toBe("J");
    const n = v0.version as number;
    const reserve0 = v0.state.reserve.J.length as number;

    const first = await post(buy("retry-R", n));
    expect(first.status).toBe(200);
    expect(first.body.version).toBe(n + 1);
    expect(first.body.state.reserve.J).toHaveLength(reserve0 + 1);

    const retry = await post(buy("retry-R", n)); // the same request again, still pinned to the version it was sent at
    expect(retry.status).toBe(200);
    expect(retry.body.version).toBe(n + 1);
    expect(retry.body.state.reserve.J).toEqual(first.body.state.reserve.J);
    expect(await requestRows("retry-R")).toBe(1);
    expect((await view()).version).toBe(n + 1);
  });

  it("a different request at the old version gets the 409 and its requestId stays unused", async () => {
    const v = await view();
    const stale = (v.version as number) - 1;
    const reserve = v.state.reserve.J.length as number;

    const refused = await post(buy("retry-S", stale));
    expect(refused.status).toBe(409);
    expect(await requestRows("retry-S")).toBe(0);
    expect((await view()).version).toBe(v.version);

    // the client refreshes and retries the same request at the current version: applied once
    const ok = await post(buy("retry-S", v.version));
    expect(ok.status).toBe(200);
    expect(ok.body.version).toBe(v.version + 1);
    expect(ok.body.state.reserve.J).toHaveLength(reserve + 1);
    const again = await post(buy("retry-S", v.version));
    expect(again.status).toBe(200);
    expect(again.body.version).toBe(v.version + 1);
    expect(again.body.state.reserve.J).toHaveLength(reserve + 1);
    expect(await requestRows("retry-S")).toBe(1);
  });

  it("two simultaneous identical requests apply once", async () => {
    const v = await view();
    const reserve = v.state.reserve.J.length as number;
    const [a, b] = await Promise.all([post(buy("retry-T", v.version)), post(buy("retry-T", v.version))]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.body.version).toBe(v.version + 1);
    expect(b.body.version).toBe(v.version + 1);
    const after = await view();
    expect(after.version).toBe(v.version + 1);
    expect(after.state.reserve.J).toHaveLength(reserve + 1);
    expect(await requestRows("retry-T")).toBe(1);
  });
});
