// Which client address the rate limits see behind Railway's edge. Synthetic headers only. Railway's edge appends the
// address it saw to X-Forwarded-For and keeps what the client sent before it, so the right-most entry is the real one.
import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://game:game@localhost:5432/game_test";
process.env.AUTH_RATE_LIMIT_PER_MIN = "5";
const { buildApp, trustRailwayEdge } = await import("./index");
const { migrate, pool } = await import("./db");

const EDGE = "100.64.12.34"; // the socket peer: Railway's edge (its range isn't published and may change)
const CLIENT = "203.0.113.7"; // what the edge appended: the real client
const forged = (i: number) => ({ "x-forwarded-for": `198.51.100.${i}, ${CLIENT}` }); // the client wrote the left part

/** A bare app with the same rate limit set-up as index.ts, under a given trustProxy. */
async function mini(trustProxy: boolean | ((a: string, h: number) => boolean)) {
  const app = Fastify({ trustProxy });
  await app.register(rateLimit, { global: true, max: 5, timeWindow: "1 minute", keyGenerator: (req) => req.ip });
  app.get("/ip", async (req) => ({ ip: req.ip }));
  await app.ready();
  return app;
}
const ipSeen = async (app: Awaited<ReturnType<typeof mini>>, headers: Record<string, string>) =>
  (await app.inject({ method: "GET", url: "/ip", remoteAddress: EDGE, headers })).json().ip;

describe("client address behind the edge", () => {
  it("trustProxy: true (before) believes the client-written entry, so a new forged address dodges the limit every time", async () => {
    const app = await mini(true);
    expect(await ipSeen(app, forged(1))).toBe("198.51.100.1");
    const statuses: number[] = [];
    for (let i = 0; i < 20; i++) statuses.push((await app.inject({ method: "GET", url: "/ip", remoteAddress: EDGE, headers: forged(i) })).statusCode);
    expect(statuses.every((s) => s === 200)).toBe(true); // 20 requests through a limit of 5
    await app.close();
  });
  it("trusting only the edge (after) sees the edge's entry, whatever the client wrote", async () => {
    const app = await mini(trustRailwayEdge);
    expect(await ipSeen(app, forged(1))).toBe(CLIENT);
    expect(await ipSeen(app, forged(2))).toBe(CLIENT);
    expect(await ipSeen(app, { "x-forwarded-for": CLIENT })).toBe(CLIENT); // a client that sent nothing
    expect(await ipSeen(app, {})).toBe(EDGE); // no header at all (not through the edge): the peer itself
    const statuses: number[] = [];
    for (let i = 0; i < 8; i++) statuses.push((await app.inject({ method: "GET", url: "/ip", remoteAddress: EDGE, headers: forged(i) })).statusCode);
    expect(statuses.filter((s) => s === 200)).toHaveLength(2); // one bucket for that client: 3 used above + 2 = the limit of 5
    await app.close();
  });
  it("a bare hop count is no option: Fastify ignores it and every player would be the edge", async () => {
    const app = await mini(1 as unknown as boolean);
    expect(await ipSeen(app, forged(1))).toBe(EDGE);
    await app.close();
  });
});

describe("the real app", () => {
  let app: Awaited<ReturnType<typeof buildApp>>;
  beforeAll(async () => { await migrate(); app = await buildApp(); await app.ready(); });
  afterAll(async () => { await app.close(); await pool.end(); });

  it("limits sign-in by the real client address, so forged X-Forwarded-For entries don't get past it", async () => {
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++) {
      const r = await app.inject({ method: "POST", url: "/auth/email/start", remoteAddress: EDGE, headers: forged(i), payload: { email: `px${i}@lb.dev` } });
      statuses.push(r.statusCode);
    }
    expect(statuses.slice(0, 5).every((s) => s === 200)).toBe(true);
    expect(statuses.slice(5)).toEqual([429, 429]);
    const other = await app.inject({ method: "POST", url: "/auth/email/start", remoteAddress: EDGE, headers: { "x-forwarded-for": "203.0.113.99" }, payload: { email: "px-other@lb.dev" } });
    expect(other.statusCode).toBe(200); // another client behind the same edge has its own bucket
  });
});
