// The online client (useRemoteGame) against a fake server: a game change the server announces while orders are in
// flight is loaded once the outbox is idle, and a lost undo is followed by a reload when the player taps Retry.
// React is a minimal hooks runtime here so the hook runs in Node; live.ts is a stub whose game note the test fires.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apply, newGame, POWERS, type Action, type GameState } from "@game/engine";

vi.mock("react", () => {
  type Inst = { fn: () => any; slots: any[]; i: number; out: any; effects: (() => void)[]; queued: boolean };
  let cur: Inst | null = null;
  const same = (a?: any[], b?: any[]) => !!a && !!b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
  const render = (inst: Inst) => { cur = inst; inst.i = 0; inst.effects = []; inst.out = inst.fn(); cur = null; inst.effects.forEach((e) => e()); };
  const slot = (init: () => any) => { const inst = cur!; const k = inst.i++; if (!(k in inst.slots)) inst.slots[k] = init(); return { inst, k, s: inst.slots[k] }; };
  return {
    useState(init: any) {
      const { inst, s } = slot(() => ({ v: init }));
      s.set ??= (n: any) => { const v = typeof n === "function" ? n(s.v) : n; if (Object.is(v, s.v)) return; s.v = v; if (!inst.queued) { inst.queued = true; queueMicrotask(() => { inst.queued = false; render(inst); }); } };
      return [s.v, s.set];
    },
    useRef: (init: any) => slot(() => ({ current: init })).s,
    useCallback(fn: any, deps: any[]) { const { inst, k, s } = slot(() => ({ fn, deps })); if (!same(s.deps, deps)) inst.slots[k] = { fn, deps }; return inst.slots[k].fn; },
    useEffect(fn: () => any, deps?: any[]) {
      const { inst, s } = slot(() => ({ ran: false, deps: undefined as any }));
      if (!s.ran || !same(s.deps, deps)) { s.ran = true; s.deps = deps; inst.effects.push(() => { s.stop?.(); const c = fn(); s.stop = typeof c === "function" ? c : undefined; }); }
    },
    __mount(fn: () => any) { const inst: Inst = { fn, slots: [], i: 0, out: null, effects: [], queued: false }; render(inst); return inst; },
  };
});
vi.mock("./live", () => {
  let note: ((v: number) => void) | null = null;
  return { connected: () => true, watchStatus: () => () => {}, watchGame: (_id: string, f: (v: number) => void) => { note = f; return () => { note = null; }; }, __note: (v: number) => note?.(v) };
});

// ---- fake server --------------------------------------------------------------------------------------------------
type Server = { version: number; state: GameState; history: GameState[]; seen: Set<string>; gets: number; hold: Promise<void> | null; dropNext: boolean };
let srv: Server;
const viewOf = () => ({ id: "g1", name: "Test", status: "active", version: srv.version, winner: null, deadline: null, mine: ["J", "G"], canUndo: srv.history.length > 0,
  config: { turnHours: 24, toggles: {} }, seats: POWERS.map((p) => ({ power: p, kind: "human", userName: "P" })), state: srv.state });
const commit = (s: GameState, history = srv.history) => { srv.state = s; srv.history = history; srv.version++; };
const chatFromRival = () => commit(apply(srv.state, { type: "chat", from: "B", channel: "all", text: "hello" } as Action));
vi.stubGlobal("localStorage", { getItem: () => "token", setItem: () => {}, removeItem: () => {} });
vi.stubGlobal("fetch", async (url: string, init?: { method?: string; body?: string }) => {
  const path = url.replace(/^.*\/games\/g1/, "");
  let out: object;
  if (init?.method === "POST" && path === "/action") {
    const { action, requestId } = JSON.parse(init.body!);
    if (!srv.seen.has(requestId)) { srv.seen.add(requestId); commit(apply(srv.state, action), [...srv.history, srv.state]); }
    out = viewOf();
  } else if (init?.method === "POST" && path === "/undo") {
    commit({ ...srv.history.at(-1)!, chat: srv.state.chat }, srv.history.slice(0, -1));
    out = viewOf();
  } else if (path === "") { srv.gets++; out = viewOf(); }
  else out = { version: srv.version };
  if (srv.hold) await srv.hold; // the answer is on the wire
  if (srv.dropNext && init?.method === "POST") { srv.dropNext = false; throw new TypeError("Failed to fetch"); } // applied, answer lost
  return new Response(JSON.stringify(out), { status: 200 });
});

const React: any = await import("react");
const live: any = await import("./live");
const { useRemoteGame } = await import("./remote");
const tick = async () => { for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0)); };
const buy = { type: "buy", unit: "infantry", n: 1 } as Action;

beforeEach(() => { srv = { version: 1, state: newGame(7, { research: false }), history: [], seen: new Set(), gets: 0, hold: null, dropNext: false }; });

describe("online client: catching up after orders in flight", () => {
  it("a game change announced while an order is in flight is loaded once the outbox is idle", async () => {
    const h = React.__mount(() => useRemoteGame("g1", () => {}));
    await tick();
    let answer!: () => void;
    srv.hold = new Promise((r) => { answer = r; });
    h.out.api.act(buy); await tick();          // the buy is applied on the server; its answer (version 2) is still on the wire
    chatFromRival();                            // then another player chats: version 3
    live.__note(srv.version);                   // the server's note arrives while the buy is in flight
    srv.hold = null; answer(); await tick();
    expect(h.out.remote.pending).toBe(0);
    expect(h.out.view.version).toBe(3);         // without the catch-up the client stayed on version 2 until the next game event
    expect(h.out.api.session.game.chat).toHaveLength(1);
    expect(h.out.api.session.game.reserve.J).toHaveLength(1);
  });

  it("a note for the player's own move does not cost an extra load", async () => {
    const h = React.__mount(() => useRemoteGame("g1", () => {}));
    await tick();
    const gets = srv.gets;
    let answer!: () => void;
    srv.hold = new Promise((r) => { answer = r; });
    h.out.api.act(buy); await tick();
    live.__note(srv.version);                   // the note for this very buy
    srv.hold = null; answer(); await tick();
    expect(h.out.view.version).toBe(2);
    expect(srv.gets).toBe(gets);
  });

  it("a lost undo: Retry loads the game, so the player sees the undo was applied before undoing again", async () => {
    const h = React.__mount(() => useRemoteGame("g1", () => {}));
    await tick();
    h.out.api.act(buy); await tick(); h.out.api.act(buy); await tick();
    expect(srv.state.reserve.J).toHaveLength(2);
    srv.dropNext = true;
    h.out.api.undo(); await tick();             // the server undid one buy, the answer was lost
    expect(srv.state.reserve.J).toHaveLength(1);
    expect(h.out.remote.offline).not.toBeNull();
    expect(h.out.api.session.game.reserve.J).toHaveLength(2); // stale until Retry
    h.out.remote.offline.retry(); await tick();
    expect(h.out.remote.offline).toBeNull();
    expect(h.out.api.session.game.reserve.J).toHaveLength(1);
    expect(h.out.view.version).toBe(srv.version);
  });
});
