// A variant is a what-if on the ruleset (starting units, incomes, toggles) tried without editing the game data.
import { RULES } from "@game/engine";
import type { PowerId, Toggles, UnitType } from "@game/engine";

export interface Variant {
  note?: string;
  /** Change in unit count per region, e.g. { "brit_isles": { "infantry": 2 } }. Negative removes. */
  land?: Record<string, Partial<Record<UnitType, number>>>;
  /** Change in ships or carrier aircraft per sea zone. */
  sea?: { zone: string; owner: PowerId; unit: UnitType; add: number }[];
  /** Change in a region's income. */
  income?: Record<string, number>;
  toggles?: Partial<Toggles>;
}

/** Mutates the in-memory ruleset. Call once, before the first game. */
export function applyVariant(v: Variant) {
  for (const [loc, us] of Object.entries(v.land ?? {})) {
    if (!RULES.regions[loc]) throw new Error("variant: unknown region " + loc);
    const here = (RULES.setupLand[loc] ??= {});
    for (const [t, n] of Object.entries(us) as [UnitType, number][]) {
      if (!RULES.units[t]) throw new Error("variant: unknown unit " + t);
      const next = (here[t] ?? 0) + n;
      if (next < 0) throw new Error(`variant: ${loc} has fewer than ${-n} ${t}`);
      here[t] = next;
    }
  }
  for (const c of v.sea ?? []) {
    if (!RULES.seaZones.includes(c.zone)) throw new Error("variant: unknown sea zone " + c.zone);
    const zone = (RULES.setupSea[c.zone] ??= []);
    const g = zone.find((x) => x.owner === c.owner && x.unit === c.unit);
    if (g) g.n += c.add; else zone.push({ owner: c.owner, unit: c.unit, n: c.add });
    if ((g?.n ?? c.add) < 0) throw new Error(`variant: ${c.zone} has too few ${c.unit}`);
  }
  for (const [loc, n] of Object.entries(v.income ?? {})) {
    if (!RULES.regions[loc]) throw new Error("variant: unknown region " + loc);
    RULES.regions[loc]!.income += n;
  }
  Object.assign(RULES.toggles, v.toggles ?? {});
}
