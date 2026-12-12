import { geoNaturalEarth1 } from "d3-geo";
import world from "./data/world.json";
import proj from "./data/projection.json";
import { RULES } from "@game/engine";

export const W = proj.w, H = proj.h;
export { world };

// Same projection the map data was baked with (Natural Earth, rotated so the Pacific is cut at the edge).
const P = geoNaturalEarth1().rotate(proj.rotate as [number, number]).scale(proj.scale).translate(proj.translate as [number, number]);
export const project = (lon: number, lat: number): [number, number] => P([lon, lat]) as [number, number];

// Sea zones: names + design anchors (lon, lat) live in data/seaanchors.json; scripts/build-sea.mjs bakes
// water-only polygons and label anchors into data/seazones.json.
import seaAnchorData from "./data/seaanchors.json";
import seaZones from "./data/seazones.json";
const SEA = seaAnchorData as unknown as Record<string, [number, number, string]>;
const ZONES = seaZones as unknown as { zones: Record<string, string>; anchors: Record<string, [number, number]> };

export interface Anchor { id: string; x: number; y: number }
// Hand-picked open-water spots (map units) where the computed pole of inaccessibility sits in a bay, archipelago or narrow strait.
const PLACE: Record<string, [number, number]> = {
  ne_atl: [815, 232], // between Newfoundland and the British Isles, not the Arctic archipelago
  n_sea: [957, 188],
  nw_atl: [640, 305],
  caribbean_sea: [530, 478],
};
export const seaAnchors: Anchor[] = Object.keys(SEA).map((id) => { const p = PLACE[id] ?? ZONES.anchors[id]!; return { id, x: p[0], y: p[1] }; });
export const seaName = (id: string) => SEA[id]?.[2] ?? id;

export interface SeaCell extends Anchor { path: string }
export function buildSeaCells(): SeaCell[] {
  return seaAnchors.map((a) => ({ ...a, path: ZONES.zones[a.id] ?? "" }));
}

export interface RegionGeo { id: string; d: string; x: number; y: number; size: number }
export const regionGeo: RegionGeo[] = Object.entries(world.regions as Record<string, { d: string; lx: number; ly: number; size: number }>)
  .filter(([id]) => RULES.regions[id])
  .map(([id, r]) => ({ id, d: r.d, x: r.lx, y: r.ly, size: r.size }));
