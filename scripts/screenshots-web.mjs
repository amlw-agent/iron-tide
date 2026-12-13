// Screenshots the built web app the way each device class sees it. Usage: node scripts/screenshots-web.mjs <outDir> [baseUrl]
// Expects `pnpm --filter @game/web build` to have run and serves apps/web/dist itself unless a baseUrl is given.
import { chromium } from "playwright";
import { createServer } from "node:http";
import { mkdirSync, readFileSync, existsSync, statSync } from "node:fs";
import { extname, join, normalize } from "node:path";

const out = process.argv[2] ?? "screenshots/web";
mkdirSync(out, { recursive: true });
const dist = join(process.cwd(), "apps/web/dist");
const MIME = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2", ".woff": "font/woff", ".bin": "application/octet-stream" };
let server, base = process.argv[3];
if (!base) {
  server = createServer((req, res) => {
    let p = normalize(decodeURIComponent(new URL(req.url, "http://x").pathname)).replace(/^(\.\.[/\\])+/, "");
    let f = join(dist, p);
    if (!existsSync(f) || statSync(f).isDirectory()) f = join(dist, "index.html");
    res.writeHead(200, { "content-type": MIME[extname(f)] ?? "application/octet-stream" }); res.end(readFileSync(f));
  }).listen(0);
  base = `http://localhost:${server.address().port}/`;
}

const DEVICES = [
  { name: "browser", viewport: { width: 1440, height: 900 } },
  { name: "ipad-portrait", viewport: { width: 820, height: 1180 }, touch: true },
  { name: "ipad-landscape", viewport: { width: 1180, height: 820 }, touch: true },
  { name: "iphone", viewport: { width: 390, height: 844 }, touch: true, mobile: true },
  { name: "foldable-open", viewport: { width: 674, height: 840 }, touch: true },
];
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] } : { args: ["--no-sandbox"] });
let failed = 0;
for (const d of DEVICES) {
  const ctx = await browser.newContext({ viewport: d.viewport, hasTouch: !!d.touch, isMobile: !!d.mobile, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.addInitScript(() => { try { localStorage.setItem("ironTide.watch3d", "0"); } catch {} });
  try {
    await page.goto(base, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: /play locally/i }).click({ timeout: 2000 }).catch(() => {});
    await page.screenshot({ path: join(out, `${d.name}-setup.png`) });
    await page.getByRole("button", { name: /start game/i }).click({ timeout: 10000 });
    await page.waitForTimeout(2500);
    await page.screenshot({ path: join(out, `${d.name}-game.png`) });
  } catch (e) { failed++; console.error(d.name, String(e).split("\n")[0]); }
  if (errors.length) { failed++; console.error(d.name, "page errors:", errors.slice(0, 3)); }
  await ctx.close();
}
await browser.close(); server?.close();
if (failed) process.exit(1);
console.log("web screenshots in", out);
