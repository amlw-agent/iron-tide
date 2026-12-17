import { def, unitCost, unitTeam } from "./query";
import type { GameState, PowerId, Unit } from "./types";

/** Land units riding a ship can't fight in a sea battle, so they add no attack or defense (they still count toward cost). */
const fights = (u: Unit) => !(u.loadedOn && def(u.type).dom === "land");

/**
 * Totals for the units listed in a zone's side panel, one line per side
 * (e.g. "Axis · attack 41 · defense 37 · cost 96"). One line without the side name when only one side is present.
 * Attack and defense skip units that can't take part in a battle there (troops aboard transports); cost counts every
 * listed unit, cargo included. Pass the units the player can actually see (hidden submarines are left out by the caller).
 */
export function zonePowerLines(game: GameState, units: Unit[]): string[] {
  const sides = new Map<string, { atk: number; def: number; cost: number }>();
  for (const u of units) {
    const k = u.owner === "N" ? "Neutral" : unitTeam(u);
    const t = sides.get(k) ?? sides.set(k, { atk: 0, def: 0, cost: 0 }).get(k)!;
    const d = def(u.type);
    if (fights(u)) { t.atk += d.atk; t.def += d.def_; }
    t.cost += u.owner === "N" ? d.cost : unitCost(game, u.owner as PowerId, u.type);
  }
  return [...sides].map(([k, t]) => `${sides.size > 1 ? `${k} · ` : "Total "}attack ${t.atk} · defense ${t.def} · cost ${t.cost}`);
}
