// Bakes the compass data the 3D battle scenes use (apps/web/src/data/bearings.json): region centres, sea anchors, and for each
// coastal region the bearing from each of its sea zones to the nearest bit of that region's coast. Run: node apps/web/scripts/build-bearings.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const data = (f) => JSON.parse(readFileSync(join(here, "../src/data", f), "utf8"));
const world = data("world.json"), zones = data("seazones.json"), proj = data("projection.json");
const rules = JSON.parse(readFileSync(join(here, "../../../packages/engine/src/data/ironTide.json"), "utf8"));
const PLACE = { caribbean_sea: [530, 478] };
const W = proj.w;
const r1 = (n) => Math.round(n * 10) / 10;

const regions = {}, seas = {}, land = {};
for (const id of Object.keys(rules.regions)) { const r = world.regions[id]; if (r) regions[id] = [r1(r.lx), r1(r.ly)]; }
for (const id of rules.sea_zones) { const p = PLACE[id] ?? zones.anchors[id]; if (p) seas[id] = [r1(p[0]), r1(p[1])]; }

const verts = (d) => { const out = []; for (const m of d.matchAll(/(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/g)) out.push([+m[1], +m[2]]); return out; };
const wrap = (dx) => (dx > W / 2 ? dx - W : dx < -W / 2 ? dx + W : dx);
for (const [id, def] of Object.entries(rules.regions)) {
  const r = world.regions[id]; if (!r) continue; const vs = verts(r.d);
  for (const sea of def.coast ?? []) {
    const a = seas[sea]; if (!a) continue;
    let best = null, bd = Infinity;
    for (const v of vs) { const dx = wrap(v[0] - a[0]), dy = v[1] - a[1], dd = dx * dx + dy * dy; if (dd < bd) { bd = dd; best = [dx, dy]; } }
    if (!best) continue;
    // compass bearing from the sea anchor to the nearest land of this region (0 = north, 90 = east); map y grows southwards
    const deg = (Math.atan2(best[0], -best[1]) * 180 / Math.PI + 360) % 360;
    (land[id] ??= {})[sea] = Math.round(deg);
  }
}
writeFileSync(join(here, "../src/data/bearings.json"), JSON.stringify({ w: W, regions, seas, land }));
console.log(`bearings.json: ${Object.keys(regions).length} regions, ${Object.keys(seas).length} seas, ${Object.keys(land).length} coastal regions`);
