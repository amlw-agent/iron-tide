// Generates shared engine, rulebook, map, and art assets into `--out` (invoked by Gradle's GenerateAssetsTask):
//   engine.js        the shared rules engine + turn-flow bridge (run by AndroidX V8 JavaScriptEngine)
//   rulebook.json    in-game rulebook chapters from packages/rulebook
//   map.json         the atlas, triangulated for OpenGL ES 3.0
//   relief.jpg       hillshade texture
//   pieces/          unit sprites
//   battle2d/        isometric 2D battle backdrops, WebP sprites, and sprite metadata
import { createRequire } from "node:module";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");
const web = join(root, "apps/web");

const outArgIdx = process.argv.indexOf("--out");
const out = outArgIdx >= 0 && process.argv[outArgIdx + 1]
  ? resolve(process.argv[outArgIdx + 1])
  : join(root, "apps/android/app/build/generated/irontide/assets/generated");

rmSync(out, { recursive: true, force: true });
mkdirSync(join(out, "pieces"), { recursive: true });
mkdirSync(join(out, "battle2d/bg"), { recursive: true });
mkdirSync(join(out, "battle2d/sprites"), { recursive: true });

// Reuse esbuild and three from apps/web's node_modules.
const webRequire = createRequire(join(web, "package.json"));
const esbuild = createRequire(webRequire.resolve("vite"))("esbuild");
const alias = {
  "@game/engine": join(root, "packages/engine/src/index.ts"),
  "@game/design/biomes.json": join(root, "packages/design/biomes.json"),
  "@game/design": join(root, "packages/design/src/tokens.ts"),
};

// 1. Rules engine + shared native bridge -------------------------------------
const bridgeEntry = join(root, "packages/bridge/src/bridge.ts");

await esbuild.build({
  entryPoints: [bridgeEntry],
  bundle: true,
  format: "iife",
  globalName: "IronTide",
  target: "es2020",
  outfile: join(out, "engine.js"),
  alias,
  legalComments: "none",
  minify: true,
});

// 1b. Rulebook ---------------------------------------------------------------
{
  const tmp = mkdtempSync(join(tmpdir(), "rulebook-android-"));
  const file = join(tmp, "rulebook.mjs");
  await esbuild.build({
    entryPoints: [join(root, "packages/rulebook/src/index.ts")],
    bundle: true,
    format: "esm",
    platform: "node",
    target: "node22",
    outfile: file,
    alias,
    logLevel: "error",
  });
  const { buildRulebook } = await import(pathToFileURL(file));
  writeFileSync(join(out, "rulebook.json"), JSON.stringify(buildRulebook()));
  rmSync(tmp, { recursive: true, force: true });
}

// 2. Map (identical triangulation to apps/ios/scripts/build-assets.mjs) ------
const THREE = await import(pathToFileURL(webRequire.resolve("three").replace(/three\.cjs$/, "three.module.js")));
const { makeProjection } = await import(pathToFileURL(resolve(root, "apps/web/src/data/proj.mjs")));
const data = (f) => JSON.parse(readFileSync(join(web, "src/data", f), "utf8"));
const world = data("world.json"), zones = data("seazones.json"), seaNames = data("seaanchors.json"), proj = data("projection.json");
const rules = JSON.parse(readFileSync(join(root, "packages/engine/src/data/ironTide.json"), "utf8"));
const r1 = (n) => Math.round(n * 10) / 10;

function rings(d, closed = true) {
  return d.split("M").filter(Boolean).map((sub) => {
    const pts = [...sub.matchAll(/(-?[\d.]+)[ ,](-?[\d.]+)/g)].map((m) => [+m[1], +m[2]]);
    if (closed && pts.length > 1 && Math.hypot(pts[0][0] - pts.at(-1)[0], pts[0][1] - pts.at(-1)[1]) < 0.01) pts.pop();
    return pts;
  }).filter((p) => p.length >= (closed ? 3 : 2));
}
const inside = (p, ring) => {
  let c = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
};
const area = (r) => Math.abs(r.reduce((a, p, i) => { const q = r[(i + 1) % r.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2);
function fill(rs) {
  const info = rs.map((r) => ({ r, a: area(r), in: [] })).sort((a, b) => b.a - a.a);
  info.forEach((s, i) => { for (let j = 0; j < i; j++) if (inside(s.r[0], info[j].r)) s.in.push(info[j]); });
  const tris = [];
  for (const s of info) {
    if (s.in.length % 2) continue;
    const holes = info.filter((h) => h.in.length === s.in.length + 1 && h.in.includes(s)).map((h) => h.r);
    const v = (p) => new THREE.Vector2(p[0], p[1]);
    const contour = s.r.map(v), hs = holes.map((h) => h.map(v));
    const faces = THREE.ShapeUtils.triangulateShape(contour, hs);
    const all = [...contour, ...hs.flat()];
    for (const f of faces) for (const i of f) tris.push(r1(all[i].x), r1(all[i].y));
  }
  return tris;
}
const flat = (rs) => rs.map((r) => r.flatMap(([x, y]) => [r1(x), r1(y)]));

const regions = Object.entries(world.regions).filter(([id]) => rules.regions[id]).map(([id, r]) => {
  const rs = rings(r.d);
  return { id, x: r.lx, y: r.ly, size: r.size, rings: flat(rs), tris: fill(rs) };
});
const landRings = [...Object.values(world.regions).flatMap((r) => rings(r.d)), ...rings(world.land)];
const onLand = (p) => landRings.filter((r) => inside(p, r)).length % 2 === 1;
function offshore(rs, x, y) {
  const water = (p) => rs.some((r) => inside(p, r)) && ![0, 1, 2, 3, 4, 5, 6, 7].some((a) => onLand([p[0] + 14 * Math.cos((a * Math.PI) / 4), p[1] + 14 * Math.sin((a * Math.PI) / 4)])) && !onLand(p);
  if (!onLand([x, y])) return [x, y];
  for (let d = 8; d < 120; d += 4) for (let a = 0; a < 16; a++) {
    const p = [x - d * Math.cos((a * Math.PI) / 8), y + d * Math.sin((a * Math.PI) / 8)];
    if (water(p)) return [r1(p[0]), r1(p[1])];
  }
  return [x, y];
}
const seas = Object.keys(seaNames).map((id) => {
  const rs = rings(zones.zones[id] ?? "");
  const [x, y] = offshore(rs, ...(id === "caribbean_sea" ? [530, 478] : zones.anchors[id]));
  return { id, name: seaNames[id][2], x, y, rings: flat(rs), tris: fill(rs) };
});

const barriers = (rules.impassable ?? []).map((imp) => {
  const [a, b] = imp.link;
  const pts = (id) => rings(world.regions[id]?.d ?? "").flat();
  const A = pts(a), B = pts(b);
  const near = A.filter((p) => B.some((q) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 < 4.5 ** 2));
  const lines = [], marks = []; let last = null;
  for (const p of near) {
    if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= 14) lines.push([]);
    lines.at(-1).push(r1(p[0]), r1(p[1]));
    if (!marks.length || marks.every((m) => Math.hypot(m[0] - p[0], m[1] - p[1]) > 9)) marks.push(p);
    last = p;
  }
  return { a, b, name: imp.name, lines: lines.filter((l) => l.length >= 4), marks: marks.map(([x, y]) => [r1(x), r1(y)]) };
});
const P = makeProjection(proj);
const canals = [["panama", "Panama Canal", -79.6, 9.1], ["suez", "Suez Canal", 32.55, 30.4]].map(([id, name, lon, lat]) => {
  const [x, y] = P([lon, lat]);
  return { id, name, x: r1(x), y: r1(y) };
});

const land = rings(world.land), lakes = rings(world.lakes);
writeFileSync(join(out, "map.json"), JSON.stringify({
  w: proj.w, h: proj.h, regions, seas, barriers, canals,
  wild: { rings: flat(land), tris: fill(land) },
  lakes: { rings: flat(lakes), tris: fill(lakes) },
  rivers: flat(rings(world.rivers, false)),
  graticule: flat(rings(world.graticule, false)),
}));

// 3. Art (pieces + 2D battle board + relief) ---------------------------------
for (const f of readdirSync(join(web, "public/pieces"))) {
  if (!f.startsWith(".") && f.endsWith(".png")) copyFileSync(join(web, "public/pieces", f), join(out, "pieces", f));
}
{
  const b2d = join(web, "public/battle2d");
  for (const f of readdirSync(join(b2d, "bg"))) {
    if (!f.startsWith(".")) copyFileSync(join(b2d, "bg", f), join(out, "battle2d/bg", f));
  }
  for (const f of readdirSync(join(b2d, "sprites"))) {
    if (!f.startsWith(".")) copyFileSync(join(b2d, "sprites", f), join(out, "battle2d/sprites", f));
  }
  copyFileSync(join(b2d, "sprites.json"), join(out, "battle2d/sprites.json"));
}
copyFileSync(join(web, "src/data/relief.jpg"), join(out, "relief.jpg"));
console.log(`Android assets baked to ${out}: engine.js, rulebook.json, map.json (${regions.length} regions, ${seas.length} seas)`);
