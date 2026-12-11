import { Delaunay } from "d3-delaunay";
import { geoNaturalEarth1 } from "d3-geo";
import world from "./data/world.json";
import proj from "./data/projection.json";
import { RULES } from "@game/engine";

export const W = proj.w, H = proj.h;
export { world };

// Same projection the map data was baked with (Natural Earth, rotated so the Pacific is cut at the edge).
const P = geoNaturalEarth1().rotate(proj.rotate as [number, number]).scale(proj.scale).translate(proj.translate as [number, number]);
export const project = (lon: number, lat: number): [number, number] => P([lon, lat]) as [number, number];

// Sea-zone anchors (lon, lat) and display names.
const SEA: Record<string, [number, number, string]> = {
  arctic: [40, 76, "Arctic Ocean"], ne_atl: [-28, 58, "North Atlantic"], nw_atl: [-52, 44, "Western Atlantic"],
  n_sea: [3, 58.5, "North Sea"], baltic: [19.5, 58.6, "Baltic"], c_atl: [-33, 27, "Central Atlantic"],
  caribbean_sea: [-76, 15, "Caribbean Sea"], s_atl_w: [-30, -22, "South Atlantic West"], s_atl_e: [2, -14, "Gulf of Guinea"],
  med_w: [4, 38, "Western Mediterranean"], med_e: [24, 34, "Eastern Mediterranean"], black: [34, 43.2, "Black Sea"],
  cape: [20, -44, "Southern Ocean"], indian_w: [58, -8, "Western Indian Ocean"], arabian: [64, 14, "Arabian Sea"],
  indian_e: [90, -12, "Eastern Indian Ocean"], bengal: [88, 11, "Bay of Bengal"], s_china: [113, 12, "South China Sea"],
  e_china: [127, 29, "East China Sea"], japan_sea: [134, 43, "Sea of Japan"], nw_pac: [152, 29, "Philippine Sea"],
  n_pac: [172, 52, "North Pacific"], c_pac: [-178, 18, "Central Pacific"], e_pac: [-136, 26, "Eastern Pacific"],
  s_pac_w: [172, -20, "Coral Sea South"], s_pac_e: [-120, -20, "South Pacific"], coral: [150, -16, "Coral Sea"],
  tasman: [160, -38, "Tasman Sea"],
};

export interface Anchor { id: string; x: number; y: number }
export const seaAnchors: Anchor[] = Object.entries(SEA).map(([id, [lon, lat]]) => { const [x, y] = project(lon, lat); return { id, x, y }; });
export const seaName = (id: string) => SEA[id]?.[2] ?? id;

export interface SeaCell extends Anchor { path: string }
export function buildSeaCells(): SeaCell[] {
  const del = Delaunay.from(seaAnchors.map((a) => [a.x, a.y] as [number, number]));
  const vor = del.voronoi([0, 0, W, H]);
  return seaAnchors.map((a, i) => {
    const poly = vor.cellPolygon(i);
    return { ...a, path: poly ? "M" + poly.map((p) => p.map((v) => v.toFixed(1)).join(",")).join("L") + "Z" : "" };
  });
}

export interface RegionGeo { id: string; d: string; x: number; y: number; size: number }
export const regionGeo: RegionGeo[] = Object.entries(world.regions as Record<string, { d: string; lx: number; ly: number; size: number }>)
  .filter(([id]) => RULES.regions[id])
  .map(([id, r]) => ({ id, d: r.d, x: r.lx, y: r.ly, size: r.size }));
