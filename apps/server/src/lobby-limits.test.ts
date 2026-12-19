// GET /lobbies/open under load: its result cap, its limit per signed-in player (60 a minute) and its looser backstop
// per address (set to 100 here so a flood is cheap to show; 300 by default).
import { beforeAll, afterAll, describe, expect, it } from "vitest";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://game:game@localhost:5432/game_test";
process.env.AUTH_RATE_LIMIT_PER_MIN = "1000";
delete process.env.OPEN_LOBBIES_RATE_LIMIT_PER_MIN;
process.env.OPEN_LOBBIES_RATE_LIMIT_PER_IP_PER_MIN = "100";
const { buildApp } = await import("./index");
const { migrate, pool } = await import("./db");
const { caller, signIn } = await import("./test-helpers");
const { OPEN_LOBBIES_CAP, OPEN_LOBBIES_PER_MIN } = await import("./lobby");

let app: Awaited<ReturnType<typeof buildApp>>;
type S = Awaited<ReturnType<typeof signIn>>;
let host: S, viewer: S, phone: S, tablet: S, hammer: S;
const crowd: S[] = [];

beforeAll(async () => {
  await migrate();
  await pool.query("truncate users, games, outbox, email_codes cascade");
  app = await buildApp();
  await app.ready();
  host = await signIn(app, "lim-host@lb.dev", "Host");
  viewer = await signIn(app, "lim-viewer@lb.dev", "Viewer", "web");
  phone = await signIn(app, "lim-viewer@lb.dev", undefined, "ios"); // the same account on two more devices
  tablet = await signIn(app, "lim-viewer@lb.dev", undefined, "ios");
  hammer = await signIn(app, "lim-hammer@lb.dev");
  for (let i = 0; i < 20; i++) crowd.push(await signIn(app, `lim-crowd${i}@lb.dev`));
});
afterAll(async () => { await app.close(); await pool.end(); });

/** GET /lobbies/open as `who` (or with a made-up token), from the client address `ip`. */
const list = async (who: S | string, ip: string) => {
  const token = typeof who === "string" ? who : who.accessToken;
  const r = await app.inject({ method: "GET", url: "/lobbies/open", remoteAddress: ip, headers: { authorization: `Bearer ${token}` } });
  return { status: r.statusCode, body: r.json() as any, retryAfter: r.headers["retry-after"] };
};

describe("GET /lobbies/open: cap and rate limits", () => {
  it("uses 60 a minute per player", () => { expect(OPEN_LOBBIES_PER_MIN()).toBe(60); });

  it("returns at most 50 lobbies, newest first", async () => {
    const call = caller(app);
    const made: string[] = [];
    for (let i = 0; i < OPEN_LOBBIES_CAP + 5; i++)
      made.push((await call("POST", "/lobbies", host.accessToken, { name: `Cap ${i}`, players: 2, public: true })).body.id);
    // Distinct, increasing creation times (the inserts can share a millisecond): test data only.
    for (const [i, id] of made.entries()) await pool.query("update games set created_at = now() - make_interval(secs => $2) where id = $1", [id, (made.length - i) * 10]);
    const r = await list(viewer, "10.0.1.1");
    expect(r.status).toBe(200);
    expect(r.body.lobbies.map((l: any) => l.id)).toEqual(made.slice(-OPEN_LOBBIES_CAP).reverse());
  });

  it("stays under the limit for one account on 3 browser tabs and 2 iPhones, in a busy minute", async () => {
    const ip = "10.0.2.1";
    const statuses: number[] = [];
    const hit = async (who: S) => { statuses.push((await list(who, ip)).status); };
    // Web: each visible tab polls every 20 s (3 a minute); one tab also has Refresh clicked as fast as the app allows (every 2 s).
    for (let tab = 0; tab < 3; tab++) for (let k = 0; k < 3; k++) await hit(viewer);
    for (let k = 0; k < 30; k++) await hit(viewer);
    // iOS: no timer; each device opens the screen, pulls to refresh and taps Refresh.
    for (const d of [phone, tablet]) for (let k = 0; k < 3; k++) await hit(d);
    expect(statuses).toHaveLength(45);
    expect(statuses.every((s) => s === 200)).toBe(true);
  });

  it("never throttles 20 players behind one address (school wifi, CGNAT) at the apps' cadence", async () => {
    const ip = "10.0.4.1";
    const statuses: number[] = [];
    // A minute each: 3 polls from a web tab and one Refresh (80 requests, more than a 60-per-address limit would allow).
    for (const who of crowd) for (let k = 0; k < 4; k++) statuses.push((await list(who, ip)).status);
    expect(statuses).toHaveLength(80);
    expect(statuses.every((s) => s === 200)).toBe(true);
  });

  it("throttles one player hammering, with Retry-After and a plain message, and nobody else", async () => {
    const ip = "10.0.3.1";
    for (let k = 0; k < 60; k++) expect((await list(hammer, ip)).status).toBe(200);
    const over = await list(hammer, ip);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: "Too many requests. Try again in a moment." });
    expect(Number(over.retryAfter)).toBeGreaterThan(0);
    expect(Number(over.retryAfter)).toBeLessThanOrEqual(60);
    expect((await list(hammer, "10.0.3.9")).status).toBe(429); // the same player from another address: still the same player
    expect((await list(host, ip)).status).toBe(200); // someone else on the same address is unaffected
    const games = await app.inject({ method: "GET", url: "/games", remoteAddress: ip, headers: { authorization: `Bearer ${hammer.accessToken}` } });
    expect(games.statusCode).toBe(200); // other endpoints keep the global limit
  });

  it("counts made-up tokens by address, and stops a flood from one address across many players", async () => {
    const fake = Array.from({ length: 61 }, (_, i) => list(`not-a-token-${i}`, "10.0.5.1"));
    const res = await Promise.all(fake);
    expect(res.filter((r) => r.status === 401)).toHaveLength(60);
    expect(res.filter((r) => r.status === 429)).toHaveLength(1); // a new token per request doesn't buy a new bucket
    // The backstop (100 a minute per address here): 20 players at 6 each from one address.
    const statuses: number[] = [];
    for (let k = 0; k < 6; k++) for (const who of crowd) statuses.push((await list(who, "10.0.6.1")).status);
    expect(statuses.filter((s) => s === 200)).toHaveLength(100);
    expect(statuses.filter((s) => s === 429)).toHaveLength(20);
  });
});
