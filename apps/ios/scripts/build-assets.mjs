// Bakes everything the native app shares with the web app into apps/ios/IronTide/Resources/Generated:
//   engine.js            the rules engine + turn-flow bridge (run by JavaScriptCore on device)
//   map.json             the atlas, triangulated for Metal
//   models.json/.bin     the web's procedural unit models, as plain triangle meshes for RealityKit
//   pieces/, ground/     unit sprites, relief and ground textures
// Run after changing the engine, the map data or the models:  node apps/ios/scripts/build-assets.mjs
import { createRequire } from "node:module";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, "../../..");
const web = join(root, "apps/web");
const out = join(here, "../IronTide/Resources/Generated");
mkdirSync(join(out, "pieces"), { recursive: true });
mkdirSync(join(out, "battle2d"), { recursive: true });
mkdirSync(join(out, "ground"), { recursive: true });
mkdirSync(join(out, "env"), { recursive: true });

// Tooling comes from the web app's own dependencies, so the iOS app adds none.
const webRequire = createRequire(join(web, "package.json"));
const esbuild = createRequire(webRequire.resolve("vite"))("esbuild");
const alias = { "@game/engine": join(root, "packages/engine/src/index.ts"), "@game/design/biomes.json": join(root, "packages/design/biomes.json"), "@game/design": join(root, "packages/design/src/tokens.ts") };

// 1. Rules engine ------------------------------------------------------------
await esbuild.build({
  entryPoints: [join(here, "../../../packages/bridge/src/bridge.ts")], bundle: true, format: "iife", globalName: "IronTide",
  target: "es2020", outfile: join(out, "engine.js"), alias, legalComments: "none", minify: true,
});

// 1b. Rulebook: the same chapters the web renders, as JSON for SwiftUI -------------------------------
{
  const tmp = mkdtempSync(join(tmpdir(), "rulebook-"));
  const file = join(tmp, "rulebook.mjs");
  await esbuild.build({ entryPoints: [join(root, "packages/rulebook/src/index.ts")], bundle: true, format: "esm", platform: "node", target: "node22", outfile: file, alias, logLevel: "error" });
  const { buildRulebook } = await import(pathToFileURL(file));
  writeFileSync(join(out, "rulebook.json"), JSON.stringify(buildRulebook()));
  rmSync(tmp, { recursive: true, force: true });
}

// 2. Map ---------------------------------------------------------------------
const THREE = await import(pathToFileURL(webRequire.resolve("three").replace(/three\.cjs$/, "three.module.js")));
const d3 = await import(pathToFileURL(webRequire.resolve("d3-geo")));
const { makeProjection } = await import(pathToFileURL(resolve(root, "apps/web/src/data/proj.mjs")));
const data = (f) => JSON.parse(readFileSync(join(web, "src/data", f), "utf8"));
const world = data("world.json"), zones = data("seazones.json"), seaNames = data("seaanchors.json"), proj = data("projection.json");
const rules = JSON.parse(readFileSync(join(root, "packages/engine/src/data/ironTide.json"), "utf8"));
const r1 = (n) => Math.round(n * 10) / 10;

/** "M x,y L x,y Z ..." -> list of rings (arrays of [x, y]). */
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
/** Triangulate with even-odd holes. Returns a flat triangle list [x,y, x,y, x,y, ...]. */
function fill(rs) {
  const info = rs.map((r) => ({ r, a: area(r), in: [] })).sort((a, b) => b.a - a.a);
  info.forEach((s, i) => { for (let j = 0; j < i; j++) if (inside(s.r[0], info[j].r)) s.in.push(info[j]); });
  const tris = [];
  for (const s of info) {
    if (s.in.length % 2) continue; // a hole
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
/** A sea label or fleet must not sit on an island: walk outwards to the nearest open water of the same zone. */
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

// shared borders of impassable pairs (same matching as the web's geo.ts)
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
const canals = [["panama", "Panama Canal", -79.6, 9.1], ["suez", "Suez Canal", 32.55, 30.4]].map(([id, name, lon, lat]) => { const [x, y] = P([lon, lat]); return { id, name, x: r1(x), y: r1(y) }; });

const land = rings(world.land), lakes = rings(world.lakes);
writeFileSync(join(out, "map.json"), JSON.stringify({
  w: proj.w, h: proj.h, regions, seas, barriers, canals,
  wild: { rings: flat(land), tris: fill(land) },
  lakes: { rings: flat(lakes), tris: fill(lakes) },
  rivers: flat(rings(world.rivers, false)),
  graticule: flat(rings(world.graticule, false)),
}));

// 3. Unit models -------------------------------------------------------------
const tmp = mkdtempSync(join(tmpdir(), "irontide-"));
const texStub = `
const tag = (base, camo) => { const map = { userData: { base, camo }, dispose() {} }; return { map, normalMap: null, orm: null }; };
export const paintTex = (base, _q, o = {}) => tag(base, o.camo);
export const fabricTex = (_q, base) => tag(base);
export const deckTex = (_q, base = 0x8a7352) => tag(base);
export const trackTex = () => tag(0x2b2b2d);
export const disposeTextures = () => {};
`;
await esbuild.build({
  stdin: { contents: `export { buildModel } from "./src/combat3d/models"; export * as THREE from "three"; export { mergeGeometries, mergeVertices } from "three/addons/utils/BufferGeometryUtils.js";`, resolveDir: web, loader: "ts" },
  bundle: true, format: "esm", platform: "node", outfile: join(tmp, "models.mjs"), alias,
  plugins: [{ name: "stub-tex", setup(b) {
    b.onResolve({ filter: /^\.\/tex$/ }, () => ({ path: "tex", namespace: "stub" }));
    b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({ contents: texStub, loader: "js" }));
  } }],
});
// decal textures are drawn on a canvas in the browser; here we only need to know which emblem it is
const ctx2d = new Proxy({}, { get: () => () => {}, set: () => true });
globalThis.document = { createElement: () => ({ getContext: () => ctx2d }) };
const M = await import(pathToFileURL(join(tmp, "models.mjs")));
const T = M.THREE;
let seed = 7; Math.random = () => ((seed = (seed * 16807) % 2147483647) / 2147483647); // reproducible output
const ACCENT = 0xff00fe;
const TYPES = ["infantry", "artillery", "tank", "aa_gun", "mobile_aa_gun", "fighter", "bomber", "submarine", "destroyer", "cruiser", "carrier", "battleship", "transport", "landing_craft"];
const chunks = []; let offset = 0;
const push = (arr) => { const b = Buffer.from(arr.buffer, arr.byteOffset, arr.byteLength); const at = offset; chunks.push(b); offset += b.length; return at; };
const models = {};
for (const type of TYPES) for (const allies of [true, false]) {
  const m = M.buildModel(type, ACCENT, allies, allies ? "A" : "G", "low");
  m.group.updateMatrixWorld(true);
  const pivots = [["turret", m.turret], ...(m.props ?? (m.prop ? [m.prop] : [])).map((p, i) => [`prop${i}`, p])].filter(([, o]) => o);
  const parts = new Map([["body", { pivot: [0, 0, 0], by: new Map() }]]);
  const under = (o) => { for (let p = o; p; p = p.parent) { const hit = pivots.find(([, x]) => x === p); if (hit) return hit; } return null; };
  m.group.traverse((o) => {
    if (!o.isMesh) return;
    const hit = under(o);
    let part = parts.get("body"), pivot = new T.Vector3();
    if (hit) {
      pivot = hit[1].getWorldPosition(new T.Vector3());
      part = parts.get(hit[0]) ?? parts.set(hit[0], { pivot: pivot.toArray().map(r1), by: new Map() }).get(hit[0]);
      pivot.fromArray(part.pivot);
    }
    const mat = o.material, map = mat.map;
    let key, rough = mat.roughness ?? 0.7, metal = mat.metalness ?? 0.1;
    if (mat.isMeshBasicMaterial && mat.transparent) key = "decal";
    else {
      const base = map?.userData?.base ?? mat.color.getHex();
      key = base === ACCENT ? "accent" : "#" + base.toString(16).padStart(6, "0") + (map?.userData?.camo ? ":camo:" + map.userData.camo.map((c) => c.toString(16).padStart(6, "0")).join(",") : "");
      if (map?.userData?.base !== undefined) { rough = 0.7; metal = 0.15; }
    }
    let g = o.geometry.index ? o.geometry.toNonIndexed() : o.geometry.clone();
    g.applyMatrix4(o.matrixWorld); g.translate(-pivot.x, -pivot.y, -pivot.z);
    for (const name of Object.keys(g.attributes)) if (name !== "position" && name !== "normal" && !(key === "decal" && name === "uv")) g.deleteAttribute(name);
    if (!g.attributes.normal) g.computeVertexNormals();
    const k = `${key}|${rough}|${metal}`;
    (part.by.get(k) ?? part.by.set(k, { color: key, rough, metal, geos: [] }).get(k)).geos.push(g);
  });
  const box = new T.Box3().setFromObject(m.group);
  models[`${type}_${allies ? "allies" : "axis"}`] = {
    height: m.height, radius: m.radius, muzzle: m.muzzle.getWorldPosition(new T.Vector3()).toArray().map(r1),
    size: box.getSize(new T.Vector3()).toArray().map(r1),
    parts: [...parts].map(([name, p]) => ({
      name, pivot: p.pivot,
      meshes: [...p.by.values()].map((s) => {
        const g = M.mergeVertices(M.mergeGeometries(s.geos, false), 1e-3);
        const pos = new Float32Array(g.attributes.position.array), nor = new Float32Array(g.attributes.normal.array);
        const idx = new Uint32Array(g.index.array);
        return {
          color: s.color, rough: s.rough, metal: s.metal, vertices: pos.length / 3, indices: idx.length,
          pos: push(pos), nor: push(nor), idx: push(idx), uv: g.attributes.uv ? push(new Float32Array(g.attributes.uv.array)) : null,
        };
      }),
    })),
  };
}
writeFileSync(join(out, "models.json"), JSON.stringify(models));
writeFileSync(join(out, "models.bin"), Buffer.concat(chunks));
rmSync(tmp, { recursive: true, force: true });

// 4. Art ---------------------------------------------------------------------
for (const f of readdirSync(join(web, "public/pieces"))) if (f.endsWith(".png")) copyFileSync(join(web, "public/pieces", f), join(out, "pieces", `piece_${f}`));
// 2D battle board art (baked by apps/web/scripts/bake-battle2d.mjs): flattened to b2d_* because Xcode resources are flat
{
  const b2d = join(web, "public/battle2d");
  for (const f of readdirSync(join(b2d, "bg"))) copyFileSync(join(b2d, "bg", f), join(out, "battle2d", `b2d_bg_${f}`));
  for (const f of readdirSync(join(b2d, "sprites"))) copyFileSync(join(b2d, "sprites", f), join(out, "battle2d", `b2d_${f}`));
  copyFileSync(join(b2d, "sprites.json"), join(out, "battle2d", "b2d_sprites.json"));
}
copyFileSync(join(web, "src/data/relief.jpg"), join(out, "relief.jpg"));
for (const id of ["leafy_grass", "forest_ground_04", "dense_sand", "coast_sand_01", "snow_02", "dark_rock", "dry_ground_rocks", "brown_mud_dry"]) copyFileSync(join(web, "public/tex", id, "diff.jpg"), join(out, "ground", `ground_${id}.jpg`));
// Environment art shared with the web battle scene (public/env): sky dome, water normal map, photographic tree cards
for (const f of readdirSync(join(web, "public/env"))) copyFileSync(join(web, "public/env", f), join(out, "env", `env_${f}`));
copyFileSync(join(root, "packages/design/biomes.json"), join(out, "env", "env_biomes.json"));
console.log(`engine.js, map.json (${regions.length} regions, ${seas.length} seas), ${Object.keys(models).length} models (${(offset / 1e6).toFixed(1)} MB)`);
