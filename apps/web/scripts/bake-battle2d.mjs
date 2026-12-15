// Bakes the 2D battle board art (terrain backdrops + unit sprites) into apps/web/public/battle2d.
// Dev tool: needs a running vite dev server (default http://localhost:5188) and Chromium (CHROME env, or playwright's own).
//   cd apps/web && npx vite --port 5188 &   then   node scripts/bake-battle2d.mjs [bg|sprites|all] [--only=plains]
// Output is committed; the shipped game never renders 3D for battles in the 2D view.
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
const require = createRequire(import.meta.url);
let chromium; try { ({ chromium } = require("playwright")); } catch { ({ chromium } = createRequire("/opt/node22/lib/node_modules/")("playwright")); }
const URL_ = process.env.BAKE_URL ?? "http://localhost:5188/bake2d.html";
const what = process.argv[2] && !process.argv[2].startsWith("--") ? process.argv[2] : "all";
const only = (process.argv.find((a) => a.startsWith("--only=")) ?? "").slice(7);
const out = path.resolve(path.dirname(new URL(import.meta.url).pathname), "../public/battle2d");
fs.mkdirSync(path.join(out, "bg"), { recursive: true }); fs.mkdirSync(path.join(out, "sprites"), { recursive: true });
const biomes = JSON.parse(fs.readFileSync(path.resolve(out, "../../../../packages/design/biomes.json"), "utf8"));
const repr = {}; for (const [loc, b] of Object.entries(biomes.regions)) repr[b] ??= loc; // one representative region per biome
const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
const page = await browser.newPage({ viewport: { width: 800, height: 450 } });
page.on("pageerror", (e) => console.log("PAGEERR", e.message));
await page.goto(URL_); await page.waitForFunction(() => window.__ready, null, { timeout: 60000 });
const save = (f, d) => fs.writeFileSync(f, Buffer.from(d.split(",")[1], "base64"));
if (what === "bg" || what === "all") {
  const jobs = [["sea", "atlantic", "sea", 2]];
  for (const [b, loc] of Object.entries(repr)) { jobs.push([b, loc, "land", 9]); jobs.push([`${b}_coast`, loc, "coast", 9]); }
  for (const [name, loc, kind, seed] of jobs) { if (only && !name.includes(only)) continue; save(path.join(out, "bg", `${name}.jpg`), await page.evaluate(([l, k, s]) => window.__bg(l, k, s), [loc, kind, seed])); console.log("bg", name); }
}
if (what === "sprites" || what === "all") {
  const types = ["infantry", "tank", "artillery", "aa_gun", "fighter", "bomber", "submarine", "destroyer", "cruiser", "battleship", "carrier", "transport"];
  const manifest = {};
  for (const owner of ["A", "B", "G", "J", "N", "R"]) for (const type of types) for (const face of [1, -1]) {
    const r = await page.evaluate(([t, o, f]) => window.__sprite(t, o, f), [type, owner, face]); const key = `${owner}_${type}_${face > 0 ? "r" : "l"}`;
    save(path.join(out, "sprites", `${key}.webp`), r.url); manifest[key] = { w: r.w, h: r.h, ax: r.ax, ay: r.ay };
  }
  fs.writeFileSync(path.join(out, "sprites.json"), JSON.stringify(manifest));
  console.log("sprites", Object.keys(manifest).length);
}
await browser.close();
