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
const browser = await chromium.launch(); const page = await browser.newPage();
const raster = await page.evaluate(({ GW, GH, S, land, regs }) => {
  const c = document.createElement("canvas"); c.width = GW; c.height = GH; const g = c.getContext("2d", { willReadFrequently: true });
  g.scale(S, S); g.fillStyle = "#000"; g.fill(new Path2D(land));
  const m = g.getImageData(0, 0, GW, GH).data; const land_ = new Uint8Array(GW * GH); for (let i = 0; i < land_.length; i++) land_[i] = m[i * 4 + 3] > 40 ? 1 : 0;
  const rid = new Int16Array(GW * GH).fill(-1);
  regs.forEach(([id, d], k) => { g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, GW, GH); g.scale(S, S); g.fill(new Path2D(d)); const q = g.getImageData(0, 0, GW, GH).data; for (let i = 0; i < rid.length; i++) if (q[i * 4 + 3] > 40) rid[i] = k; });
  return { land: Array.from(land_), rid: Array.from(rid) };
}, { GW, GH, S, land: world.land + regions.map(([, r]) => r.d).join(""), regs: regions.map(([id, r]) => [id, r.d]) });
await browser.close();
console.log("rasterised");
const land = Uint8Array.from(raster.land), rid = Int16Array.from(raster.rid);
const N = GW * GH, water = (i) => !land[i];

// 2. anchors (snap to water)
const ids = Object.keys(SEA);
const anchor = ids.map((id) => { const [x, y] = P([SEA[id][0], SEA[id][1]]); return [Math.round(x * S), Math.round(y * S)]; });
const nearestWater = ([x, y]) => { for (let r = 0; r < 60; r++) for (let dy = -r; dy <= r; dy++) for (let dx = -r; dx <= r; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < GW && yy < GH && water(yy * GW + xx)) return [xx, yy]; } return [x, y]; };
const snapped = anchor.map((a, k) => { const w = nearestWater(a); if (w[0] !== a[0] || w[1] !== a[1]) console.log("anchor on land, snapped:", ids[k]); return w; });

// 3. geodesic labelling (Dijkstra over water, 8-neighbour)
const label = new Int8Array(N).fill(-1), dist = new Int32Array(N).fill(1e9);
const heap = []; const push = (d, i) => { heap.push([d, i]); let k = heap.length - 1; while (k) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; } };
const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let k = 0; for (;;) { let l = 2 * k + 1, r = l + 1, m = k; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === k) break; [heap[m], heap[k]] = [heap[k], heap[m]]; k = m; } } return top; };
snapped.forEach(([x, y], k) => { const i = y * GW + x; dist[i] = 0; label[i] = k; push(0, i); });
const nb = [[1, 0, 10], [-1, 0, 10], [0, 1, 10], [0, -1, 10], [1, 1, 14], [-1, 1, 14], [1, -1, 14], [-1, -1, 14]];
while (heap.length) { const [d, i] = pop(); if (d > dist[i]) continue; const x = i % GW, y = (i / GW) | 0;
  for (const [dx, dy, w] of nb) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= GW || yy >= GH) continue; const j = yy * GW + xx; if (!water(j)) continue; const nd = d + w; if (nd < dist[j]) { dist[j] = nd; label[j] = label[i]; push(nd, j); } } }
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
