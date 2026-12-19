// Browser check (Playwright, Chromium) of Open games when the server throttles it (429), against the built web app
// with a mocked API: the message is in a polite live region, nothing takes focus, the countdown and the stale list are
// said in text, the list stays usable, Retry is reachable from the keyboard, nothing is sent while throttled, and the
// list recovers by itself. Usage: pnpm --filter @game/web build && node scripts/a11y-open-games.mjs
import { chromium } from "playwright";
import { createServer } from "node:http";
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";
import assert from "node:assert/strict";

const dist = join(process.cwd(), "apps/web/dist");
if (!existsSync(join(dist, "index.html"))) { console.error("build the web app first: pnpm --filter @game/web build"); process.exit(1); }
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".woff2": "font/woff2", ".svg": "image/svg+xml" };
const server = createServer((req, res) => {
  const p = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
  let f = join(dist, p);
  if (!existsSync(f) || statSync(f).isDirectory()) f = join(dist, "index.html");
  res.writeHead(200, { "content-type": MIME[extname(f)] ?? "application/octet-stream" }); res.end(readFileSync(f));
}).listen(0);
const base = `http://localhost:${server.address().port}/`;

const LOBBY = { id: "g1", name: "Open war (2 players)", players: 2, turnHours: 24, toggles: {}, host: { handle: "cy_1" }, createdAt: "2026-12-19T12:00:00Z",
  groups: [{ index: 0, label: "Germany and Japan", powers: ["G", "J"], open: false, player: "cy_1" }, { index: 1, label: "United Kingdom and United States and Russia", powers: ["B", "A", "R"], open: true, player: null }] };
let mode = "ok"; // ok | throttle
const requests = [];

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
await page.clock.install({ time: new Date("2026-12-19T16:00:00Z") });
await page.addInitScript(() => { localStorage.setItem("ironTide.token", "t"); localStorage.setItem("ironTide.refresh", "r"); localStorage.setItem("ironTide.watch3d", "0"); });
await page.route("**/api/**", async (route) => {
  const path = new URL(route.request().url()).pathname.replace(/^\/api/, "");
  const json = (body, status = 200, headers = {}) => route.fulfill({ status, contentType: "application/json", headers, body: JSON.stringify(body) });
  if (path === "/me") return json({ user: { id: "u1", email: null, name: "Ann", handle: "ann_1", avatar: "anchor", notify: true } });
  if (path === "/games") return json({ games: [] });
  if (path === "/friends") return json({ friends: [], incoming: [], outgoing: [] });
  if (path === "/invites") return json({ invites: [] });
  if (path === "/lobbies/open") {
    requests.push({ at: await page.evaluate(() => Date.now()).catch(() => 0), mode });
    return mode === "throttle" ? json({ error: "Too many requests. Try again in a moment." }, 429, { "retry-after": "20" }) : json({ lobbies: [LOBBY] });
  }
  return json({});
});

try {
  await page.goto(`${base}?online`);
  await page.getByText("Open war (2 players)").waitFor({ timeout: 15000 });
  assert.equal(requests.length, 1);

  // The player is busy elsewhere on the page: focus the Find a game button and leave it there.
  const find = page.getByRole("button", { name: "Find a game" });
  await find.focus();
  mode = "throttle";
  await page.clock.runFor(20_000); // the next poll gets a 429
  await page.getByText("Updating paused — retrying in").waitFor({ timeout: 5000 });
  assert.equal(requests.length, 2);

  // 1. Polite live region with the message; 2. no focus theft.
  const live = page.locator('[role="status"]', { hasText: "Too many requests. Updating is paused and will retry by itself." });
  assert.equal(await live.count(), 1, "message in the status region");
  assert.equal(await live.getAttribute("aria-live"), "polite");
  assert.equal(await page.evaluate(() => document.activeElement?.textContent), "Find a game", "focus stays where the player left it");
  // 3. Countdown and staleness in text; 4. the stale list stays usable.
  assert.match(await page.locator("#open-games-retry").innerText(), /^Updating paused — retrying in (19|20) s$/);
  await page.getByText("Not up to date.").waitFor();
  assert.ok(await page.getByText(/It may be out of date\./).isVisible());
  const join = page.locator(".open-lobby").getByRole("button", { name: "Join" });
  assert.ok(await join.isVisible() && await join.isEnabled(), "the stale list's Join still works");
  // 5. Retry reachable from the keyboard, described by the countdown, and sends nothing while throttled.
  let onRetry = false;
  for (let i = 0; i < 40 && !onRetry; i++) {
    await page.keyboard.press("Tab");
    onRetry = await page.evaluate(() => document.activeElement?.textContent === "Retry");
  }
  assert.ok(onRetry, "Tab reaches Retry");
  const retry = page.getByRole("button", { name: "Retry" });
  assert.equal(await retry.getAttribute("aria-disabled"), "true");
  assert.equal(await retry.getAttribute("aria-describedby"), "open-games-retry");
  for (let i = 0; i < 5; i++) { await page.keyboard.press("Enter"); await page.clock.runFor(1000); }
  assert.equal(requests.length, 2, "no requests while throttled, however often Retry is pressed");
  await page.clock.runFor(5000);
  assert.match(await page.locator("#open-games-retry").innerText(), /retrying in (9|10|11) s$/, "the countdown moves");

  // 6. Recovers by itself once Retry-After has passed: one request, message and markers gone.
  mode = "ok";
  await page.clock.runFor(11_000);
  await page.getByText("Updating paused").waitFor({ state: "detached", timeout: 5000 });
  assert.equal(requests.length, 3, "one retry when the wait is over");
  assert.equal(await page.locator('[role="status"][aria-live="polite"]').first().innerText(), "");
  assert.equal(await page.getByText("Not up to date.").count(), 0);
  assert.ok(await page.getByRole("button", { name: "Refresh" }).isVisible());
  assert.deepEqual(errors, []);
  console.log(`Open games 429 accessibility check passed (${requests.length} requests: ok, 429, ok)`);
} catch (e) {
  console.error("Open games 429 accessibility check FAILED:", e.message);
  await page.screenshot({ path: "build/a11y-open-games-failure.png" }).catch(() => {});
  process.exitCode = 1;
} finally { await browser.close(); server.close(); }
