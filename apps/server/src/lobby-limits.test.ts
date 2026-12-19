// GET /lobbies/open under load: its result cap and its own rate limit, at the real limit (60 a minute per address).
import { beforeAll, afterAll, describe, expect, it } from "vitest";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://game:game@localhost:5432/game_test";
process.env.AUTH_RATE_LIMIT_PER_MIN = "1000";
delete process.env.OPEN_LOBBIES_RATE_LIMIT_PER_MIN;
const { buildApp } = await import("./index");
const { migrate, pool } = await import("./db");
const { caller, signIn } = await import("./test-helpers");
const { OPEN_LOBBIES_CAP, OPEN_LOBBIES_PER_MIN } = await import("./lobby");

let app: Awaited<ReturnType<typeof buildApp>>;
type S = Awaited<ReturnType<typeof signIn>>;
let host: S, viewer: S, phone: S, tablet: S;

beforeAll(async () => {
  await migrate();
  await pool.query("truncate users, games, outbox, email_codes cascade");
  app = await buildApp();
  await app.ready();
  host = await signIn(app, "lim-host@lb.dev", "Host");
  viewer = await signIn(app, "lim-viewer@lb.dev", "Viewer", "web");
  phone = await signIn(app, "lim-viewer@lb.dev", undefined, "ios"); // the same account on two more devices
  tablet = await signIn(app, "lim-viewer@lb.dev", undefined, "ios");
});
afterAll(async () => { await app.close(); await pool.end(); });

/** GET /lobbies/open as `who`, from the client address `ip`. */
const list = async (who: S, ip: string) => {
  const r = await app.inject({ method: "GET", url: "/lobbies/open", remoteAddress: ip, headers: { authorization: `Bearer ${who.accessToken}` } });
  return { status: r.statusCode, body: r.json() as any, retryAfter: r.headers["retry-after"] };
};

describe("GET /lobbies/open: cap and rate limit", () => {
  it("uses 60 a minute per address", () => { expect(OPEN_LOBBIES_PER_MIN()).toBe(60); });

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

  it("stays under the limit for one account on 3 browser tabs and 2 iPhones behind one address, in a busy minute", async () => {
    const ip = "10.0.2.1";
    let n = 0;
    const statuses: number[] = [];
    const hit = async (who: S) => { n++; statuses.push((await list(who, ip)).status); };
    // Web: each visible tab polls every 20 s (3 a minute); one tab also has Refresh clicked as fast as the app allows (every 2 s).
    for (let tab = 0; tab < 3; tab++) for (let k = 0; k < 3; k++) await hit(viewer);
    for (let k = 0; k < 30; k++) await hit(viewer);
    // iOS: no timer; each device opens the screen, pulls to refresh and taps Refresh.
    for (const d of [phone, tablet]) for (let k = 0; k < 3; k++) await hit(d);
    expect(n).toBe(45);
    expect(statuses.every((s) => s === 200)).toBe(true);
  });

  it("answers 429 with Retry-After and a plain message past the limit, for that address only", async () => {
    const ip = "10.0.3.1";
    for (let k = 0; k < 60; k++) expect((await list(viewer, ip)).status).toBe(200);
    const over = await list(viewer, ip);
    expect(over.status).toBe(429);
    expect(over.body).toEqual({ error: "Too many requests. Try again in a moment." });
    expect(Number(over.retryAfter)).toBeGreaterThan(0);
    expect(Number(over.retryAfter)).toBeLessThanOrEqual(60);
    expect((await list(viewer, "10.0.3.2")).status).toBe(200); // someone else is unaffected
    // Other endpoints keep the global limit for the throttled address.
    const games = await app.inject({ method: "GET", url: "/games", remoteAddress: ip, headers: { authorization: `Bearer ${viewer.accessToken}` } });
    expect(games.statusCode).toBe(200);
  });
});
