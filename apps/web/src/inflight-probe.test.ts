// [0.3.0 candidate 2] The in-flight / stalled probe on the web: a moderator hiding a message (#186) and a block notice
// (#194) arriving while one of A's orders is in flight, stalled, or offline, with #193 (catch up when idle), #196
// (request ids, expect), #197 (the kept outbox) and the candidate's fix that remembers version-less notes and block
// notices heard in flight. The real hook (remote.ts useRemoteGame) talks to a mock fetch in front of a small in-memory
// server that follows the real server's rules here (apps/server/src/games.ts, safety.ts, realtime.ts): a move or a hide
// bumps the version, a request id is applied once, a block hides that player's chat from the blocker's view and is
// announced as the user event "blocks" plus a version-less game note. No real network.
//
// Each test records its events in order; with PROBE_OUT set, the records are written there as JSON for the report.
import fs from "node:fs";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { apply, newGame, type Action, type ChatMessage, type GameState } from "@game/engine";

const noop = () => {};
const doc: any = { nodeType: 9, addEventListener: noop, removeEventListener: noop, activeElement: null, documentElement: {}, createElement: () => ({ style: {}, setAttribute: noop }) };
doc.defaultView = globalThis;
const mem = new Map<string, string>();
Object.assign(globalThis as any, {
  IS_REACT_ACT_ENVIRONMENT: true, window: globalThis, document: doc, HTMLIFrameElement: class {},
  localStorage: { getItem: () => null, setItem: noop, removeItem: noop },
  sessionStorage: { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => mem.set(k, v), removeItem: (k: string) => mem.delete(k), key: (i: number) => [...mem.keys()][i] ?? null, get length() { return mem.size; } },
});
const container: any = { nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: doc, addEventListener: noop, removeEventListener: noop, childNodes: [], firstChild: null, removeChild: noop, appendChild: noop };

// the socket: notes are delivered by the tests (live.game / live.user); "up" makes the 15 s poll stand down
const live = vi.hoisted(() => ({ game: null as null | ((v?: number) => void), user: null as null | ((what: string) => void), up: true }));
vi.mock("./live", () => ({
  connected: () => live.up, watchStatus: () => () => {},
  watchGame: (_id: string, f: (v?: number) => void) => { live.game = f; return () => { live.game = null; }; },
  watchUser: (f: (what: string) => void) => { live.user = f; return () => { live.user = null; }; },
}));
const { useRemoteGame } = await import("./remote");

const REMOVED = "[message removed by a moderator]";
interface Server { version: number; state: GameState; seen: Set<string>; applied: number; blocked: boolean }
let server: Server;
let net: "ok" | "down" = "ok";
let log: string[] = [];
let t0 = 0;
const mark = (what: string) => log.push(`${String(log.length + 1).padStart(2)} +${Math.round(performance.now() - t0)}ms ${what}`);
const records: Record<string, string[]> = {};

// B (Ben) is the player A may block; his messages leave A's view while the block stands (safety.ts muteChat).
const chatFor = () => (server.state.chat ?? []).filter((m) => !(server.blocked && m.from === "B"));
const viewOf = () => ({
  id: "g-web", name: "Web war", status: "active", version: server.version, winner: null, deadline: null, mine: ["J", "G"], canUndo: false,
  hostId: "h", config: { turnHours: 24, toggles: {} }, seats: [], state: { ...server.state, chat: chatFor() },
});
function hide(id: number) {
  server.state = { ...server.state, chat: server.state.chat!.map((m) => (m.id === id ? { ...m, text: REMOVED, removed: true } as ChatMessage : m)) };
  server.version++;
  mark(`server: operator hides message ${id} -> v${server.version}`);
  live.game?.(server.version); // the game note
}
function block(on: boolean) {
  server.blocked = on; // a block changes A's view but not the game's version
  mark(`server: A ${on ? "blocks" : "unblocks"} B (another device)`);
  live.user?.("blocks"); live.game?.(); // user event, then the version-less game note (realtime.ts refreshUserGames)
}
function handle(method: string, path: string, body: any) {
  if (method === "GET" && path === "/games/g-web") return viewOf();
  if (method === "GET" && path === "/games/g-web/version") return { version: server.version, status: "active" };
  if (method === "POST" && path === "/games/g-web/action") {
    if (body.requestId && server.seen.has(body.requestId)) { mark(`server: request ${body.requestId.slice(0, 4)} seen before, not applied again`); return viewOf(); }
    if (body.requestId) server.seen.add(body.requestId);
    server.state = apply(server.state, body.action as Action);
    server.version++; server.applied++;
    mark(`server: applied ${body.action.type} -> v${server.version}`);
    return viewOf();
  }
  throw new Error(`unexpected ${method} ${path}`);
}
interface Gate { deliver(): Promise<void>; answer(): void; drop(): void; sent: Promise<void> }
let gate: any = null;
(globalThis as any).fetch = async (url: string, init: { method: string; body?: string }) => {
  const path = url.replace(/^\/api/, "");
  const body = init.body ? JSON.parse(init.body) : undefined;
  if (net === "down") { mark(`net: ${init.method} ${path} failed (offline)`); throw new TypeError("Failed to fetch"); }
  if (init.method === "POST" && gate) {
    const g = gate; gate = null;
    g.onSent(); await g.toServer;
    const out = handle(init.method, path, body);
    g.onServed();
    if (await g.toClient) { mark("net: answer lost"); throw new TypeError("Failed to fetch"); }
    return { status: 200, ok: true, headers: { get: () => null }, json: async () => out };
  }
  return { status: 200, ok: true, headers: { get: () => null }, json: async () => handle(init.method, path, body) };
};
function slow(): Gate {
  let toServer!: () => void, toClient!: (lose: boolean) => void, sent!: () => void, served!: () => void;
  const g: any = { toServer: new Promise<void>((r) => (toServer = r)), toClient: new Promise<boolean>((r) => (toClient = r)), sent: new Promise<void>((r) => (sent = r)) };
  const servedP = new Promise<void>((r) => (served = r));
  g.onSent = sent; g.onServed = served;
  g.deliver = async () => { toServer(); await servedP; };
  g.answer = () => toClient(false); g.drop = () => toClient(true);
  gate = g;
  return g;
}

let latest: ReturnType<typeof useRemoteGame>;
let root: Root;
function Probe() { latest = useRemoteGame("g-web", noop); return null; }
const flush = () => act(async () => { for (let i = 0; i < 6; i++) await new Promise((r) => setTimeout(r, 0)); });
const seen = () => ({ chat: (latest.api.session?.game.chat ?? []).map((m) => m.text), reserve: latest.api.session?.game.reserve.J.length ?? -1, offline: !!latest.remote.offline });
const buy = async () => { await act(async () => { latest.api.act({ type: "buy", unit: "infantry", n: 1 }); }); mark("A: buys an infantry (order sent)"); };
const retry = async () => { mark("A: taps Retry"); await act(async () => { latest.remote.offline!.retry(); }); await flush(); };
const note = (what: string) => mark(`A sees: ${JSON.stringify(seen())} (${what})`);

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const start = newGame(7, { research: false });
  server = { version: 5, applied: 0, seen: new Set(), blocked: false, state: { ...start, chat: [
    { id: 1, round: 1, from: "B", channel: "all", text: "zebra original", at: 1 },
    { id: 2, round: 1, from: "R", channel: "all", text: "from the Soviets", at: 2 },
  ] } };
  net = "ok"; gate = null; log = []; live.up = true; mem.clear(); t0 = performance.now();
  root = createRoot(container);
  await act(async () => { root.render(createElement(Probe)); });
  await flush();
  expect(seen().chat).toEqual(["zebra original", "from the Soviets"]);
});
afterEach(async (ctx) => { records[ctx.task.name] = log; await act(async () => root.unmount()); vi.useRealTimers(); });
afterAll(() => { if (process.env.PROBE_OUT) fs.writeFileSync(process.env.PROBE_OUT, JSON.stringify(records, null, 1)); });

describe("[0.3.0 candidate 2] web: a hide or a block heard while an order is in flight", () => {
  it("hide reaches the server after the move: cleared when the outbox drains, without reopening", async () => {
    const g = slow();
    await buy(); await g.sent;
    await g.deliver();        // the move is applied (v6) ...
    hide(1);                  // ... then the hide (v7), while the answer to the move is still on its way
    note("answer still on the way");
    expect(seen().chat[0]).toBe("zebra original");
    g.answer(); await flush(); // the answer carries v6; the hide heard in flight is loaded once idle
    note("outbox drained");
    expect(seen()).toMatchObject({ chat: [REMOVED, "from the Soviets"], reserve: 1, offline: false });
    expect(server.applied).toBe(1);
  });

  it("a block notice (user event + version-less note) heard in flight: B's chat goes when the outbox drains; unblock restores it", async () => {
    const g = slow();
    await buy(); await g.sent;
    await g.deliver();        // the server applies the move and builds its answer (B still visible) ...
    block(true);              // ... then the block lands, while that answer is still on its way
    note("move in flight");
    expect(seen().chat).toContain("zebra original");
    g.answer(); await flush();
    note("outbox drained");
    expect(seen().chat).toEqual(["from the Soviets"]);
    block(false); await flush(); // nothing in flight: reloaded at once
    note("after unblock");
    expect(seen().chat).toEqual(["zebra original", "from the Soviets"]);
    expect(server.applied).toBe(1);
  });

  it("a poll with the socket down, skipped while the move is in flight, is caught up once idle", async () => {
    live.up = false;
    const g = slow();
    await buy(); await g.sent;
    await g.deliver();
    server.state = { ...server.state, chat: server.state.chat!.map((m) => (m.id === 1 ? { ...m, text: REMOVED, removed: true } as ChatMessage : m)) };
    server.version++; mark(`server: operator hides message 1 -> v${server.version} (no socket: no note)`);
    await act(async () => { vi.advanceTimersByTime(15_000); }); mark("A: 15 s poll (skipped: move in flight)");
    g.answer(); await flush();
    note("outbox drained");
    expect(seen().chat[0]).toBe(REMOVED);
  });
});

describe("[0.3.0 candidate 2] web: a hide or a block while A is stalled or offline", () => {
  it("answer lost after the server applied the move, then a hide: Retry sends the same id once and clears the text", async () => {
    const g = slow();
    await buy(); await g.sent;
    await g.deliver();        // applied on the server
    hide(1);
    g.drop(); await flush();  // A never hears back: stalled, offline bar with Retry
    note("stalled");
    expect(seen()).toMatchObject({ chat: ["zebra original", "from the Soviets"], reserve: 1, offline: true });
    await retry();            // same request id: the server answers with the current view, applying nothing again
    note("after Retry");
    expect(seen()).toMatchObject({ chat: [REMOVED, "from the Soviets"], reserve: 1, offline: false });
    expect(server.applied).toBe(1);
  });

  it("offline before the move reached the server, then a hide and a block: Retry applies the move once and clears both", async () => {
    net = "down";
    await buy(); await flush();
    note("offline");
    expect(seen()).toMatchObject({ reserve: 1, offline: true });
    hide(2); block(true);     // both heard while the move is stalled
    net = "ok";
    await flush();
    note("back online, not yet retried");
    expect(seen().chat).toEqual(["zebra original", "from the Soviets"]); // nothing reloads behind the player's back
    await retry();
    note("after Retry");
    expect(seen()).toMatchObject({ chat: [REMOVED], reserve: 1, offline: false });
    expect(server.applied).toBe(1);
    block(false); await flush();
    note("after unblock");
    expect(seen().chat).toEqual(["zebra original", REMOVED]);
  });

  it("the tab is reloaded while offline (#197): the kept order is sent once and the reopened view has the hide", async () => {
    // a seat with A's account id, so the hook keeps its outbox in this tab
    const withSeat = () => ({ ...viewOf(), seats: [{ power: "J", kind: "human", userName: "A", userId: "u-a" }] });
    const plain = handle;
    (globalThis as any).__h = plain;
    const f = (globalThis as any).fetch;
    (globalThis as any).fetch = async (url: string, init: any) => { const r = await f(url, init); const j = await r.json(); return { ...r, json: async () => (j && j.id === "g-web" ? { ...j, seats: withSeat().seats } : j) }; };
    await act(async () => { root.unmount(); }); root = createRoot(container);
    await act(async () => { root.render(createElement(Probe)); }); await flush();
    net = "down";
    await buy(); await flush();
    note("offline, order kept in sessionStorage");
    hide(1);
    await act(async () => { root.unmount(); }); mark("A: reloads the tab");
    net = "ok";
    root = createRoot(container);
    await act(async () => { root.render(createElement(Probe)); }); await flush();
    note("reopened");
    expect(seen()).toMatchObject({ chat: [REMOVED, "from the Soviets"], reserve: 1 });
    expect(server.applied).toBe(1);
    (globalThis as any).fetch = f;
  });
});
