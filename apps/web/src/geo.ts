import { makeProjection } from "./data/proj.mjs";
import world from "./data/world.json";
import proj from "./data/projection.json";
import { RULES } from "@game/engine";

export const W = proj.w, H = proj.h;
export { world };

// Same projection the map data was baked with (Miller cylindrical, wrapping east-west; the seam is in the Bering Strait).
const P = makeProjection(proj as never);
export const project = (lon: number, lat: number): [number, number] => P([lon, lat]) as [number, number];

// Sea zones: names + design anchors (lon, lat) live in data/seaanchors.json; scripts/build-sea.mjs bakes
// water-only polygons and label anchors into data/seazones.json.
import seaAnchorData from "./data/seaanchors.json";
import seaZones from "./data/seazones.json";
import { seamFreeEdges } from "./data/seam.mjs";
const SEA = seaAnchorData as unknown as Record<string, [number, number, string]>;
const ZONES = seaZones as unknown as { zones: Record<string, string>; anchors: Record<string, [number, number]> };

export interface Anchor { id: string; x: number; y: number }
// Hand-picked open-water spots (map units) where the computed pole of inaccessibility sits in a bay, archipelago or narrow strait.
const PLACE: Record<string, [number, number]> = {
  caribbean_sea: [530, 478],
};
export const seaAnchors: Anchor[] = Object.keys(SEA).map((id) => { const p = PLACE[id] ?? ZONES.anchors[id]!; return { id, x: p[0], y: p[1] }; });
export const seaName = (id: string) => SEA[id]?.[2] ?? id;

export interface SeaCell extends Anchor { path: string; edge: string }
export function buildSeaCells(): SeaCell[] {
  // `path` fills and hit-tests the zone; `edge` strokes it without the straight cut where a zone meets the seam
  return seaAnchors.map((a) => { const path = ZONES.zones[a.id] ?? ""; return { ...a, path, edge: seamFreeEdges(path, world.w) }; });
}

export interface RegionGeo { id: string; d: string; x: number; y: number; size: number }
export const regionGeo: RegionGeo[] = Object.entries(world.regions as Record<string, { d: string; lx: number; ly: number; size: number }>)
  .filter(([id]) => RULES.regions[id])
  .map(([id, r]) => ({ id, d: r.d, x: r.lx, y: r.ly, size: r.size }));

/** Shared border of each impassable pair, found by matching coastline vertices of the two regions. */
export interface BarrierGeo { id: string; name: string; why: string; a: string; b: string; line: string; marks: [number, number][] }
const nums = (d: string) => [...d.matchAll(/(-?[\d.]+),(-?[\d.]+)/g)].map((m) => [parseFloat(m[1]!), parseFloat(m[2]!)] as [number, number]);
export const barrierGeo: BarrierGeo[] = RULES.impassable.map((imp) => {
  const [a, b] = imp.link;
  const A = nums(regionGeo.find((r) => r.id === a)?.d ?? ""), B = nums(regionGeo.find((r) => r.id === b)?.d ?? "");
  const eps2 = 4.5 * 4.5;
  const near = A.filter((p) => B.some((q) => (p[0] - q[0]) ** 2 + (p[1] - q[1]) ** 2 < eps2));
  let line = "", last: [number, number] | null = null;
  const marks: [number, number][] = [];
  for (const p of near) {
    const gap = last ? Math.hypot(p[0] - last[0], p[1] - last[1]) : 99;
    line += gap < 14 ? `L${p[0]},${p[1]}` : `M${p[0]},${p[1]}`;
    if (!marks.length || marks.every((m) => Math.hypot(m[0] - p[0], m[1] - p[1]) > 9)) marks.push(p);
    last = p;
  }
  return { id: `${a}|${b}`, name: imp.name, why: imp.why, a, b, line, marks };
});
