// The web client (remote.ts useRemoteGame, the real hook) while a moderator hides a message and A's connection is slow,
// then dropped and restored. The transport is a mock fetch in front of a small in-memory game server that follows the
// real server's rules for this (apps/server/src/games.ts): moves bump the version, a hide bumps the version, the web
// client sends {action} only (no version, no requestId). No real network; the socket is off, so the 15 s poll is the
// live path (driven with fake intervals).
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement, act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { apply, newGame, type Action, type ChatMessage, type GameState } from "@game/engine";

// ---------- a minimal DOM, enough for React to run a component that renders nothing ----------
const noop = () => {};
const doc: any = { nodeType: 9, addEventListener: noop, removeEventListener: noop, activeElement: null, documentElement: {}, createElement: () => ({ style: {}, setAttribute: noop }) };
doc.defaultView = globalThis;
Object.assign(globalThis as any, {
  IS_REACT_ACT_ENVIRONMENT: true, window: globalThis, document: doc, HTMLIFrameElement: class {},
  localStorage: { getItem: () => null, setItem: noop, removeItem: noop }, // signed-out socket: live.ts stays off, polling is the live path
});
const container: any = { nodeType: 1, nodeName: "DIV", tagName: "DIV", namespaceURI: "http://www.w3.org/1999/xhtml", ownerDocument: doc, addEventListener: noop, removeEventListener: noop, childNodes: [], firstChild: null, removeChild: noop, appendChild: noop };

const { useRemoteGame } = await import("./remote");

const REMOVED = "[message removed by a moderator]";
// A gap measured here: a live check skipped while a move is in flight is dropped (remote.ts check(): `if (busy.current)
// return`), so when the move reached the server before the hide, the answer carries the old text and it stays until
// the next game event or, with the socket down, the next 15 s poll. Proposed fix in the PR (not made here: #180
// rewrites these lines).
const WEB_EXPECT_MISSED = { afterAnswer: ["zebra original"], afterNextCheck: [REMOVED] };

// ---------- the in-memory server and the mock transport ----------
interface Server { version: number; state: GameState; applied: number; log: string[] }
let server: Server;
let net: "ok" | "down" = "ok";
/**
 * A move on a slow line: it reaches the server when `deliver()` is called (the server applies it there), and its answer
 * reaches the client when `answer()` is called, or is lost with `drop()`.
 */
interface Gate { deliver(): Promise<void>; answer(): void; drop(): void; sent: Promise<void> }
let gate: Gate | null = null;
let clock = 0;
const mark = (what: string) => server.log.push(`${++clock} ${what}`);

const viewOf = () => ({
  id: "g-web", name: "Web war", status: "active", version: server.version, winner: null, deadline: null, mine: ["J", "G"], canUndo: false,
  hostId: "u-me", config: { turnHours: 24, toggles: {} }, seats: [], state: server.state,
});
function hide(id: number) {
  server.state = { ...server.state, chat: server.state.chat!.map((m) => (m.id === id ? { ...m, text: REMOVED, removed: true } as ChatMessage : m)) };
  server.version++;
  mark(`server: hide -> v${server.version}`);
}
function handle(method: string, path: string, body: any) {
  if (method === "GET" && path === "/games/g-web") return viewOf();
  if (method === "GET" && path === "/games/g-web/version") return { version: server.version, status: "active" };
  if (method === "POST" && path === "/games/g-web/action") {
    server.state = apply(server.state, body.action as Action);
    server.version++;
    server.applied++;
    mark(`server: applied ${body.action.type} -> v${server.version}`);
    return viewOf();
  }
  throw new Error(`unexpected ${method} ${path}`);
}
(globalThis as any).fetch = async (url: string, init: { method: string; body?: string }) => {
  const path = url.replace(/^\/api/, "");
  const body = init.body ? JSON.parse(init.body) : undefined;
  if (net === "down") { mark(`net: ${init.method} ${path} failed (offline)`); throw new TypeError("Failed to fetch"); }
  if (init.method === "POST" && gate) {
    const g = gate as any; gate = null;
    g.onSent();
    await g.toServer;
    const out = handle(init.method, path, body);
    g.onServed();
    const lose = await g.toClient;
    if (lose) { mark("net: answer lost"); throw new TypeError("Failed to fetch"); }
    return { status: 200, ok: true, json: async () => out };
  }
  return { status: 200, ok: true, json: async () => handle(init.method, path, body) };
};
function slow(): Gate {
  let toServer!: () => void, toClient!: (lose: boolean) => void, sent!: () => void, served!: () => void;
  const g: any = {
    toServer: new Promise<void>((r) => (toServer = r)), toClient: new Promise<boolean>((r) => (toClient = r)),
    sent: new Promise<void>((r) => (sent = r)),
  };
  const servedP = new Promise<void>((r) => (served = r));
  g.onSent = sent; g.onServed = served;
  g.deliver = async () => { toServer(); await servedP; };
  g.answer = () => toClient(false);
  g.drop = () => toClient(true);
  gate = g;
  return g;
}

// ---------- driving the hook ----------
let latest: ReturnType<typeof useRemoteGame>;
let root: Root;
function Probe() { latest = useRemoteGame("g-web", noop); return null; }
const flush = () => act(async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0)); });
const seen = () => ({ chat: (latest.api.session?.game.chat ?? []).map((m) => m.text), reserve: latest.api.session?.game.reserve.J.length ?? -1, toast: latest.api.toast });
const poll = async () => { await act(async () => { vi.advanceTimersByTime(15_000); }); await flush(); };

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
  const start = newGame(7, { research: false });
  server = { version: 5, applied: 0, log: [], state: { ...start, chat: [{ id: 1, round: 1, from: "B", channel: "all", text: "zebra original", at: 1 }] } };
  net = "ok"; gate = null; clock = 0;
  root = createRoot(container);
  await act(async () => { root.render(createElement(Probe)); });
  await flush();
  expect(seen().chat).toEqual(["zebra original"]);
});
afterEach(async () => { await act(async () => root.unmount()); vi.useRealTimers(); });

const buy = async () => { await act(async () => { latest.api.act({ type: "buy", unit: "infantry", n: 1 }); }); };

describe("web: a hide while A's move is on a slow or broken connection", () => {
  it("slow, hide reaches the server first: the placeholder arrives with the move's answer", async () => {
    const g = slow();
    await buy();
    await g.sent;
    hide(1); // the operator, while A's move is still on the wire
    await poll(); // the live check is skipped while a move is in flight
    expect(seen()).toMatchObject({ chat: ["zebra original"], reserve: 1, toast: null }); // stalled: A's own move, the old text, no message
    await g.deliver();
    g.answer();
    await flush();
    expect(seen()).toMatchObject({ chat: [REMOVED], reserve: 1 }); // the answer is applied on top of the hide
    expect(server.applied).toBe(1);
    expect(server.log).toEqual(["1 server: hide -> v6", "2 server: applied buy -> v7"]);
  });

  it("slow, move reaches the server first: the placeholder shows at the next live check after the answer", async () => {
    const g = slow();
    await buy();
    await g.sent;
    await g.deliver(); // the server applies the move (v6) ...
    hide(1); // ... then the operator hides (v7), while the answer to the move is still on its way
    await poll(); // skipped: the move is in flight
    g.answer(); // the answer carries v6, without the hide
    await flush();
    const afterAnswer = seen().chat;
    await poll(); // the next live check (a socket event, or the 15 s poll when the socket is down)
    const afterNextCheck = seen().chat;
    expect({ afterAnswer, afterNextCheck }).toEqual(WEB_EXPECT_MISSED);
    expect(seen().reserve).toBe(1);
    expect(server.applied).toBe(1);
    expect(server.log).toEqual(["1 server: applied buy -> v6", "2 server: hide -> v7"]);
  });

  it("answer lost, then offline: A sees an error and the old text until the connection is back", async () => {
    const g = slow();
    await buy();
    await g.sent;
    hide(1);
    await g.deliver(); // the server applies the move on top of the hide
    net = "down"; // the reload after the failure fails too
    g.drop(); // A never hears back
    await flush();
    const stalled = seen();
    expect(stalled.chat).toEqual(["zebra original"]);
    expect(stalled.toast).toBe("Failed to fetch"); // what A is told
    expect(stalled.reserve).toBe(1); // their move is still shown (optimistically)
    await poll(); // still offline: nothing changes
    expect(seen().chat).toEqual(["zebra original"]);
    net = "ok";
    await poll(); // back online: the next poll sees a newer version and reloads
    expect(seen()).toMatchObject({ chat: [REMOVED], reserve: 1 });
    expect(server.applied).toBe(1); // the web client never resends a move, so at most once
  });

  it("offline before the move reached the server: the move is not applied, and is gone after the refresh", async () => {
    net = "down";
    await buy();
    await flush();
    expect(seen()).toMatchObject({ chat: ["zebra original"], reserve: 1, toast: "Failed to fetch" });
    hide(1);
    net = "ok";
    await poll();
    expect(seen()).toMatchObject({ chat: [REMOVED], reserve: 0 }); // the player has to make the move again
    expect(server.applied).toBe(0);
  });
});
