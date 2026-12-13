// One-off / idempotent: cut the sea-zone polygons in src/data/seazones.json exactly at the seam. build-sea.mjs does the
// same when it regenerates the file. Usage: node scripts/clip-seazones.mjs
import fs from "node:fs";
import { clipToSeam } from "../src/data/seam.mjs";
const f = new URL("../src/data/seazones.json", import.meta.url);
const j = JSON.parse(fs.readFileSync(f, "utf8"));
const W = JSON.parse(fs.readFileSync(new URL("../src/data/world.json", import.meta.url), "utf8")).w;
for (const id of Object.keys(j.zones)) j.zones[id] = clipToSeam(j.zones[id], W);
fs.writeFileSync(f, JSON.stringify(j));
console.log("clipped", Object.keys(j.zones).length, "zones at x=0 and x=" + W);
