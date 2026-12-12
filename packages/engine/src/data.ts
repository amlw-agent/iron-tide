import raw from "./data/ironTide.json";
import type { PowerId, RegionDef, Team, Toggles, UnitDef, UnitType } from "./types";

export interface FactionDef { name: string; team: Team; order: number; color: string }
export interface CanalDef { id: string; name: string; toggle: "panama_canal" | "suez_canal"; link: [string, string]; requires_owner_of: string }
export interface ImpassableDef { link: [string, string]; name: string; why: string }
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
  canals: CanalDef[];
  impassable: ImpassableDef[];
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
  canals: r.canals,
  impassable: r.impassable ?? [],
};

export const RULES = ironTide;
export const POWERS: PowerId[] = (Object.keys(RULES.factions) as PowerId[]).sort(
  (a, b) => RULES.factions[a].order - RULES.factions[b].order,
);
export const teamOf = (p: PowerId | "N"): Team | "N" => (p === "N" ? "N" : RULES.factions[p].team);

export const isSea = (id: string) => seaSet.has(id);
const seaSet = new Set(RULES.seaZones);

const linkKey = (a: string, b: string) => (a < b ? `${a}|${b}` : `${b}|${a}`);
const blockedKeys = new Set(RULES.impassable.map((x) => linkKey(x.link[0], x.link[1])));
/** Is this land border closed to armies (mountains, desert, jungle)? Aircraft and ships ignore it. */
export const isImpassable = (a: string, b: string) => blockedKeys.has(linkKey(a, b));
function build() {
  const land = new Map<string, string[]>();
  const landAll = new Map<string, string[]>();
  const sea = new Map<string, string[]>();
  const coast = new Map<string, string[]>(); // sea -> land regions
  const add = (m: Map<string, string[]>, a: string, b: string) => {
    if (!m.has(a)) m.set(a, []);
    m.get(a)!.push(b);
  };
  for (const [a, b] of RULES.landLinks) {
    add(landAll, a, b); add(landAll, b, a);
    if (blockedKeys.has(linkKey(a, b))) continue;
    add(land, a, b); add(land, b, a);
  }
  for (const [a, b] of RULES.seaLinks) { add(sea, a, b); add(sea, b, a); }
  for (const [id, reg] of Object.entries(RULES.regions)) {
    for (const s of reg.coast) { add(coast, s, id); }
  }
  return { land, landAll, sea, coast };
}
const adj = build();
/** Neighbours reachable on foot (impassable borders removed). */
export const landNeighbors = (id: string) => adj.land.get(id) ?? [];
/** Every bordering region, including across impassable terrain (for air movement and display). */
export const landNeighborsAll = (id: string) => adj.landAll.get(id) ?? [];
export const seaNeighbors = (id: string) => adj.sea.get(id) ?? [];
export const coastRegions = (sea: string) => adj.coast.get(sea) ?? [];
export const regionCoast = (id: string) => RULES.regions[id]?.coast ?? [];
export const ALL_LOCS = [...Object.keys(RULES.regions), ...RULES.seaZones];

export const SEA_NAMES: Record<string, string> = {
  arctic: "Arctic Ocean", ne_atl: "North Atlantic", nw_atl: "Western Atlantic", n_sea: "North Sea", baltic: "Baltic", c_atl: "Central Atlantic",
  caribbean_sea: "Caribbean Sea", s_atl_w: "South Atlantic West", s_atl_e: "Gulf of Guinea", med_w: "Western Mediterranean", med_e: "Eastern Mediterranean",
  black: "Black Sea", cape: "Southern Ocean", indian_w: "Western Indian Ocean", arabian: "Arabian Sea", indian_e: "Eastern Indian Ocean", bengal: "Bay of Bengal",
  s_china: "South China Sea", e_china: "East China Sea", japan_sea: "Sea of Japan", nw_pac: "Philippine Sea", n_pac: "North Pacific", c_pac: "Central Pacific",
  e_pac: "Eastern Pacific", s_pac_w: "Coral Sea South", s_pac_e: "South Pacific", coral: "Coral Sea", tasman: "Tasman Sea",
};
