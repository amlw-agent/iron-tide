import crypto from "node:crypto";
import { beforeAll, afterAll, describe, expect, it } from "vitest";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = "postgres://game:game@localhost:5432/game_test";
const { buildApp } = await import("./index");
const { migrate, pool, exclusively, LOCK } = await import("./db");
const { MIGRATIONS } = await import("./migrations");
const { passOverdue } = await import("./games");

let app: Awaited<ReturnType<typeof buildApp>>;
beforeAll(async () => {
  await migrate();
  await pool.query("truncate users, games, outbox cascade");
  app = await buildApp();
});
afterAll(async () => { await app.close(); await pool.end(); });

const call = async (method: any, url: string, token?: string, body?: any) => {
  const r = await app.inject({ method, url, payload: body, headers: token ? { authorization: `Bearer ${token}` } : {} });
  return { status: r.statusCode, body: r.json() as any };
};

describe("async multiplayer", () => {
  let ta = "", tb = "", gameId = "", code = "";
  it("registers and logs in", async () => {
    const a = await call("POST", "/auth/register", undefined, { email: "a@test.dev", password: "password1", name: "Ann" });
    expect(a.status).toBe(200); ta = a.body.token;
    const b = await call("POST", "/auth/register", undefined, { email: "b@test.dev", password: "password1", name: "Ben" });
    tb = b.body.token;
    expect((await call("POST", "/auth/register", undefined, { email: "a@test.dev", password: "password1", name: "x" })).status).toBe(409);
    expect((await call("POST", "/auth/login", undefined, { email: "a@test.dev", password: "nope" })).status).toBe(401);
    expect((await call("GET", "/me", ta)).body.user.name).toBe("Ann");
  });
  it("creates a lobby, invites, joins, and starts", async () => {
    const g = await call("POST", "/games", ta, { name: "Test war", power: "J", turnHours: 24, toggles: { research: false },
      seats: { G: "bot", A: "bot", R: "bot" } });
    gameId = g.body.id; code = g.body.inviteCode;
    expect((await call("POST", `/games/${gameId}/start`, ta)).status).toBe(409); // UK seat still open
    const j = await call("POST", "/games/join", tb, { code, power: "B" });
    expect(j.status).toBe(200);
    expect((await call("GET", `/games/${gameId}`, tb)).body.seats.find((s: any) => s.power === "B").userName).toBe("Ben");
    await call("POST", `/games/${gameId}/invite`, ta, { email: "c@test.dev" });
    const s = await call("POST", `/games/${gameId}/start`, ta);
    expect(s.status).toBe(200);
    expect(s.body.status).toBe("active");
    expect(s.body.state.active).toBe("J");
    expect(s.body.state.rng).toBe(0); // dice state is never sent to clients
  });
  it("enforces turn order and validates with the engine", async () => {
    expect((await call("POST", `/games/${gameId}/action`, tb, { action: { type: "endPhase" } })).status).toBe(403);
    const bad = await call("POST", `/games/${gameId}/action`, ta, { action: { type: "buy", unit: "battleship", n: 99 } });
    expect(bad.status).toBe(422);
    const ok = await call("POST", `/games/${gameId}/action`, ta, { action: { type: "buy", unit: "infantry", n: 2 } });
    expect(ok.status).toBe(200);
    expect(ok.body.canUndo).toBe(true);
    const un = await call("POST", `/games/${gameId}/undo`, ta);
    expect(un.body.state.reserve.J.length).toBe(0);
    const stale = await call("POST", `/games/${gameId}/action`, ta, { action: { type: "endPhase" }, version: 0 });
    expect(stale.status).toBe(409);
  });
  it("passes the turn, lets bots move, and emails the next human", async () => {
    let v = (await call("GET", `/games/${gameId}`, ta)).body;
    for (let i = 0; i < 6 && v.state.active === "J"; i++) v = (await call("POST", `/games/${gameId}/action`, ta, { action: { type: "endPhase" } })).body;
    expect(v.state.active).toBe("B"); // Japan -> UK (human)
    const mails = (await pool.query("select * from outbox order by id")).rows;
    expect(mails.some((m: any) => m.to_email === "b@test.dev" && m.subject.includes("Your turn"))).toBe(true);
    expect(mails.some((m: any) => m.to_email === "c@test.dev")).toBe(true);
  });
  it("auto-passes an overdue turn, then bots play until the next human", async () => {
    await pool.query("update games set turn_deadline = now() - interval '1 minute' where id=$1", [gameId]);
    expect(await passOverdue()).toBe(1);
    const v = (await call("GET", `/games/${gameId}`, ta)).body;
    expect(v.state.active).toBe("J"); // UK passed; G, A, R bots played; Japan next
    expect(v.state.round).toBe(2);
  });
});

describe("foundations", () => {
  it("reports health with the database up", async () => {
    expect(await call("GET", "/health")).toEqual({ status: 200, body: { ok: true } });
  });
  it("re-running migrations is a no-op", async () => {
    expect(await migrate()).toBe(0);
    const { rows } = await pool.query("select id from schema_migrations order by id");
    expect(rows.map((r) => r.id)).toEqual(MIGRATIONS.map((m) => m.id));
  });
  it("stores only a hash of session tokens", async () => {
    const r = await call("POST", "/auth/login", undefined, { email: "a@test.dev", password: "password1" });
    expect(r.status).toBe(200);
    const { rows } = await pool.query("select token_hash from sessions");
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.some((x) => x.token_hash === r.body.token)).toBe(false);
    expect(rows.some((x) => x.token_hash === crypto.createHash("sha256").update(r.body.token).digest("hex"))).toBe(true);
  });
  it("rejects malformed bodies with 400", async () => {
    expect((await call("POST", "/auth/login", undefined, { email: 5 })).status).toBe(400);
  });
  it("rate-limits sign-in attempts", async () => {
    let last = 0;
    for (let i = 0; i < 12; i++) last = (await call("POST", "/auth/login", undefined, { email: "a@test.dev", password: "wrong-pass" })).status;
    expect(last).toBe(429);
  });
  it("runs a locked job on one caller only", async () => {
    let ran = 0;
    const slow = () => new Promise<void>((r) => { ran++; setTimeout(r, 200); });
    const [a, b] = await Promise.all([exclusively(LOCK.timers, slow), exclusively(LOCK.timers, slow)]);
    expect([a, b].filter(Boolean).length).toBe(1);
    expect(ran).toBe(1);
  });
});
