import { beforeAll, afterAll, describe, expect, it } from "vitest";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = "postgres://game:game@localhost:5432/game_test";
const { buildApp } = await import("./index");
const { migrate, pool } = await import("./db");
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
