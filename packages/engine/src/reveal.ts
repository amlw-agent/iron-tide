import { RULES } from "./data";
import type { Breakthrough, GameState, PowerId } from "./types";

export const TECH_NAME: Record<Breakthrough, string> = {
  long_range: "Long-range aircraft", heavy_tanks: "Heavy tanks", radar: "Radar", logistics: "Logistics",
  sonar: "Sonar", fortified_hubs: "Fortified hubs", kamikaze: "Kamikaze sorties",
};

/** Powers other than the developer learn a breakthrough only once it is first put to use. */
export function revealTech(s: GameState, owner: PowerId | "N", tech: Breakthrough, how: string, loc?: string) {
  if (owner === "N" || !s.tech[owner].includes(tech)) return;
  const r = (s.revealed ??= {});
  const list = (r[owner] ??= []);
  if (list.includes(tech)) return;
  list.push(tech);
  const name = RULES.factions[owner].name;
  (s.diary ??= []).push({ round: s.round, power: owner, kind: "intel", text: `${name} revealed a breakthrough: ${TECH_NAME[tech]} (${how}).`, loc });
  s.log.push(`Intelligence: ${name} has ${TECH_NAME[tech]} (${how}).`);
}

/** What `viewer` knows about `owner`'s breakthroughs. The owner always knows all of their own. */
export function knownTech(s: GameState, owner: PowerId, viewer: PowerId): { known: Breakthrough[]; secret: Breakthrough[] } {
  const mine = s.tech[owner] ?? [];
  if (viewer === owner) { const rev = s.revealed?.[owner] ?? []; return { known: mine.filter((t) => rev.includes(t)), secret: mine.filter((t) => !rev.includes(t)) }; }
  const rev = s.revealed?.[owner] ?? [];
  return { known: mine.filter((t) => rev.includes(t)), secret: [] };
}
