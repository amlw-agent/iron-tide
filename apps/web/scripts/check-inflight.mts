// [0.3.0 candidate 2] Browser probe (headless Chromium, loopback only, a mocked server, synthetic players): a block made
// on another device, and a moderator hiding a message, arriving while one of Ann's orders (a chat message) is on the
// wire, and while it is stalled offline. The hidden and blocked lines must leave the screen once the outbox drains, or
// after Retry, without reopening the game; unblock restores them; every order is applied at most once (request ids).
// Writes the ordered event log and the time from each event to the screen clearing.
//
//   pnpm --filter @game/web build
//   apps/server/node_modules/.bin/tsx apps/web/scripts/check-inflight.mts [outFile.json]
import { chromium, type Page, type Route, type WebSocketRoute } from "playwright";
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { homedir } from "node:os";
import { apply, newGame, type Action, type ChatMessage, type GameState } from "@game/engine";

let failures = 0;
const ok = (cond: unknown, what: string) => { if (!cond) { failures++; console.error("  FAIL", what); } else console.log("  ok  ", what); };
const dist = join(process.cwd(), "apps/web/dist");
const MIME: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".webp": "image/webp", ".svg": "image/svg+xml", ".woff2": "font/woff2", ".bin": "application/octet-stream" };
const server = createServer((req, res) => {
  const p = normalize(decodeURIComponent(new URL(req.url!, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
  let f = join(dist, p);
  if (!existsSync(f) || statSync(f).isDirectory()) f = join(dist, "index.html");
  res.writeHead(200, { "content-type": MIME[extname(f)] ?? "application/octet-stream" }); res.end(readFileSync(f));
}).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
const base = `http://127.0.0.1:${(server.address() as any).port}`;
const GAME = "00000000-0000-4000-8000-00000000f11e";
const ME = { id: "u-ann", name: "Ann Test", handle: "ann_test", avatar: "anchor", email: null, notify: false };
const SEATS = [
  { power: "J", kind: "human", userName: "Ann Test", handle: "ann_test", userId: "u-ann", cpuFill: false },
  { power: "B", kind: "human", userName: "Ben Test", handle: "ben_test", userId: "p_0123456789abcdef01234567", cpuFill: false },
  { power: "G", kind: "bot", userName: null, handle: null, userId: null, cpuFill: false },
  { power: "A", kind: "bot", userName: null, handle: null, userId: null, cpuFill: false },
  { power: "R", kind: "bot", userName: null, handle: null, userId: null, cpuFill: false },
];
const REMOVED = "[message removed by a moderator]";
const log: Record<string, string[]> = {};

interface Srv { state: GameState; version: number; blocked: boolean; seen: Set<string>; applied: number; hold: ((r: Route) => Promise<void>) | null; down: boolean; ws: WebSocketRoute | null }
async function setup(page: Page, name: string) {
  const L: string[] = (log[name] = []);
  const t0 = Date.now();
  const mark = (s: string) => L.push(`+${String(Date.now() - t0).padStart(5)}ms ${s}`);
  const chat: ChatMessage[] = [
    { id: 1, round: 1, from: "B", channel: "all", text: "Synthetic line from Ben", at: 1 },
    { id: 2, round: 1, from: "R", channel: "all", text: "Synthetic CPU line", at: 2 },
  ];
  const srv: Srv = { state: { ...newGame(11), chat }, version: 3, blocked: false, seen: new Set(), applied: 0, hold: null, down: false, ws: null };
  const view = () => ({ id: GAME, name: "Synthetic war", status: "active", version: srv.version, winner: null, hostId: "u-ann", deadline: null, mine: ["J"], canUndo: false,
    config: { turnHours: 24, toggles: {}, groups: [["J"], ["B"], ["G"], ["A"], ["R"]] }, seats: SEATS,
    state: { ...srv.state, chat: (srv.state.chat ?? []).filter((m) => !(srv.blocked && m.from === "B")) } });
  await page.addInitScript(() => {
    localStorage.setItem("ironTide.token", "synthetic-access"); localStorage.setItem("ironTide.refresh", "synthetic-refresh");
    localStorage.setItem("ironTide.watch3d", "0"); localStorage.setItem("ironTide.communitySeen.u-ann", "2026-12-19");
  });
  await page.route("**/api/**", async (route) => {
    const req = route.request(), path = new URL(req.url()).pathname.replace(/^\/api/, ""), method = req.method();
    const body = req.postData() ? JSON.parse(req.postData()!) : undefined;
    const json = (s: number, b: unknown) => route.fulfill({ status: s, contentType: "application/json", body: JSON.stringify(b) });
    if (path === "/me") return json(200, { user: ME });
    if (path === `/games/${GAME}` && method === "GET") { mark("server: GET game"); return json(200, view()); }
    if (path === `/games/${GAME}/version`) return json(200, { version: srv.version });
    if (path === `/games/${GAME}/action` && method === "POST") {
      if (srv.down) { mark("net: POST action failed (offline)"); return route.abort("internetdisconnected"); }
      if (srv.seen.has(body.requestId)) mark(`server: request ${String(body.requestId).slice(0, 6)} seen before, not applied again`);
      else { srv.seen.add(body.requestId); srv.state = apply(srv.state, body.action as Action); srv.version++; srv.applied++; mark(`server: applied ${body.action.type} -> v${srv.version}`); }
      const answer = view(); // built now: anything that happens while it is on the wire is not in it
      if (srv.hold) { const h = srv.hold; srv.hold = null; return h({ fulfill: (o: any) => route.fulfill(o), answer } as any); }
      return json(200, answer);
    }
    if (path === "/games") return json(200, { games: [] });
    if (path === "/friends") return json(200, { friends: [], incoming: [], outgoing: [] });
    if (path === "/invites") return json(200, { invites: [] });
    if (path === "/blocks") return json(200, { blocks: [] });
    return json(200, {});
  });
  await page.routeWebSocket(/\/ws$/, (ws) => {
    srv.ws = ws;
    ws.onMessage((raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.type === "auth") ws.send(JSON.stringify({ type: "ready", user: ME.id }));
      if (msg.type === "subscribe") ws.send(JSON.stringify({ type: "subscribed", game: msg.game }));
    });
  });
  const block = (on: boolean) => { srv.blocked = on; mark(`server: Ann ${on ? "blocks" : "unblocks"} Ben on another device`); srv.ws?.send(JSON.stringify({ type: "user", what: "blocks" })); srv.ws?.send(JSON.stringify({ type: "game", id: GAME })); };
  const hide = () => { srv.state = { ...srv.state, chat: srv.state.chat!.map((m) => (m.id === 2 ? { ...m, text: REMOVED, removed: true } as ChatMessage : m)) }; srv.version++; mark(`server: moderator hides message 2 -> v${srv.version}`); srv.ws?.send(JSON.stringify({ type: "game", id: GAME, version: srv.version })); };
  return { srv, mark, block, hide };
}
const lines = (page: Page) => page.locator(".chatlist").innerText();
async function openChat(page: Page) {
  await page.goto(`${base}/?game=${GAME}`, { waitUntil: "networkidle" });
  const direct = page.locator('button[title="Chat"]').first();
  if (!(await direct.isVisible().catch(() => false))) await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("button", { name: /^Chat/ }).first().click();
  await page.locator(".chatlist").waitFor();
}
async function say(page: Page, text: string) {
  await page.getByPlaceholder(/Message the world/).fill(text);
  await page.getByRole("button", { name: "Send", exact: true }).click();
}
/** Waits until `cond` holds on the page, returns the ms it took (or -1). */
async function until(page: Page, cond: () => Promise<boolean>, ms = 5000) {
  const t = Date.now();
  while (Date.now() - t < ms) { if (await cond()) return Date.now() - t; await page.waitForTimeout(25); }
  return -1;
}

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? join(homedir(), "Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell"), args: ["--no-sandbox"] });
try {
  // 1. in flight: the block lands after the server built the answer to Ann's message
  {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const { srv, mark, block, hide } = await setup(page, "in flight: a block and a hide while Ann's message is on the wire");
    await openChat(page);
    let release!: () => void; const held = new Promise<void>((r) => (release = r));
    srv.hold = async (r: any) => { mark("net: answer held on the wire"); await held; mark("net: answer delivered"); await r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(r.answer) }); };
    await say(page, "Ann's synthetic order"); mark("Ann: sends a message (order in flight)");
    await page.waitForTimeout(150);
    block(true); hide();
    await page.waitForTimeout(300);
    const during = await lines(page);
    ok(during.includes("Synthetic line from Ben") && during.includes("Synthetic CPU line"), "in flight: nothing reloads under the move (old lines still shown)");
    const t = Date.now(); release();
    const ms = await until(page, async () => { const l = await lines(page); return !l.includes("Synthetic line from Ben") && l.includes(REMOVED); });
    mark(`Ann sees: Ben's line gone and the placeholder (${ms} ms after the answer)`);
    ok(ms >= 0, `in flight: cleared after the outbox drained, without reopening (${ms} ms, ${Date.now() - t} ms incl. checks)`);
    ok((await lines(page)).includes("Ann's synthetic order"), "in flight: Ann's own message stays");
    block(false);
    const back = await until(page, async () => (await lines(page)).includes("Synthetic line from Ben"));
    mark(`Ann sees: Ben's line back (${back} ms after the unblock)`);
    ok(back >= 0, `unblock restores Ben's line (${back} ms)`);
    ok(srv.applied === 1, `in flight: the order was applied once (${srv.applied})`);
    await page.close();
  }
  // 2. stalled offline: the order can't reach the server; the block and the hide arrive; Retry
  {
    const page = await browser.newPage({ viewport: { width: 400, height: 800 }, hasTouch: true });
    const { srv, mark, block, hide } = await setup(page, "offline: a block and a hide while Ann's message is stalled, then Retry");
    await openChat(page);
    srv.down = true;
    await say(page, "Ann's stalled order"); mark("Ann: sends a message (no connection)");
    await page.locator(".offlinebar").waitFor();
    mark("Ann sees: the offline bar with Retry");
    block(true); hide();
    srv.down = false; mark("net: back");
    await page.waitForTimeout(400);
    ok((await lines(page)).includes("Synthetic line from Ben"), "stalled: nothing reloads behind the player's back before Retry");
    const t = Date.now();
    await page.locator(".offlinebar").getByRole("button", { name: "Retry" }).click(); mark("Ann: taps Retry");
    const ms = await until(page, async () => { const l = await lines(page); return !l.includes("Synthetic line from Ben") && l.includes(REMOVED); });
    mark(`Ann sees: Ben's line gone and the placeholder (${ms} ms after Retry)`);
    ok(ms >= 0, `stalled: cleared after Retry, without reopening (${ms} ms; ${Date.now() - t} ms incl. checks)`);
    ok(srv.applied === 1, `stalled: the order was applied once (${srv.applied})`);
    block(false);
    ok((await until(page, async () => (await lines(page)).includes("Synthetic line from Ben"))) >= 0, "stalled: unblock restores Ben's line");
    await page.close();
  }
} finally { await browser.close(); server.close(); }
if (process.argv[2]) writeFileSync(process.argv[2], JSON.stringify(log, null, 1));
for (const [k, v] of Object.entries(log)) { console.log(`\n${k}`); for (const l of v) console.log("   " + l); }
console.log(failures ? `\n${failures} check(s) failed` : "\nall checks passed");
process.exit(failures ? 1 : 0);
