// The online client (useRemoteGame) against a fake server: a game change the server announces while orders are in
// flight is loaded once the outbox is idle, a lost undo is sent again on Retry and undoes once, and a
// phase advance pressed twice moves the game on once while repeat purchases all go through.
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
  return { connected: () => true, watchStatus: () => () => {}, watchUser: () => () => {}, watchGame: (_id: string, f: (v: number) => void) => { note = f; return () => { note = null; }; }, __note: (v: number) => note?.(v) };
});

// ---- fake server --------------------------------------------------------------------------------------------------
type Server = { version: number; state: GameState; history: GameState[]; seen: Set<string>; gets: number; hold: Promise<void> | null; dropNext: boolean; offline: boolean; posts: any[]; undos?: number };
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
    const body = JSON.parse(init.body!), { action, requestId, expect: e } = body;
    srv.posts.push(body);
    if (srv.offline) throw new TypeError("Failed to fetch");
    // as the server (apps/server/src/games.ts staleAdvance): an advance for a phase the game has left changes nothing
    const stale = ["endPhase", "research"].includes(action.type) && e && (e.phase !== srv.state.phase || e.round !== srv.state.round || e.active !== srv.state.active);
    if (!srv.seen.has(requestId) && !stale) { srv.seen.add(requestId); commit(apply(srv.state, action), [...srv.history, srv.state]); }
    out = viewOf();
  } else if (init?.method === "POST" && path === "/undo") {
    // as the server: an undo's request id is applied once
    const requestId = init.body ? JSON.parse(init.body).requestId : undefined;
    srv.undos = (srv.undos ?? 0) + 1;
    if (srv.offline) throw new TypeError("Failed to fetch");
    if (!requestId || !srv.seen.has(`undo:${requestId}`)) { if (requestId) srv.seen.add(`undo:${requestId}`); commit({ ...srv.history.at(-1)!, chat: srv.state.chat }, srv.history.slice(0, -1)); }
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

const { advanceTiming } = await import("./remote");
const timing = { ...advanceTiming };
beforeEach(() => {
  srv = { version: 1, state: newGame(7, { research: false }), history: [], seen: new Set(), gets: 0, hold: null, dropNext: false, offline: false, posts: [] };
  Object.assign(advanceTiming, timing);
});
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const endPhase = { type: "endPhase" } as Action;
const advances = () => srv.posts.filter((b) => b.action.type === "endPhase");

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

  it("a lost undo: Retry sends it again with the same id, so it undoes once and the player sees the result", async () => {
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
    expect(srv.undos).toBe(2);                  // sent twice
    expect(srv.state.reserve.J).toHaveLength(1); // undone once
    expect(h.out.api.session.game.reserve.J).toHaveLength(1);
    expect(h.out.view.version).toBe(srv.version);
  });

  it("the offline bar says what is waiting: an undo, then an undo and a move, then a move", async () => {
    const h = React.__mount(() => useRemoteGame("g1", () => {}));
    await tick();
    h.out.api.act(buy); await tick();
    srv.offline = true;
    h.out.api.undo(); await tick();
    expect(h.out.remote.offline.body).toMatch(/^Your undo may not have reached the server/);
    h.out.api.act(buy); await tick();
    expect(h.out.remote.offline.body).toMatch(/^Your undo and 1 more order may not have reached/);
    srv.offline = false;
    h.out.remote.offline.retry(); await tick();
    expect(h.out.remote.offline).toBeNull();
    srv.offline = true;
    h.out.api.act(buy); await tick();
    expect(h.out.remote.offline.body).toMatch(/^Your move may not have reached the server/);
    expect(h.out.remote.offline.body).not.toMatch(/wasn't sent/);
  });

  it("two intentional undos (different ids) undo twice; an undo that never left is sent on Retry", async () => {
    const h = React.__mount(() => useRemoteGame("g1", () => {}));
    await tick();
    h.out.api.act(buy); await tick(); h.out.api.act(buy); await tick(); h.out.api.act(buy); await tick();
    h.out.api.undo(); await tick(); h.out.api.undo(); await tick();
    expect(srv.state.reserve.J).toHaveLength(1);
    srv.offline = true;
    h.out.api.undo(); await tick();
    expect(h.out.remote.offline).not.toBeNull();
    expect(srv.state.reserve.J).toHaveLength(1);
    srv.offline = false;
    h.out.remote.offline.retry(); await tick();
    expect(srv.state.reserve.J).toHaveLength(0);
  });
});

describe("online client: a phase advance pressed twice moves on once", () => {
  it("two presses before the screen updates (same handler): one advance is sent, attack moves are not skipped", async () => {
    const h = React.__mount(() => useRemoteGame("g1", () => {}));
    await tick();
    const api = h.out.api;
    expect(api.act(endPhase)).toBe(true);
    expect(api.act(endPhase)).toBe(false);       // "Done buying" clicked twice within a frame
    await tick();
    expect(advances()).toHaveLength(1);
    expect(advances()[0].expect).toEqual({ phase: "purchase", round: 1, active: "J" });
    expect(srv.state.phase).toBe("combat_move");
    expect(h.out.api.session.game.phase).toBe("combat_move");
  });

  it("a second press 50 ms later lands on the next phase's button and is ignored too", async () => {
    const h = React.__mount(() => useRemoteGame("g1", () => {}));
    await tick();
    h.out.api.act(endPhase); await tick(); await sleep(50);
    expect(h.out.api.session.game.phase).toBe("combat_move"); // the screen now shows "Go to combat" in the same place
    expect(h.out.remote.advancing).toBe(true);
    expect(h.out.api.act(endPhase)).toBe(false);
    await tick();
    expect(advances()).toHaveLength(1);
    expect(srv.state.phase).toBe("combat_move");
  });

  it("Enter pressed twice on a focused advance button (two activations 30 ms apart) advances once", async () => {
    const h = React.__mount(() => useRemoteGame("g1", () => {}));
    await tick();
    const press = () => h.out.api.act(endPhase); // a button's Enter is a click: the same handler
    press(); await sleep(30); press(); await tick();
    expect(advances()).toHaveLength(1);
    expect(srv.state.phase).toBe("combat_move");
  });

  it("advances are taken again after the answer and the minimum gap, so the next phase can be ended", async () => {
    advanceTiming.gap = 40;
    const h = React.__mount(() => useRemoteGame("g1", () => {}));
    await tick();
    h.out.api.act(endPhase); await tick(); await sleep(60); await tick();
    expect(h.out.remote.advancing).toBe(false);
    expect(h.out.api.act(endPhase)).toBe(true); // a deliberate "Go to combat"
    await tick();
    expect(advances().map((b) => b.expect.phase)).toEqual(["purchase", "combat_move"]);
    expect(srv.state.phase).toBe("combat");
  });

  it("purchases are never held back: + pressed three times buys three, even right after an advance", async () => {
    const h = React.__mount(() => useRemoteGame("g1", () => {}));
    await tick();
    const api = h.out.api;
    expect([api.act(buy), api.act(buy), api.act(buy)]).toEqual([true, true, true]); // three clicks within a frame
    await tick();
    expect(srv.state.reserve.J).toHaveLength(3);
    expect(new Set(srv.posts.map((b) => b.requestId)).size).toBe(3);
    expect(srv.posts.every((b) => b.expect === undefined)).toBe(true);
  });

  it("a slow server: the advance stops waiting after the timeout, so the buttons never stay stuck", async () => {
    advanceTiming.timeout = 80; advanceTiming.gap = 0;
    const h = React.__mount(() => useRemoteGame("g1", () => {}));
    await tick();
    let answer!: () => void;
    srv.hold = new Promise((r) => { answer = r; });
    h.out.api.act(endPhase); await tick();
    expect(h.out.remote.advancing).toBe(true);
    await sleep(120); await tick();
    expect(h.out.remote.advancing).toBe(false);   // re-enabled while the answer is still on the wire
    expect(h.out.remote.pending).toBe(1);         // and the header still says "Waiting for server…"
    srv.hold = null; answer(); await tick();
    expect(h.out.remote.pending).toBe(0);
    expect(srv.state.phase).toBe("combat_move");
  });

  it("an advance that can't reach the server re-enables the buttons and keeps the order for Retry", async () => {
    advanceTiming.gap = 0;
    const h = React.__mount(() => useRemoteGame("g1", () => {}));
    await tick();
    srv.offline = true;
    h.out.api.act(endPhase); await tick();
    expect(h.out.remote.offline).not.toBeNull();
    expect(h.out.remote.advancing).toBe(false);
    srv.offline = false;
    h.out.remote.offline.retry(); await tick();
    expect(srv.state.phase).toBe("combat_move");
    expect(new Set(advances().map((b) => b.requestId)).size).toBe(1); // Retry sent the same request id
  });

  it("an advance queued behind an order that can't reach the server is released at once too", async () => {
    advanceTiming.gap = 0;
    const h = React.__mount(() => useRemoteGame("g1", () => {}));
    await tick();
    srv.offline = true;
    h.out.api.act(buy); h.out.api.act(endPhase); await tick();
    expect(h.out.remote.offline).not.toBeNull();
    expect(h.out.remote.pending).toBe(2);
    expect(h.out.remote.advancing).toBe(false);
    srv.offline = false;
    h.out.remote.offline.retry(); await tick();
    expect(srv.state.reserve.J).toHaveLength(1);
    expect(srv.state.phase).toBe("combat_move");
  });

  it("an advance retried after a lost answer is applied once (same request id)", async () => {
    const h = React.__mount(() => useRemoteGame("g1", () => {}));
    await tick();
    srv.dropNext = true;
    h.out.api.act(endPhase); await tick();
    expect(srv.state.phase).toBe("combat_move");
    h.out.remote.offline.retry(); await tick();
    expect(srv.state.phase).toBe("combat_move");
    expect(h.out.api.session.game.phase).toBe("combat_move");
  });
});

describe("[0.3.0 candidate] #193 + #196: catching up while an advance waits", () => {
  it("a rival's change heard while an advance is on its way is loaded once idle, and a second press still doesn't advance", async () => {
    const h = React.__mount(() => useRemoteGame("g1", () => {}));
    await tick();
    let answer!: () => void;
    srv.hold = new Promise((r) => { answer = r; });
    expect(h.out.api.act(endPhase)).toBe(true); await tick(); // Done buying: applied on the server, its answer on the wire
    chatFromRival();                                           // another player chats: the server moves on to version 3
    live.__note(srv.version);                                  // its note arrives while the advance is in flight
    expect(h.out.api.act(endPhase)).toBe(false);               // a second press during the wait is ignored (#196)
    srv.hold = null; answer(); await tick();
    expect(advances()).toHaveLength(1);
    expect(srv.state.phase).toBe("combat_move");               // the attack moves were not skipped
    expect(h.out.remote.pending).toBe(0);
    expect(h.out.view.version).toBe(srv.version);              // #193: the skipped note was loaded once the outbox was idle
    expect(h.out.api.session.game.chat).toHaveLength(1);
    expect(h.out.api.session.game.phase).toBe("combat_move");
  });
});
