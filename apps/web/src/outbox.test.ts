// The online outbox survives a reload of the tab (sessionStorage, per account and game): orders not yet answered are
// sent again with the same request ids, so each is applied once. It holds only actions and ids, never tokens, and it is
// forgotten on sign-out, for other accounts, when the game ends and once the server has answered.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { apply, newGame, POWERS, type Action, type GameState } from "@game/engine";

vi.mock("react", () => {
  type Inst = { fn: () => any; slots: any[]; i: number; out: any; effects: (() => void)[]; queued: boolean; dead: boolean };
  let cur: Inst | null = null;
  const same = (a?: any[], b?: any[]) => !!a && !!b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
  const render = (inst: Inst) => { if (inst.dead) return; cur = inst; inst.i = 0; inst.effects = []; inst.out = inst.fn(); cur = null; inst.effects.forEach((e) => e()); };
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
    __mount(fn: () => any) { const inst: Inst = { fn, slots: [], i: 0, out: null, effects: [], queued: false, dead: false }; render(inst); return inst; },
  };
});
vi.mock("./live", () => ({ connected: () => true, watchStatus: () => () => {}, watchGame: () => () => {}, watchUser: () => () => {} }));

// ---- browser storage: the token in localStorage names the account, sessionStorage is this tab ----------------------
const local = new Map<string, string>(), session = new Map<string, string>();
const storage = (m: Map<string, string>) => ({ getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, String(v)), removeItem: (k: string) => void m.delete(k), key: (i: number) => [...m.keys()][i] ?? null, get length() { return m.size; }, clear: () => m.clear() });
vi.stubGlobal("localStorage", storage(local));
vi.stubGlobal("sessionStorage", storage(session));
const kept = () => [...session.keys()].filter((k) => k.startsWith("ironTide.outbox."));

// ---- fake server: Ann (u-ann) holds Japan and Germany; Ben (u-ben) is not in this game ----------------------------
type Server = { version: number; state: GameState; seen: Set<string>; posts: any[]; offline: boolean; hold: Promise<void> | null; dropNext: boolean; status: string };
let srv: Server;
const users: Record<string, string> = { "tok-ann": "u-ann", "tok-ben": "u-ben" };
const viewOf = () => ({ id: "g1", name: "Test", status: srv.status, version: srv.version, winner: null, deadline: null, mine: ["J", "G"], canUndo: false,
  config: { turnHours: 24, toggles: {} }, seats: POWERS.map((p) => ({ power: p, kind: "human", userName: p === "J" || p === "G" ? "Ann" : "Rival", userId: p === "J" || p === "G" ? "u-ann" : "u-rival" })), state: srv.state });
vi.stubGlobal("fetch", async (url: string, init?: { method?: string; body?: string; headers?: Record<string, string> }) => {
  const path = url.replace(/^.*\/games\/g1/, "");
  const who = users[(init?.headers?.authorization ?? "").replace("Bearer ", "")];
  if (srv.offline) throw new TypeError("Failed to fetch");
  if (who !== "u-ann") return new Response(JSON.stringify({ error: "You're not in this game" }), { status: 403 });
  if (init?.method === "POST" && path === "/action") {
    const body = JSON.parse(init.body!);
    srv.posts.push(body);
    if (!srv.seen.has(body.requestId)) { srv.seen.add(body.requestId); srv.state = apply(srv.state, body.action); srv.version++; }
  }
  const out = path === "/version" ? { version: srv.version } : viewOf();
  if (srv.hold && init?.method === "POST") await srv.hold;
  if (srv.dropNext && init?.method === "POST") { srv.dropNext = false; throw new TypeError("Failed to fetch"); }
  return new Response(JSON.stringify(out), { status: 200 });
});

const React: any = await import("react");
const { useRemoteGame } = await import("./remote");
const { setTokens } = await import("./api");
const { clearOutboxes, loadOutbox, saveOutbox, OUTBOX_CAP, OUTBOX_MAX_AGE_MS } = await import("./outboxStore");
const tick = async () => { for (let i = 0; i < 30; i++) await new Promise((r) => setTimeout(r, 0)); };
const buy = { type: "buy", unit: "infantry", n: 1 } as Action;
const as = (token: string) => local.set("ironTide.token", token);
const mount = () => React.__mount(() => useRemoteGame("g1", () => {}));

beforeEach(() => {
  srv = { version: 1, state: newGame(7, { research: false }), seen: new Set(), posts: [], offline: false, hold: null, dropNext: false, status: "active" };
  local.clear(); session.clear(); as("tok-ann");
});

describe("the outbox survives a reload of the tab", () => {
  it("reload while the answer is on the wire: the order is sent again with the same id and applied once", async () => {
    let h = mount(); await tick();
    srv.dropNext = true;                  // the buy is applied on the server, the answer never arrives
    h.out.api.act(buy); await tick();
    expect(srv.state.reserve.J).toHaveLength(1);
    expect(kept()).toEqual(["ironTide.outbox.u-ann.g1"]);
    h.dead = true;                        // the page reloads before the player taps Retry
    h = mount(); await tick();
    expect(srv.posts).toHaveLength(2);
    expect(srv.posts[1].requestId).toBe(srv.posts[0].requestId);
    expect(srv.state.reserve.J).toHaveLength(1); // exactly one application
    expect(h.out.api.session.game.reserve.J).toHaveLength(1);
    expect(kept()).toEqual([]);           // answered: forgotten
  });

  it("orders that never left (offline) are sent after the reload, in order, each once", async () => {
    let h = mount(); await tick();
    srv.offline = true;
    h.out.api.act(buy); h.out.api.act(buy); h.out.api.act({ type: "endPhase" }); await tick();
    h.dead = true;
    srv.offline = false;
    h = mount(); await tick();
    expect(srv.posts.map((b) => b.action.type)).toEqual(["buy", "buy", "endPhase"]);
    expect(srv.posts[2].expect).toEqual({ phase: "purchase", round: 1, active: "J" });
    expect(srv.state.reserve.J).toHaveLength(2);
    expect(srv.state.phase).toBe("combat_move");
    h.dead = true;
    h = mount(); await tick();            // a second reload sends nothing more
    expect(srv.posts).toHaveLength(3);
  });

  it("keeps only actions, request ids and times: never the token", async () => {
    const h = mount(); await tick();
    srv.offline = true;
    h.out.api.act(buy); await tick();
    const raw = session.get("ironTide.outbox.u-ann.g1")!;
    expect(raw).not.toContain("tok-ann");
    const [o] = JSON.parse(raw);
    expect(Object.keys(o).sort()).toEqual(["action", "at", "requestId"]);
  });

  it("an undo is kept with its request id, in order with the orders around it", async () => {
    const h = mount(); await tick();
    srv.offline = true;
    h.out.api.act(buy); h.out.api.undo(); h.out.api.act(buy); await tick();
    const kept = JSON.parse(session.get("ironTide.outbox.u-ann.g1")!);
    expect(kept.map((o: any) => (o.undo ? "undo" : o.action.type))).toEqual(["buy", "undo", "buy"]);
    expect(typeof kept[1].requestId).toBe("string");
  });
});

describe("the kept outbox is forgotten", () => {
  it("on sign-out", async () => {
    const h = mount(); await tick();
    srv.offline = true;
    h.out.api.act(buy); await tick();
    expect(kept()).toHaveLength(1);
    setTokens(null);
    expect(kept()).toEqual([]);
  });

  it("for another account signing in to this tab, which sees and sends nothing", async () => {
    let h = mount(); await tick();
    srv.offline = true;
    h.out.api.act(buy); await tick();
    h.dead = true; srv.offline = false;
    clearOutboxes("u-ben");               // what the sign-in form does for Ben (Account.tsx finish)
    expect(kept()).toEqual([]);
    as("tok-ben");
    h = mount(); await tick();
    expect(srv.posts).toHaveLength(0);
    expect(srv.state.reserve.J).toHaveLength(0);
  });

  it("another account never reads it even if it is still there", () => {
    saveOutbox("u-ann", "g1", [{ action: buy, requestId: "r1", at: Date.now() }]);
    expect(loadOutbox("u-ben", "g1")).toEqual([]);
    expect(loadOutbox("u-ann", "g1")).toHaveLength(1);
  });

  it("when the game has ended", async () => {
    saveOutbox("u-ann", "g1", [{ action: buy, requestId: "r1", at: Date.now() }]);
    srv.status = "finished";
    mount(); await tick();
    expect(kept()).toEqual([]);
    expect(srv.posts).toHaveLength(0);
  });

  it("when this account is no longer in the game", async () => {
    saveOutbox("u-ann", "g1", [{ action: buy, requestId: "r1", at: Date.now() }]);
    as("tok-ben");                        // the server says 403 for this game
    mount(); await tick();
    expect(kept()).toEqual([]);
  });

  it("after 24 hours, and it never grows past its cap", () => {
    const now = Date.now();
    saveOutbox("u-ann", "g1", [{ action: buy, requestId: "old", at: now - OUTBOX_MAX_AGE_MS - 1 }, { action: buy, requestId: "new", at: now }]);
    expect(loadOutbox("u-ann", "g1", now).map((o) => o.requestId)).toEqual(["new"]);
    saveOutbox("u-ann", "g1", Array.from({ length: OUTBOX_CAP + 10 }, (_, i) => ({ action: buy, requestId: `r${i}`, at: now })));
    const left = loadOutbox("u-ann", "g1", now);
    expect(left).toHaveLength(OUTBOX_CAP);
    expect(left[0]!.requestId).toBe("r0"); // the oldest stay: they must go first
  });
});
