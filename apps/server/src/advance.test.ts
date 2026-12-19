// A phase advance sent twice (double click, second tap, a retry under a new request id) moves the game on once: an
// advance carrying `expect` for a phase the game has already left is a no-op that returns the current view.
import { beforeAll, afterAll, describe, expect, it } from "vitest";
process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://game:game@localhost:5432/game_test";
process.env.AUTH_RATE_LIMIT_PER_MIN = "1000";
const { buildApp } = await import("./index");
const { migrate, pool } = await import("./db");
const { staleAdvance } = await import("./games");
const { caller, signIn } = await import("./test-helpers");

let app: Awaited<ReturnType<typeof buildApp>>;
let call: ReturnType<typeof caller>;
type S = Awaited<ReturnType<typeof signIn>>;
let ann: S, ben: S, cat: S;

beforeAll(async () => {
  await migrate();
  await pool.query("truncate users, games, outbox, email_codes cascade");
  app = await buildApp();
  await app.ready();
  call = caller(app);
  ann = await signIn(app, "ann@adv.dev", "Ann");
  ben = await signIn(app, "ben@adv.dev", "Ben");
  cat = await signIn(app, "cat@adv.dev", "Cat");
});
afterAll(async () => { await app.close(); await pool.end(); });

/** Ann holds the Axis (Japan moves first, in purchase), Ben the Allies. */
async function game(toggles: Record<string, boolean> = { research: false }) {
  const g = (await call("POST", "/lobbies", ann.accessToken, { name: "Advance", players: 2, hostGroup: 1, toggles })).body;
  await call("POST", "/lobbies/join", ben.accessToken, { code: g.inviteCode });
  return g.id as string;
}
const view = async (id: string) => (await call("GET", `/games/${id}`, ann.accessToken)).body;
const act = (id: string, body: object, who: S = ann) => call("POST", `/games/${id}/action`, who.accessToken, body);
let n = 0;
const rid = () => `adv-${++n}`;
const at = (v: any) => ({ phase: v.state.phase, round: v.state.round, active: v.state.active });

describe("phase advances with expect", () => {
  it("a double advance (two request ids, same expected phase) moves on once", async () => {
    const id = await game();
    const v0 = await view(id);
    expect(v0.state.phase).toBe("purchase");
    const e = at(v0);
    const first = await act(id, { action: { type: "endPhase" }, requestId: rid(), expect: e });
    const second = await act(id, { action: { type: "endPhase" }, requestId: rid(), expect: e });
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(first.body.state.phase).toBe("combat_move");
    expect(second.body.state.phase).toBe("combat_move"); // attack moves were not skipped
    expect(second.body.version).toBe(first.body.version);
    expect((await view(id)).state.phase).toBe("combat_move");
  });

  it("two advances in flight at once still move on once", async () => {
    const id = await game();
    const e = at(await view(id));
    const both = await Promise.all([0, 1].map(() => act(id, { action: { type: "endPhase" }, requestId: rid(), expect: e })));
    expect(both.map((r) => r.status)).toEqual([200, 200]);
    expect((await view(id)).state.phase).toBe("combat_move");
  });

  it("a stale expect is a no-op that returns the current view, not an error", async () => {
    const id = await game();
    await act(id, { action: { type: "buy", unit: "infantry", n: 1 } });
    const before = await view(id);
    for (const e of [{ phase: "deploy" }, { phase: "purchase", round: 2 }, { phase: "purchase", round: 1, active: "G" }]) {
      const r = await act(id, { action: { type: "endPhase" }, requestId: rid(), expect: e });
      expect(r.status).toBe(200);
      expect(r.body.version).toBe(before.version);
      expect(r.body.state).toEqual(before.state);
      expect(r.body.canUndo).toBe(true);
    }
    // the matching one is applied
    const ok = await act(id, { action: { type: "endPhase" }, requestId: rid(), expect: at(before) });
    expect(ok.body.state.phase).toBe("combat_move");
  });

  it("a double End turn: the second is a no-op, not 'It isn't your turn'", async () => {
    const id = await game();
    let v = await view(id);
    for (let i = 0; i < 6 && v.state.phase !== "deploy"; i++) v = (await act(id, { action: { type: "endPhase" }, expect: at(v) })).body;
    expect(v.state).toMatchObject({ phase: "deploy", active: "J" });
    const e = at(v);
    const first = await act(id, { action: { type: "endPhase" }, requestId: rid(), expect: e });
    expect(first.body.state.active).not.toBe("J");
    const again = await act(id, { action: { type: "endPhase" }, requestId: rid(), expect: e });
    expect(again.status).toBe(200);
    expect(again.body.version).toBe(first.body.version);
  });

  it("someone without a seat gets no view from a stale advance", async () => {
    const id = await game();
    const r = await act(id, { action: { type: "endPhase" }, expect: { phase: "deploy" } }, cat);
    expect(r.status).toBe(403);
    expect(r.body.state).toBeUndefined();
  });

  it("research (which leaves the research phase) is held back the same way", async () => {
    const id = await game({ research: true });
    const v0 = await view(id);
    expect(v0.state.phase).toBe("research");
    const e = at(v0);
    const first = await act(id, { action: { type: "research", attempts: 0 }, requestId: rid(), expect: e });
    const second = await act(id, { action: { type: "research", attempts: 0 }, requestId: rid(), expect: e });
    expect(first.body.state.phase).toBe("purchase");
    expect(second.status).toBe(200); // not 422 "Already researched this turn"
    expect(second.body.state.phase).toBe("purchase");
  });
});

describe("old clients and repeat orders are unchanged", () => {
  it("advances without expect apply every time, as before", async () => {
    const id = await game();
    await act(id, { action: { type: "endPhase" }, requestId: rid() });
    const r = await act(id, { action: { type: "endPhase" }, requestId: rid() });
    expect(r.body.state.phase).toBe("combat");
  });

  it("a buy repeated three times with distinct request ids buys three", async () => {
    const id = await game();
    const before = (await view(id)).state.reserve.J.length;
    for (let i = 0; i < 3; i++) expect((await act(id, { action: { type: "buy", unit: "infantry", n: 1 }, requestId: rid(), expect: { phase: "purchase", round: 1, active: "J" } })).status).toBe(200);
    expect((await view(id)).state.reserve.J.length - before).toBe(3);
  });

  it("expect only holds back advances: a buy with a stale expect is still applied (or refused by the rules)", async () => {
    const id = await game();
    const r = await act(id, { action: { type: "buy", unit: "infantry", n: 1 }, requestId: rid(), expect: { phase: "deploy" } });
    expect(r.status).toBe(200);
    expect(r.body.state.reserve.J).toContain("infantry");
  });

  it("the same request id sent twice is still applied once", async () => {
    const id = await game();
    const body = { action: { type: "endPhase" }, requestId: rid() };
    await act(id, body);
    expect((await act(id, body)).body.state.phase).toBe("combat_move");
  });
});

describe("staleAdvance", () => {
  const s = { phase: "purchase", round: 3, active: "G" } as any;
  it("compares only what the client sent, and only for advances", () => {
    expect(staleAdvance(s, { type: "endPhase" }, undefined)).toBe(false);
    expect(staleAdvance(s, { type: "endPhase" }, null)).toBe(false);
    expect(staleAdvance(s, { type: "endPhase" }, "purchase")).toBe(false);
    expect(staleAdvance(s, { type: "endPhase" }, {})).toBe(false);
    expect(staleAdvance(s, { type: "endPhase" }, { phase: "purchase", round: 3, active: "G" })).toBe(false);
    expect(staleAdvance(s, { type: "endPhase" }, { phase: "combat_move" })).toBe(true);
    expect(staleAdvance(s, { type: "endPhase" }, { round: 2 })).toBe(true);
    expect(staleAdvance(s, { type: "endPhase" }, { active: "J" })).toBe(true);
    expect(staleAdvance(s, { type: "research", attempts: 1 }, { phase: "research" })).toBe(true);
    expect(staleAdvance(s, { type: "buy", unit: "infantry", n: 1 }, { phase: "deploy" })).toBe(false);
  });
});
