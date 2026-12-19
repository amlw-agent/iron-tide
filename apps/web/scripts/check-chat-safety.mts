// Browser check of Report and Block in the web chat, with synthetic accounts and a mocked server (no real API, no real
// players). Runs the built app (apps/web/dist) at 400x800 (touch) and 1440x900 (mouse and keyboard) and checks:
// actions only on other players' messages, 44px targets, no hover-only controls, keyboard (focusable row, Enter/Space,
// Escape), dialogs (role, labelledby, focus in and back), the live region, and every answer the server can give:
// success, 409, 429, 5xx with Retry, 401, plus a block made on another device arriving as the "blocks" user event.
//
//   pnpm --filter @game/web build
//   apps/server/node_modules/.bin/tsx apps/web/scripts/check-chat-safety.mts [outDir]
//
// CHROMIUM_PATH picks the browser (default: the installed Playwright headless shell). Nothing is downloaded.
import { chromium, type Page, type WebSocketRoute } from "playwright";
import { createServer } from "node:http";
import { existsSync, mkdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import { homedir } from "node:os";
import { newGame, type ChatMessage } from "../../../packages/engine/src/index";

const out = process.argv[2] ?? "screenshots/chat-safety";
mkdirSync(out, { recursive: true });
const dist = new URL("../dist/", import.meta.url).pathname;
if (!existsSync(join(dist, "index.html"))) { console.error("Build the web app first: pnpm --filter @game/web build"); process.exit(2); }
const MIME: Record<string, string> = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2", ".woff": "font/woff", ".svg": "image/svg+xml", ".glb": "model/gltf-binary", ".bin": "application/octet-stream" };
const server = createServer((req, res) => {
  const p = normalize(decodeURIComponent(new URL(req.url!, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
  let f = join(dist, p);
  if (!existsSync(f) || statSync(f).isDirectory()) f = join(dist, "index.html");
  res.writeHead(200, { "content-type": MIME[extname(f)] ?? "application/octet-stream" }); res.end(readFileSync(f));
}).listen(0);
const base = `http://localhost:${(server.address() as { port: number }).port}`;

// ---------- synthetic fixtures ----------
const GAME = "00000000-0000-4000-8000-000000000001";
const ME = { id: "u-ann", name: "Ann Test", handle: "ann_test", avatar: "anchor", email: null, notify: false };
const SEATS = [
  { power: "J", kind: "human", userName: "Ann Test", handle: "ann_test", userId: "u-ann", cpuFill: false },
  { power: "B", kind: "human", userName: "Ben Test", handle: "ben_test", userId: "u-ben", cpuFill: false },
  { power: "A", kind: "human", userName: "No Handle", handle: null, userId: "u-noh", cpuFill: false },
  { power: "G", kind: "bot", userName: null, handle: null, userId: null, cpuFill: false },
  { power: "R", kind: "bot", userName: null, handle: null, userId: null, cpuFill: false },
];
const CHAT: ChatMessage[] = [
  { id: 1, round: 1, from: "J", channel: "all", text: "Synthetic hello from Ann", at: 1 },
  { id: 2, round: 1, from: "B", channel: "all", text: "Synthetic message from Ben", at: 2 },
  { id: 3, round: 1, from: "R", channel: "all", text: "Synthetic CPU line", at: 3 },
  { id: 4, round: 1, from: "A", channel: "all", text: "Synthetic note from a player with no handle", at: 4 },
  { id: 5, round: 1, from: "B", channel: "all", text: "Second synthetic line from Ben", at: 5 },
  { id: 6, round: 1, from: "J", channel: "all", text: "Synthetic reply", at: 6 },
];
const STATE = newGame(11);

interface Mock { blocked: Set<string>; report: number[]; block: number[]; reqs: { method: string; path: string; body: any }[]; gameFetches: number; ws: WebSocketRoute | null }
async function setup(page: Page): Promise<Mock> {
  const m: Mock = { blocked: new Set(), report: [], block: [], reqs: [], gameFetches: 0, ws: null };
  const view = () => ({
    id: GAME, name: "Synthetic war", status: "active", version: 3, winner: null, hostId: "u-ann", deadline: null, mine: ["J"], canUndo: false,
    config: { turnHours: 24, toggles: {}, groups: [["J"], ["B"], ["A"], ["G"], ["R"]] }, seats: SEATS,
    state: { ...STATE, chat: CHAT.filter((c) => !SEATS.some((s) => s.power === c.from && s.userId && m.blocked.has(s.userId))) },
  });
  await page.addInitScript(() => {
    try { localStorage.setItem("ironTide.token", "synthetic-access"); localStorage.setItem("ironTide.refresh", "synthetic-refresh"); localStorage.setItem("ironTide.watch3d", "0"); } catch { /* */ }
    // #184's one-time Community rules notice is a modal (the page behind is inert): this account has already seen it
    try { localStorage.setItem("ironTide.communitySeen.u-ann", "2026-12-19"); } catch { /* */ }
  });
  await page.route("**/api/**", async (route) => {
    const req = route.request(), url = new URL(req.url()), path = url.pathname.replace(/^\/api/, ""), method = req.method();
    const body = req.postData() ? JSON.parse(req.postData()!) : undefined;
    m.reqs.push({ method, path, body });
    const json = (status: number, b: unknown) => route.fulfill({ status, contentType: "application/json", body: JSON.stringify(b) });
    if (path === "/me") return json(200, { user: ME });
    if (path === `/games/${GAME}` && method === "GET") { m.gameFetches++; return json(200, view()); }
    if (path === `/games/${GAME}/version`) return json(200, { version: 3 });
    if (path === `/games/${GAME}/report`) {
      const s = m.report.shift() ?? 200;
      return json(s, s === 200 ? { ok: true, id: 1 } : { error: { 409: "You've already reported this message", 429: "Rate limit exceeded", 401: "Sign in first" }[s as 409] ?? "Server error" });
    }
    if (path === "/blocks" && method === "POST") {
      const s = m.block.shift() ?? 200;
      if (s === 200) { const seat = SEATS.find((x) => x.power === body.power); if (seat?.userId) m.blocked.add(seat.userId); }
      return json(s, s === 200 ? { ok: true } : { error: s === 401 ? "Sign in first" : "Server error" });
    }
    if (path === "/auth/refresh") return json(401, { error: "Sign in again" });
    if (path === "/blocks" && method === "GET") return json(200, { blocks: [...m.blocked].map((id) => ({ id, handle: SEATS.find((s) => s.userId === id)!.handle, name: SEATS.find((s) => s.userId === id)!.userName })) });
    if (path.startsWith("/blocks/") && method === "DELETE") { m.blocked.delete(path.slice(8)); return json(200, { ok: true }); }
    if (path === "/games") return json(200, { games: [] });
    if (path === "/friends") return json(200, { friends: [], incoming: [], outgoing: [] });
    if (path === "/invites") return json(200, { invites: [] });
    if (path === "/me/sessions") return json(200, { sessions: [] });
    return json(200, {});
  });
  await page.routeWebSocket(/\/ws$/, (ws) => {
    m.ws = ws;
    ws.onMessage((raw) => {
      const msg = JSON.parse(String(raw));
      if (msg.type === "auth") ws.send(JSON.stringify({ type: "ready", user: ME.id }));
      if (msg.type === "subscribe") ws.send(JSON.stringify({ type: "subscribed", game: msg.game }));
    });
  });
  return m;
}

// ---------- checks ----------
let failures = 0;
const ok = (cond: unknown, what: string) => { if (!cond) { failures++; console.error("  FAIL", what); } else console.log("  ok  ", what); };
const focused = (page: Page) => page.evaluate(() => {
  const a = document.activeElement as HTMLElement | null;
  return { mid: a?.closest("[data-mid]")?.getAttribute("data-mid") ?? null, isRow: !!a?.hasAttribute("data-mid"), text: a?.textContent?.trim().slice(0, 60) ?? "", tag: a?.tagName ?? "", inDialog: !!a?.closest('[role="dialog"],[role="alertdialog"]') };
});
const announced = (page: Page) => page.locator('[data-testid="announcer"]').innerText().then((t) => t.replace(/​/g, ""));
const settle = (page: Page) => page.waitForTimeout(250);

async function openChat(page: Page) {
  await page.goto(`${base}/?game=${GAME}`, { waitUntil: "networkidle" });
  const direct = page.locator('button[title="Chat"]').first();
  if (!(await direct.isVisible().catch(() => false))) await page.getByRole("button", { name: "More" }).click();
  await page.getByRole("button", { name: /^Chat/ }).first().click();
  await page.locator(".chatlist").waitFor();
}
async function pickReasonAndSend(page: Page, touch: boolean, reason = "Spam or cheating") {
  const dlg = page.getByRole("dialog", { name: "Report this message?" });
  await (touch ? dlg.getByText(reason).tap() : dlg.getByText(reason).click());
  const send = dlg.getByRole("button", { name: "Send report" });
  await (touch ? send.tap() : send.click());
}

async function run(device: { name: string; viewport: { width: number; height: number }; touch: boolean }) {
  console.log(`\n${device.name} ${device.viewport.width}x${device.viewport.height}${device.touch ? " touch" : ""}`);
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH ?? join(homedir(), "Library/Caches/ms-playwright/chromium_headless_shell-1243/chrome-headless-shell-mac-arm64/chrome-headless-shell"), args: ["--no-sandbox"] });
  const ctx = await browser.newContext({ viewport: device.viewport, hasTouch: device.touch, isMobile: device.touch, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  const m = await setup(page);
  const tap = (l: ReturnType<Page["locator"]>) => (device.touch ? l.tap() : l.click());
  const shot = (n: string) => page.screenshot({ path: join(out, `${device.name}-${n}.png`) });
  await openChat(page);

  // who has actions
  for (const id of [2, 4, 5]) ok(await page.locator(`[data-mid="${id}"] .mact`).count() === 1, `message ${id} (another player) has an actions button`);
  for (const id of [1, 3, 6]) ok(await page.locator(`[data-mid="${id}"] .mact`).count() === 0, `message ${id} (own or CPU) has none`);
  const box = await page.locator('[data-mid="2"] .mact').boundingBox();
  ok(box && Math.round(box.width) >= 44 && Math.round(box.height) >= 44, `actions button is at least 44x44 (${box?.width}x${box?.height})`);
  ok(await page.locator('[data-mid="2"] .mact').isVisible(), "actions button is visible without hover");
  ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), "no horizontal page scroll");

  // 1. report: success
  if (device.touch) {
    await tap(page.locator('[data-mid="2"] .mact'));
  } else {
    await page.locator('[data-mid="2"]').focus();
    await page.keyboard.press("Enter");
  }
  await settle(page);
  const menuItems = page.locator('[data-mid="2"] .cmenu button');
  ok(await menuItems.count() === 2, "menu shows Report message and Block");
  ok((await menuItems.nth(1).innerText()) === "Block @ben_test", "Block names the handle");
  for (const b of await menuItems.all()) { const bb = await b.boundingBox(); ok(bb && Math.round(bb.height) >= 44, `menu item "${await b.innerText()}" is at least 44px tall`); }
  if (!device.touch) ok((await focused(page)).text === "Report message", "Enter on the row moves focus to the first action");
  await shot("menu");
  if (device.touch) await tap(menuItems.first()); else await page.keyboard.press("Enter");
  await settle(page);
  const dlg = page.getByRole("dialog", { name: "Report this message?" });
  ok(await dlg.isVisible(), "report dialog: role=dialog named by its heading");
  ok(await dlg.getAttribute("aria-modal") === "true", "report dialog is aria-modal");
  ok((await focused(page)).inDialog, "focus moved into the report dialog");
  ok(await dlg.locator("blockquote").innerText().then((t) => t.includes("Synthetic message from Ben")), "the dialog quotes the message");
  ok(await dlg.getByRole("button", { name: "Send report" }).isDisabled(), "Send report waits for a reason");
  await shot("report");
  if (!device.touch) { await page.keyboard.press("Space"); } else { await tap(dlg.getByText("Harassment, hate or threats")); }
  await dlg.getByLabel("What happened (optional)").fill("Synthetic detail");
  await tap(dlg.getByRole("button", { name: "Send report" }));
  await dlg.getByText("Reported. Our moderator will review it.").waitFor();
  const sent = m.reqs.find((r) => r.path === `/games/${GAME}/report`);
  ok(sent?.body?.messageId === 2 && sent.body.reason === "Harassment, hate or threats: Synthetic detail", `report sends messageId and reason (${JSON.stringify(sent?.body)})`);
  ok((await focused(page)).text === "Done", "focus on Done after sending");
  await shot("reported");
  if (device.touch) await tap(dlg.getByRole("button", { name: "Done" })); else await page.keyboard.press("Enter");
  await settle(page);
  ok(!(await dlg.isVisible().catch(() => false)), "dialog closed");
  ok((await focused(page)).mid === "2", "focus returned to the reported message");
  ok((await announced(page)) === "Message reported", "live region: Message reported");

  // 2. report: 409 already reported (message 5)
  m.report.push(409);
  await tap(page.locator('[data-mid="5"] .mact'));
  await tap(page.locator('[data-mid="5"] .cmenu button', { hasText: "Report message" }));
  await pickReasonAndSend(page, device.touch);
  await dlg.getByText(/already been reported/).waitFor();
  ok(await dlg.getByRole("button", { name: "Close" }).isVisible(), "409: says it is already reported, offers Close");
  await tap(dlg.getByRole("button", { name: "Close" }));
  await settle(page);
  ok((await focused(page)).mid === "5", "409: focus back on the message");

  // 3. report: 429 too many, then Escape cancels (message 4, no handle)
  m.report.push(429);
  await tap(page.locator('[data-mid="4"] .mact'));
  ok(await page.locator('[data-mid="4"] .cmenu button', { hasText: "Block United States" }).count() === 1, "no handle: Block names the power");
  await tap(page.locator('[data-mid="4"] .cmenu button', { hasText: "Report message" }));
  await pickReasonAndSend(page, device.touch);
  await dlg.getByRole("alert").getByText(/Too many reports/).waitFor();
  ok(true, "429: too many reports, wait a minute");
  await page.keyboard.press("Escape");
  await settle(page);
  ok(!(await dlg.isVisible().catch(() => false)) && (await focused(page)).mid === "4", "Escape closes the dialog, focus back on the message");
  ok(await page.locator(".chatlist").isVisible(), "Escape in the dialog does not close the chat drawer");

  // 4. report: 5xx then Retry succeeds (message 4)
  m.report.push(503);
  await tap(page.locator('[data-mid="4"] .mact'));
  await tap(page.locator('[data-mid="4"] .cmenu button', { hasText: "Report message" }));
  await pickReasonAndSend(page, device.touch, "Something else");
  await dlg.getByRole("alert").getByText(/Couldn't reach the Iron Tide server/).waitFor();
  await shot("report-5xx");
  await tap(dlg.getByRole("button", { name: "Retry" }));
  await dlg.getByText("Reported. Our moderator will review it.").waitFor();
  ok(true, "5xx: Retry sends it again and succeeds");
  await tap(dlg.getByRole("button", { name: "Done" }));
  await settle(page);
  await tap(page.locator('[data-mid="4"] .mact'));
  ok(await page.locator('[data-mid="4"] .cmenu', { hasText: "Reported" }).count() === 1, "a reported message shows Reported instead of Report message");
  await tap(page.locator('[data-mid="4"] .mact'));

  // 5. block: 5xx then Retry, then success (message 2: Ben)
  m.block.push(500);
  const fetchesBefore = m.gameFetches;
  await tap(page.locator('[data-mid="2"] .mact'));
  await tap(page.locator('[data-mid="2"] .cmenu button', { hasText: "Block @ben_test" }));
  await settle(page);
  const bd = page.getByRole("alertdialog", { name: "Block @ben_test?" });
  ok(await bd.isVisible(), "block dialog: role=alertdialog named by its heading");
  ok((await focused(page)).text === "Cancel", "block dialog starts on Cancel");
  const said = await bd.innerText();
  for (const s of ["hidden from you in every game, on all your devices", "friendship ends", "friend request", "join a game the other hosts", "Find a game"]) ok(said.includes(s), `block explains: ${s}`);
  await shot("block");
  await tap(bd.getByRole("button", { name: "Block @ben_test" }));
  await bd.getByRole("alert").getByText(/Couldn't reach/).waitFor();
  ok(true, "block 5xx: offers Retry");
  await tap(bd.getByRole("button", { name: "Retry" }));
  await settle(page); await settle(page);
  const blockReq = m.reqs.filter((r) => r.path === "/blocks" && r.method === "POST").pop();
  ok(blockReq?.body?.game === GAME && blockReq.body.power === "B", `block sends {game, power} like iOS (${JSON.stringify(blockReq?.body)})`);
  ok(!(await bd.isVisible().catch(() => false)), "block dialog closed");
  ok(await page.locator('[data-mid="2"], [data-mid="5"]').count() === 0, "Ben's messages are gone from the chat");
  ok(m.gameFetches > fetchesBefore, "the game view was fetched again");
  ok((await focused(page)).mid === "3", `focus moved to the next message (${(await focused(page)).mid})`);
  ok((await announced(page)) === "@ben_test blocked", "live region: @ben_test blocked");
  await shot("blocked");

  // 6. block: 401 sign-in expired (message 4)
  m.block.push(401);
  await tap(page.locator('[data-mid="4"] .mact'));
  await tap(page.locator('[data-mid="4"] .cmenu button', { hasText: "Block United States" }));
  const bd2 = page.getByRole("alertdialog", { name: "Block United States?" });
  await tap(bd2.getByRole("button", { name: "Block United States" }));
  await bd2.getByRole("alert").getByText("Your sign-in has expired. Sign in again to block them.").waitFor();
  ok(await bd2.getByRole("link", { name: "Sign in again" }).getAttribute("href") === `/?game=${GAME}`, "401: Sign in again comes back to this game");
  await page.keyboard.press("Escape");
  ok(errors.length === 0, `no page errors ${errors.slice(0, 2).join(" | ")}`);
  await ctx.close();

  // 7. a block made on another device (iOS) arrives as the "blocks" user event and the chat follows
  const ctx2 = await browser.newContext({ viewport: device.viewport, hasTouch: device.touch, isMobile: device.touch });
  const p2 = await ctx2.newPage();
  const m2 = await setup(p2);
  await openChat(p2);
  ok(await p2.locator('[data-mid="2"]').count() === 1, "other device: Ben's message is shown before");
  m2.blocked.add("u-ben");
  for (let i = 0; i < 20 && !m2.ws; i++) await p2.waitForTimeout(100);
  m2.ws?.send(JSON.stringify({ type: "user", what: "blocks" }));
  await p2.locator('[data-mid="2"]').waitFor({ state: "detached", timeout: 3000 }).then(() => ok(true, "other device's block: the chat drops Ben's messages"), () => ok(false, "other device's block: the chat drops Ben's messages"));

  // 8. Blocked players with Unblock (Account and sign out, on the online home)
  await p2.goto(`${base}/?online`, { waitUntil: "networkidle" });
  const acct = p2.getByRole("button", { name: "Account and sign out" });
  await (device.touch ? acct.tap() : acct.click());
  const sec = p2.getByRole("region", { name: /Blocked players/ });
  await sec.scrollIntoViewIfNeeded();
  ok(((await sec.locator("h3").textContent()) ?? "").includes("Blocked players (1)"), "Account: Blocked players (1)");
  const ub = sec.getByRole("button", { name: "Unblock @ben_test" });
  const ubb = await ub.boundingBox();
  ok(ubb && Math.round(ubb.height) >= 44, "Unblock is at least 44px tall");
  await p2.screenshot({ path: join(out, `${device.name}-blocked-list.png`), fullPage: true });
  await (device.touch ? ub.tap() : ub.click());
  await sec.getByText("@ben_test unblocked.").waitFor();
  ok(m2.reqs.some((r) => r.method === "DELETE" && r.path === "/blocks/u-ben"), "Unblock sends DELETE /blocks/:id");
  ok(await sec.getByText("You haven't blocked anyone.").isVisible(), "the list is empty after Unblock");
  await ctx2.close();
  await browser.close();
}

for (const d of [{ name: "phone-400", viewport: { width: 400, height: 800 }, touch: true }, { name: "desktop-1440", viewport: { width: 1440, height: 900 }, touch: false }]) {
  try { await run(d); } catch (e) { failures++; console.error(d.name, "stopped:", String(e).split("\n").slice(0, 4).join("\n")); }
}
server.close();
console.log(failures ? `\n${failures} check(s) failed` : `\nall checks passed; screenshots in ${out}`);
process.exit(failures ? 1 : 0);
