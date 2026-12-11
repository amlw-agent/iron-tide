import raw from "./data/ironTide.json";
import type { PowerId, RegionDef, Team, Toggles, UnitDef, UnitType } from "./types";

export interface FactionDef { name: string; team: Team; order: number; color: string }
export interface Ruleset {
  factions: Record<PowerId, FactionDef>;
  regions: Record<string, RegionDef>;
  seaZones: string[];
  landLinks: [string, string][];
  seaLinks: [string, string][];
  units: Record<UnitType, UnitDef>;
  setupLand: Record<string, Partial<Record<UnitType, number>>>;
  setupSea: Record<string, { owner: PowerId; unit: UnitType; n: number }[]>;
  toggles: Toggles;
  canal: { link: [string, string]; requires_owner_of: string };
}

const r = raw as any;
export const ironTide: Ruleset = {
  factions: r.factions,
  regions: r.regions,
  seaZones: r.sea_zones,
  landLinks: r.land_links,
  seaLinks: r.sea_links,
  units: r.units,
  setupLand: r.setup_land,
  setupSea: r.setup_sea,
  toggles: r.toggles,
  canal: r.canal,
};

export const RULES = ironTide;
export const POWERS: PowerId[] = (Object.keys(RULES.factions) as PowerId[]).sort(
  (a, b) => RULES.factions[a].order - RULES.factions[b].order,
);
export const teamOf = (p: PowerId | "N"): Team | "N" => (p === "N" ? "N" : RULES.factions[p].team);

export const isSea = (id: string) => seaSet.has(id);
const seaSet = new Set(RULES.seaZones);

function build() {
  const land = new Map<string, string[]>();
  const sea = new Map<string, string[]>();
  const coast = new Map<string, string[]>(); // sea -> land regions
  const add = (m: Map<string, string[]>, a: string, b: string) => {
    if (!m.has(a)) m.set(a, []);
    m.get(a)!.push(b);
  };
  for (const [a, b] of RULES.landLinks) { add(land, a, b); add(land, b, a); }
  for (const [a, b] of RULES.seaLinks) { add(sea, a, b); add(sea, b, a); }
  for (const [id, reg] of Object.entries(RULES.regions)) {
    for (const s of reg.coast) { add(coast, s, id); }
  }
  return { land, sea, coast };
}
const adj = build();
export const landNeighbors = (id: string) => adj.land.get(id) ?? [];
export const seaNeighbors = (id: string) => adj.sea.get(id) ?? [];
export const coastRegions = (sea: string) => adj.coast.get(sea) ?? [];
export const regionCoast = (id: string) => RULES.regions[id]?.coast ?? [];
export const ALL_LOCS = [...Object.keys(RULES.regions), ...RULES.seaZones];
