// Builds src/data/seazones.json: every sea zone as a water-only polygon.
// Water pixels are labelled by geodesic (over-water) distance to each zone's anchor, so a zone can never
// leap across a continent; labels are then vectorised with d3-contour. Needs a Chromium for rasterising.
// The map is the source of truth for the sea graph: which zones touch (sea_links) and which zones each region borders
// (coast) are derived from the labelled raster and written into the ruleset JSON (packages/engine/src/data/ironTide.json
// and rules/ruleset-v0.json). seaextras.json lists straits that must be sailable even where the raster pinches shut.
// Usage: node scripts/build-sea.mjs
import { clipToSeam } from "../src/data/seam.mjs";
import fs from "node:fs";
import { createRequire } from "node:module";
import { contours } from "d3-contour";
import { makeProjection } from "../src/data/proj.mjs";
import polylabel from "polylabel";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PW ?? "/opt/node22/lib/node_modules/playwright");

const rd = (f) => JSON.parse(fs.readFileSync(new URL(f, import.meta.url), "utf8"));
const world = rd("../src/data/world.json"), proj = rd("../src/data/projection.json"), SEA = rd("../src/data/seaanchors.json");
const origGame = fs.readFileSync(new URL("../../../packages/engine/src/data/ironTide.json", import.meta.url), "utf8");
const game = JSON.parse(origGame);
const S = 0.5, GW = Math.round(world.w * S), GH = Math.round(world.h * S);
const P = makeProjection(proj);

// 1. land raster (all land: game regions + unassigned land), plus per-region ids
const regions = Object.entries(world.regions).filter(([id]) => game.regions[id]);
const cacheF = "/tmp/sea-raster.json";
let raster;
if (fs.existsSync(cacheF) && !process.env.NOCACHE) raster = JSON.parse(fs.readFileSync(cacheF, "utf8"));
else {
const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH, args: ["--no-sandbox"] } : {}); const page = await browser.newPage();
raster = await page.evaluate(({ GW, GH, S, land, regs }) => {
  const c = document.createElement("canvas"); c.width = GW; c.height = GH; const g = c.getContext("2d", { willReadFrequently: true });
  g.scale(S, S); g.fillStyle = "#000"; g.fill(new Path2D(land));
  const m = g.getImageData(0, 0, GW, GH).data; const land_ = new Uint8Array(GW * GH); for (let i = 0; i < land_.length; i++) land_[i] = m[i * 4 + 3] > 40 ? 1 : 0;
  const rid = new Int16Array(GW * GH).fill(-1);
  regs.forEach(([id, d], k) => { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, GW, GH); g.scale(S, S); g.fill(new Path2D(d)); const q = g.getImageData(0, 0, GW, GH).data; for (let i = 0; i < rid.length; i++) if (q[i * 4 + 3] > 40) rid[i] = k; });
  return { land: Array.from(land_), rid: Array.from(rid) };
}, { GW, GH, S, land: world.land + regions.map(([, r]) => r.d).join(""), regs: regions.map(([id, r]) => [id, r.d]) });
await browser.close(); fs.writeFileSync(cacheF, JSON.stringify(raster));
}
console.log("rasterised");
const land = Uint8Array.from(raster.land), rid = Int16Array.from(raster.rid);
const N = GW * GH, water = (i) => !land[i];

// 2. geodesic labelling with per-zone tuning (anchor nudge in map units + head-start weight)
const ids = Object.keys(SEA);
const tuneF = new URL("../src/data/seatune.json", import.meta.url);
let tune = fs.existsSync(tuneF) ? JSON.parse(fs.readFileSync(tuneF, "utf8")) : {};
const nb = [[1, 0, 10], [-1, 0, 10], [0, 1, 10], [0, -1, 10], [1, 1, 14], [-1, 1, 14], [1, -1, 14], [-1, -1, 14]];
function geodesic(L, gw, gh, sc, T) {
  const n = gw * gh, wat = (i) => !L[i];
  const near = ([x, y]) => { for (let r = 0; r < 60; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < gw && yy < gh && wat(yy * gw + xx)) return [xx, yy]; } return [x, y]; };
  const lab = new Int8Array(n).fill(-1), dist = new Int32Array(n).fill(1e9);
  const heap = []; const push = (d, i) => { heap.push([d, i]); let k = heap.length - 1; while (k) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let k = 0; for (;;) { let l = 2 * k + 1, r = l + 1, m = k; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === k) break; [heap[m], heap[k]] = [heap[k], heap[m]]; k = m; } } return top; };
  const snapped = ids.map((id) => { const t = T[id] ?? { dx: 0, dy: 0, w: 0 }; const [x, y] = P([SEA[id][0], SEA[id][1]]); return near([Math.round((x + t.dx) * sc), Math.round((y + t.dy) * sc)]); });
  snapped.forEach(([x, y], k) => { const i = y * gw + x; const w0 = Math.round(-(T[ids[k]]?.w ?? 0) * sc * 10); dist[i] = w0; lab[i] = k; push(w0, i); });
  // extra anchors in raw map units (4th element of an entry in seaanchors.json): one zone seeded at several places, e.g. both
  // corners of the map outline at the Bering Strait, where the flat map cuts the Pacific.
  ids.forEach((id, k) => { for (const [mx, my] of SEA[id][3] ?? []) { const [x, y] = near([Math.round(mx * sc), Math.round(my * sc)]); const i = y * gw + x; const w0 = Math.round(-(T[id]?.w ?? 0) * sc * 10); if (w0 < dist[i]) { dist[i] = w0; lab[i] = k; push(w0, i); } } });
  while (heap.length) { const [d, i] = pop(); if (d > dist[i]) continue; const x = i % gw, y = (i / gw) | 0;
    for (const [dx, dy, w] of nb) { let xx = x + dx; const yy = y + dy; if (yy < 0 || yy >= gh) continue; if (xx < 0) xx += gw; else if (xx >= gw) xx -= gw; const j = yy * gw + xx; if (!wat(j)) continue; const nd = d + w; if (nd < dist[j]) { dist[j] = nd; lab[j] = lab[i]; push(nd, j); } } }
  return { lab, snapped };
}
const geo = geodesic(land, GW, GH, S, tune);
const label = geo.lab, snapped = geo.snapped;
// 2b. straits listed in seaextras.json are links even where the raster pinches the channel shut
const EXTRAS = rd("../src/data/seaextras.json");
const touchPairs = () => { const t = new Map(); for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) { const a = label[y * GW + x]; if (a < 0) continue; for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]]) { let xx = x + dx; const yy = y + dy; if (yy < 0 || yy >= GH) continue; if (xx >= GW) xx -= GW; const b = label[yy * GW + xx]; if (b >= 0 && b !== a) { const k = Math.min(a, b) + "," + Math.max(a, b); t.set(k, (t.get(k) ?? 0) + 1); } } } return t; };
const orphan = []; for (let i = 0; i < N; i++) if (water(i) && label[i] < 0) orphan.push(i);
console.log("water pixels unreachable from any anchor:", orphan.length);
console.log("labelled");
// 4. extend labels 5px under the coast so zone edges tuck beneath land
const ext = Int8Array.from(label); const eq = []; for (let i = 0; i < N; i++) if (label[i] >= 0) eq.push(i);
let front = eq; for (let step = 0; step < 5; step++) { const nf = []; for (const i of front) { const x = i % GW, y = (i / GW) | 0; for (const [dx, dy] of nb) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= GW || yy >= GH) continue; const j = yy * GW + xx; if (ext[j] < 0 && land[j]) { ext[j] = ext[i]; nf.push(j); } } } front = nf; }

console.log("extended");
// 5. vectorise
// The map wraps east-west, so zones are vectorised on a raster padded with PADX wrapped columns each side: a zone that crosses
// the seam then extends past x=0 / x=W instead of ending in a straight cut, and neighbouring tiles overlap invisibly.
const PADX = 6, PW = GW + 2 * PADX;
const blur = (a) => { const o = new Float32Array(PW * GH); for (let y = 0; y < GH; y++) for (let x = 0; x < PW; x++) { let s = 0, c = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= PW || yy >= GH) continue; s += a[yy * PW + xx]; c++; } o[y * PW + x] = s / c; } return o; };
const out = {}; const anchorsOut = {};
ids.forEach((id, k) => {
  let ind = new Float32Array(PW * GH); for (let y = 0; y < GH; y++) for (let x = 0; x < PW; x++) ind[y * PW + x] = ext[y * GW + (((x - PADX) % GW) + GW) % GW] === k ? 1 : 0;
  ind = blur(ind);
  const mp = contours().size([PW, GH]).thresholds([0.5])(ind)[0];
  const f = 1 / S, r1 = (v) => Math.round(v * f * 10) / 10, sx = (x) => x - PADX;
  let d = ""; for (const poly of mp.coordinates) for (const ring of poly) d += "M" + ring.map(([x, y]) => `${r1(sx(x))},${r1(y)}`).join("L") + "Z";
  out[id] = clipToSeam(d, world.w); console.log("contour", id, mp.coordinates.length, d.length);
  // label anchor: pole of inaccessibility of the largest polygon, in map units
  let best = null, ba = 0; for (const poly of mp.coordinates) { const ar = Math.abs(poly[0].reduce((s, p, i, a) => s + (a[(i + 1) % a.length][0] - p[0]) * (a[(i + 1) % a.length][1] + p[1]), 0)); if (ar > ba) { ba = ar; best = poly; } }
  const pl = best ? polylabel(best.map((ring) => ring.map(([x, y]) => [sx(x) * f, y * f])), 1.5) : snapped[k].map((v) => v * f);
  anchorsOut[id] = [Math.round((((pl[0] % world.w) + world.w) % world.w) * 10) / 10, Math.round(pl[1] * 10) / 10];
});
fs.writeFileSync(new URL("../src/data/seazones.json", import.meta.url), JSON.stringify({ zones: out, anchors: anchorsOut }));
console.log("wrote seazones.json", (JSON.stringify(out).length / 1024).toFixed(0) + "KB");

// 6. derive the sea graph from the map and write it into the rulesets
const MINTOUCH = 4; // diagonal-only slivers of fewer pixels do not make two zones neighbours
const tp = touchPairs();
const linkSet = new Set(); for (const [k, n] of tp) if (n >= MINTOUCH) linkSet.add(k);
for (const [za, zb] of EXTRAS.straits) linkSet.add(Math.min(ids.indexOf(za), ids.indexOf(zb)) + "," + Math.max(ids.indexOf(za), ids.indexOf(zb)));
for (const [za, zb] of EXTRAS.noLinks ?? []) linkSet.delete(Math.min(ids.indexOf(za), ids.indexOf(zb)) + "," + Math.max(ids.indexOf(za), ids.indexOf(zb))); // pinched or unwanted raster contacts
const canalPairs = new Set((EXTRAS.canals ?? []).map(([a, b]) => Math.min(ids.indexOf(a), ids.indexOf(b)) + "," + Math.max(ids.indexOf(a), ids.indexOf(b))));
const seaLinks = [...linkSet].filter((k) => !canalPairs.has(k)).map((k) => k.split(",").map((n) => ids[n])).sort((p, q) => ids.indexOf(p[0]) - ids.indexOf(q[0]) || ids.indexOf(p[1]) - ids.indexOf(q[1]));
const RC = 3; // a region borders every zone with a real stretch of shore within 3 raster px (6 map units); landlocked regions stay landlocked
const coast = regions.map(() => new Map());
for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) { const r = rid[y * GW + x]; if (r < 0) continue; for (let dy = -RC; dy <= RC; dy++) for (let dx = -RC; dx <= RC; dx++) { let xx = x + dx; const yy = y + dy; if (yy < 0 || yy >= GH) continue; if (xx < 0) xx += GW; else if (xx >= GW) xx -= GW; const l = label[yy * GW + xx]; if (l >= 0) { const m = coast[r]; m.set(l, (m.get(l) ?? 0) + 1); } } }
regions.forEach(([id], k) => {
  if (!(game.regions[id].coast ?? []).length) return; // inland by design
  const m = coast[k]; if (!m.size) { // islet far from any water pixel at this resolution: nearest zone by ring search
    const pts = []; for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) if (rid[y * GW + x] === k) pts.push([x, y]);
    const [cx, cy] = pts[Math.floor(pts.length / 2)]; for (let r = RC; r < 80 && !m.size; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const xx = (cx + dx + GW) % GW, yy = cy + dy; if (yy < 0 || yy >= GH) continue; const l = label[yy * GW + xx]; if (l >= 0) m.set(l, 1); }
  }
  const tot = [...m.values()].reduce((a, b) => a + b, 0), mx = Math.max(...m.values());
  const zs = [...m.entries()].filter(([, n]) => n === mx || (n >= 0.1 * tot && n >= 40)).map(([l]) => l);
  const add = (EXTRAS.coastAdd ?? {})[id] ?? [];
  game.regions[id].coast = [...new Set([...zs.map((l) => ids[l]), ...add])].sort((a, b) => ids.indexOf(a) - ids.indexOf(b));
});
const coastOut = {}; regions.forEach(([id]) => { coastOut[id] = game.regions[id].coast; });
fs.writeFileSync(process.env.GRAPH ?? "/tmp/seagraph.json", JSON.stringify({ sea_zones: ids, sea_links: seaLinks, coast: coastOut, canals: EXTRAS.canals }));
console.log("zones", ids.length, "links", seaLinks.length);
regions.forEach(([id]) => { const o = (JSON.parse(origGame).regions[id].coast ?? []).join(","); console.log("COAST", id, o, "=>", game.regions[id].coast.join(",")); });
