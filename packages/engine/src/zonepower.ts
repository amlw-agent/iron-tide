import { def, unitTeam } from "./query";
import type { Unit } from "./types";

/**
 * Total attack and defense of the units listed in a zone's side panel, one line per side
 * (e.g. "Axis · attack 41 · defense 37"). One line without the side name when only one side is present.
 * Pass the units the player can actually see (hidden submarines are left out by the caller).
 */
export function zonePowerLines(units: Unit[]): string[] {
  const sides = new Map<string, { atk: number; def: number }>();
  for (const u of units) {
    const k = u.owner === "N" ? "Neutral" : unitTeam(u);
    const t = sides.get(k) ?? sides.set(k, { atk: 0, def: 0 }).get(k)!;
    const d = def(u.type);
    t.atk += d.atk; t.def += d.def_;
  }
  return [...sides].map(([k, t]) => `${sides.size > 1 ? `${k} · ` : "Total "}attack ${t.atk} · defense ${t.def}`);
}
