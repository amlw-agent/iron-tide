// Renders public/pieces/<power>_<type>.png + manifest.json from the 3D models.
// Usage: pnpm dev (port 5199) then: node scripts/render-sprites.mjs [http://localhost:5199]
import { createRequire } from "node:module";
const { chromium } = createRequire(import.meta.url)("playwright");
import { mkdirSync, writeFileSync } from "node:fs";
const base = process.argv[2] ?? "http://localhost:5199";
const dir = new URL("../public/pieces/", import.meta.url);
mkdirSync(dir, { recursive: true });
const b = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const p = await b.newPage({ viewport: { width: 1100, height: 800 } });
p.on("pageerror", (e) => console.error("page error:", e.message));
await p.goto(`${base}/sprites3d.html`);
await p.waitForFunction("window.__ready", null, { timeout: 600000 });
const res = await p.evaluate("window.__sprites");
for (const s of res.sprites) writeFileSync(new URL(`${s.name}.png`, dir), Buffer.from(s.url.split(",")[1], "base64"));
writeFileSync(new URL("manifest.json", dir), JSON.stringify(res.manifest, null, 1));
console.log(`wrote ${res.sprites.length} sprites`);
await b.close();
