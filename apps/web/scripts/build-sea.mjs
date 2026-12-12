// Builds src/data/seazones.json: every sea zone as a water-only polygon.
// Water pixels are labelled by geodesic (over-water) distance to each zone's anchor, so a zone can never
// leap across a continent; labels are then vectorised with d3-contour. Needs a Chromium for rasterising.
// Usage: node scripts/build-sea.mjs   (also prints an audit of sea links and region coasts)
import fs from "node:fs";
import { createRequire } from "node:module";
import { contours } from "d3-contour";
import { geoNaturalEarth1 } from "d3-geo";
import polylabel from "polylabel";
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PW ?? "/opt/node22/lib/node_modules/playwright");

const rd = (f) => JSON.parse(fs.readFileSync(new URL(f, import.meta.url), "utf8"));
const world = rd("../src/data/world.json"), proj = rd("../src/data/projection.json"), SEA = rd("../src/data/seaanchors.json");
const game = rd("../../../packages/engine/src/data/ironTide.json");
const S = 0.5, GW = Math.round(world.w * S), GH = Math.round(world.h * S);
const P = geoNaturalEarth1().rotate(proj.rotate).scale(proj.scale).translate(proj.translate);

// 1. land raster (all land: game regions + unassigned land), plus per-region ids
const regions = Object.entries(world.regions).filter(([id]) => game.regions[id]);
const cacheF = "/tmp/sea-raster.json";
let raster;
if (fs.existsSync(cacheF) && !process.env.NOCACHE) raster = JSON.parse(fs.readFileSync(cacheF, "utf8"));
else {
const browser = await chromium.launch(); const page = await browser.newPage();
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
  while (heap.length) { const [d, i] = pop(); if (d > dist[i]) continue; const x = i % gw, y = (i / gw) | 0;
    for (const [dx, dy, w] of nb) { let xx = x + dx; const yy = y + dy; if (yy < 0 || yy >= gh) continue; if (xx < 0) xx += gw; else if (xx >= gw) xx -= gw; const j = yy * gw + xx; if (!wat(j)) continue; const nd = d + w; if (nd < dist[j]) { dist[j] = nd; lab[j] = lab[i]; push(nd, j); } } }
  return { lab, snapped };
}
// coast requirements from the rules: each region must touch every zone its `coast` names (within ~6 map units)
const regIdx = regions.map(([id]) => id);
function coastMissing(lab, rids, gw, gh, sc) {
  const R = Math.max(1, Math.round(6 * sc)), have = regIdx.map(() => new Set());
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) { const r = rids[y * gw + x]; if (r < 0) continue;
    for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { let xx = x + dx; const yy = y + dy; if (yy < 0 || yy >= gh) continue; if (xx < 0) xx += gw; else if (xx >= gw) xx -= gw; const l = lab[yy * gw + xx]; if (l >= 0) have[r].add(ids[l]); } }
  const miss = []; regIdx.forEach((id, k) => { for (const z of game.regions[id].coast ?? []) if (!have[k].has(z)) miss.push([id, z]); });
  return miss;
}
const STRAITS = new Set(["n_sea-baltic", "c_atl-med_w", "med_e-black"]); // pass through channels too narrow to resolve
function linkMissing(lab, gw, gh) {
  const t = new Set();
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) { const a = lab[y * gw + x]; if (a < 0) continue; for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]]) { let xx = x + dx; const yy = y + dy; if (yy < 0 || yy >= gh) continue; if (xx >= gw) xx -= gw; const b = lab[yy * gw + xx]; if (b >= 0 && b !== a) t.add(Math.min(a, b) + "," + Math.max(a, b)); } }
  return game.sea_links.filter(([a, b]) => !STRAITS.has(a + "-" + b) && !t.has(Math.min(ids.indexOf(a), ids.indexOf(b)) + "," + Math.max(ids.indexOf(a), ids.indexOf(b))));
}
if (process.env.OPT) {
  const f = Number(process.env.F ?? 2), gw = Math.floor(GW / f), gh = Math.floor(GH / f), sc = S / f;
  const L2 = new Uint8Array(gw * gh), R2 = new Int16Array(gw * gh);
  for (let y = 0; y < gh; y++) for (let x = 0; x < gw; x++) { L2[y * gw + x] = land[y * f * GW + x * f]; R2[y * gw + x] = rid[(y * f) * GW + x * f]; }
  const score = (T) => { const g = geodesic(L2, gw, gh, sc, T); const m = coastMissing(g.lab, R2, gw, gh, sc).concat(linkMissing(g.lab, gw, gh).map((l) => l)); let pen = 0; for (const id of ids) { const t = T[id]; if (t) pen += (Math.abs(t.dx) + Math.abs(t.dy)) * 0.02 + Math.abs(t.w) * 0.01; } const cnt = new Map(); for (let i = 0; i < g.lab.length; i++) if (g.lab[i] >= 0) cnt.set(g.lab[i], (cnt.get(g.lab[i]) ?? 0) + 1); const tiny = ids.filter((_, k) => (cnt.get(k) ?? 0) < 400 * (S / sc) * 0 + 150).length; return { s: m.length * 10 + pen + tiny * 50, m }; };
  let best = score(tune); console.log("start missing:", best.m.length);
  let seed = 12345; const rnd = () => (seed = (seed * 1664525 + 1013904223) % 4294967296) / 4294967296;
  const iters = Number(process.env.OPT);
  for (let it = 0; it < iters; it++) {
    // focus perturbations on zones named in missing pairs
    const zs = best.m.length ? best.m.map(([, z]) => z) : ids; const z = zs[Math.floor(rnd() * zs.length)];
    const T = JSON.parse(JSON.stringify(tune)); const t = T[z] ?? (T[z] = { dx: 0, dy: 0, w: 0 });
    const r = rnd(); if (r < 0.5) { t.dx += (rnd() - 0.5) * 80; t.dy += (rnd() - 0.5) * 80; } else t.w += (rnd() - 0.4) * 120;
    const sc2 = score(T); if (sc2.s <= best.s) { best = sc2; tune = T; if (it % 10 === 0) console.log(it, "missing", best.m.length, "score", best.s.toFixed(1)); }
  }
  fs.writeFileSync(tuneF, JSON.stringify(tune, (k, v) => typeof v === "number" ? Math.round(v * 10) / 10 : v, 1));
  console.log("best missing:", best.m.length, best.m.map((m) => m.join(":")).join(" "));
}
const geo = geodesic(land, GW, GH, S, tune);
const label = geo.lab, snapped = geo.snapped;
// 2b. corridors: any island/coast the rules attach to a zone the labelling didn't reach gets a narrow sea lane of that zone
{
  const miss = coastMissing(label, rid, GW, GH, S); console.log("missing before corridors:", miss.length, miss.map((m) => m.join(":")).join(" "));
  const R = Math.round(6 * S);
  for (const [rId, z] of miss) {
    const zk = ids.indexOf(z), rk = regIdx.indexOf(rId);
    const d = new Int32Array(N).fill(1e9), par = new Int32Array(N).fill(-1), q = [];
    for (let i = 0; i < N; i++) if (label[i] === zk) { d[i] = 0; q.push([0, i]); }
    q.sort((a, b) => a[0] - b[0]);
    // simple Dijkstra with a bucket queue (costs are 10/14)
    const buckets = new Map(); const add = (c, i) => { (buckets.get(c) ?? buckets.set(c, []).get(c)).push(i); };
    q.forEach(([c, i]) => add(c, i)); let cur = 0, maxc = 0;
    while (cur <= 4000) { const b = buckets.get(cur); if (!b) { cur++; continue; } buckets.delete(cur);
      for (const i of b) { if (d[i] < cur) continue; const x = i % GW, y = (i / GW) | 0; for (const [dx, dy, w] of nb) { let xx = x + dx; const yy = y + dy; if (yy < 0 || yy >= GH) continue; if (xx < 0) xx += GW; else if (xx >= GW) xx -= GW; const j = yy * GW + xx; if (land[j]) continue; const nd = cur + w; if (nd < d[j]) { d[j] = nd; par[j] = i; add(nd, j); } } } cur++; }
    // water pixel near the region with smallest distance to zone z
    let bi = -1, bd = 1e9;
    for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) { if (rid[y * GW + x] !== rk) continue; for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { let xx = x + dx; const yy = y + dy; if (yy < 0 || yy >= GH) continue; if (xx < 0) xx += GW; else if (xx >= GW) xx -= GW; const j = yy * GW + xx; if (!land[j] && d[j] < bd) { bd = d[j]; bi = j; } } }
    if (bi < 0 || bd >= 1e9) { console.log("no corridor possible for", rId, z); continue; }
    let i = bi, steps = 0; const W2 = 2;
    while (i >= 0 && label[i] !== zk) { const x = i % GW, y = (i / GW) | 0; for (let dy = -W2; dy <= W2; dy++) for (let dx = -W2; dx <= W2; dx++) { let xx = x + dx; const yy = y + dy; if (yy < 0 || yy >= GH) continue; if (xx < 0) xx += GW; else if (xx >= GW) xx -= GW; const j = yy * GW + xx; if (!land[j] && dx * dx + dy * dy <= W2 * W2 + 1) label[j] = zk; } i = par[i]; steps++; }
    // and a small pool of the zone around the island coast
    for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) { if (rid[y * GW + x] !== rk) continue; for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) { let xx = x + dx; const yy = y + dy; if (yy < 0 || yy >= GH) continue; if (xx < 0) xx += GW; else if (xx >= GW) xx -= GW; const j = yy * GW + xx; if (!land[j] && (label[j] === label[bi] || label[j] === zk || true) && dx * dx + dy * dy <= 4 && d[j] < 1e9) label[j] = zk; } }
    console.log("corridor", rId, "->", z, "length px", steps);
  }
}
// 2c. sea lanes: links the rules declare must be sailable, so zones that ended up separated get a narrow shared lane
{
  for (const [za, zb] of linkMissing(label, GW, GH)) {
    const ka = ids.indexOf(za), kb = ids.indexOf(zb);
    const d = new Int32Array(N).fill(1e9), par = new Int32Array(N).fill(-1); const buckets = new Map(); const add = (c, i) => { (buckets.get(c) ?? buckets.set(c, []).get(c)).push(i); };
    for (let i = 0; i < N; i++) if (label[i] === kb) { d[i] = 0; add(0, i); }
    let cur = 0; while (cur <= 6000) { const b = buckets.get(cur); if (!b) { cur++; continue; } buckets.delete(cur);
      for (const i of b) { if (d[i] < cur) continue; const x = i % GW, y = (i / GW) | 0; for (const [dx, dy, w] of nb) { let xx = x + dx; const yy = y + dy; if (yy < 0 || yy >= GH) continue; if (xx < 0) xx += GW; else if (xx >= GW) xx -= GW; const j = yy * GW + xx; if (land[j]) continue; const nd = cur + w; if (nd < d[j]) { d[j] = nd; par[j] = i; add(nd, j); } } } cur++; }
    let bi = -1, bd = 1e9; for (let i = 0; i < N; i++) if (label[i] === ka && d[i] < bd) { bd = d[i]; bi = i; }
    if (bi < 0) { console.log("no lane possible for", za, zb); continue; }
    const path = []; for (let i = bi; i >= 0 && label[i] !== kb; i = par[i]) path.push(i);
    const W2 = 2; path.forEach((i, n) => { const k = n < path.length / 2 ? ka : kb; const x = i % GW, y = (i / GW) | 0; for (let dy = -W2; dy <= W2; dy++) for (let dx = -W2; dx <= W2; dx++) { let xx = x + dx; const yy = y + dy; if (yy < 0 || yy >= GH) continue; if (xx < 0) xx += GW; else if (xx >= GW) xx -= GW; const j = yy * GW + xx; if (!land[j] && dx * dx + dy * dy <= W2 * W2 + 1) label[j] = k; } });
    console.log("lane", za, "-", zb, "length px", path.length);
  }
}
const orphan = []; for (let i = 0; i < N; i++) if (water(i) && label[i] < 0) orphan.push(i);
console.log("water pixels unreachable from any anchor:", orphan.length);
console.log("labelled");
// 4. extend labels 5px under the coast so zone edges tuck beneath land
const ext = Int8Array.from(label); const eq = []; for (let i = 0; i < N; i++) if (label[i] >= 0) eq.push(i);
let front = eq; for (let step = 0; step < 5; step++) { const nf = []; for (const i of front) { const x = i % GW, y = (i / GW) | 0; for (const [dx, dy] of nb) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= GW || yy >= GH) continue; const j = yy * GW + xx; if (ext[j] < 0 && land[j]) { ext[j] = ext[i]; nf.push(j); } } } front = nf; }

console.log("extended");
// 5. vectorise
const blur = (a) => { const o = new Float32Array(N); for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) { let s = 0, c = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= GW || yy >= GH) continue; s += a[yy * GW + xx]; c++; } o[y * GW + x] = s / c; } return o; };
const out = {}; const anchorsOut = {};
ids.forEach((id, k) => {
  let ind = new Float32Array(N); for (let i = 0; i < N; i++) ind[i] = ext[i] === k ? 1 : 0;
  ind = blur(ind);
  const mp = contours().size([GW, GH]).thresholds([0.5])(ind)[0];
  const f = 1 / S, r1 = (v) => Math.round(v * f * 10) / 10;
  let d = ""; for (const poly of mp.coordinates) for (const ring of poly) d += "M" + ring.map(([x, y]) => `${r1(x)},${r1(y)}`).join("L") + "Z";
  out[id] = d; console.log("contour", id, mp.coordinates.length, d.length);
  // label anchor: pole of inaccessibility of the largest polygon, in map units
  let best = null, ba = 0; for (const poly of mp.coordinates) { const ar = Math.abs(poly[0].reduce((s, p, i, a) => s + (a[(i + 1) % a.length][0] - p[0]) * (a[(i + 1) % a.length][1] + p[1]), 0)); if (ar > ba) { ba = ar; best = poly; } }
  const pl = best ? polylabel(best.map((ring) => ring.map(([x, y]) => [x * f, y * f])), 1.5) : snapped[k].map((v) => v * f);
  anchorsOut[id] = [Math.round(pl[0] * 10) / 10, Math.round(pl[1] * 10) / 10];
});
fs.writeFileSync(new URL("../src/data/seazones.json", import.meta.url), JSON.stringify({ zones: out, anchors: anchorsOut }));
console.log("wrote seazones.json", (JSON.stringify(out).length / 1024).toFixed(0) + "KB");

// 6. audit: which zones actually touch each other / each region
const touch = new Set(); for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) { const i = y * GW + x, a = label[i]; if (a < 0) continue; for (const [dx, dy] of [[1, 0], [0, 1], [1, 1], [1, -1]]) { const xx = x + dx, yy = y + dy; if (xx >= GW || yy < 0 || yy >= GH) continue; const b = label[yy * GW + xx]; if (b >= 0 && b !== a) touch.add([Math.min(a, b), Math.max(a, b)].join()); } }
const key = (a, b) => [Math.min(ids.indexOf(a), ids.indexOf(b)), Math.max(ids.indexOf(a), ids.indexOf(b))].join();
const links = new Set(game.sea_links.map(([a, b]) => key(a, b)));
console.log("LINKS IN RULES BUT NOT TOUCHING:", game.sea_links.filter(([a, b]) => !touch.has(key(a, b))).map((l) => l.join("-")).join("  "));
console.log("TOUCHING BUT NOT LINKED:", [...touch].filter((t) => !links.has(t)).map((t) => t.split(",").map((n) => ids[n]).join("-")).join("  "));
const coast = regions.map(() => new Set());
for (let y = 0; y < GH; y++) for (let x = 0; x < GW; x++) { const i = y * GW + x; const r = rid[i]; if (r < 0) continue; for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= GW || yy >= GH) continue; const l = label[yy * GW + xx]; if (l >= 0) coast[r].add(ids[l]); } }
regions.forEach(([id], k) => { const want = game.regions[id].coast ?? []; const miss = want.filter((z) => !coast[k].has(z)), extra = [...coast[k]].filter((z) => !want.includes(z)); if (miss.length || extra.length) console.log("COAST", id, "rules-only:", miss.join(",") || "-", "map-only:", extra.join(",") || "-"); });
