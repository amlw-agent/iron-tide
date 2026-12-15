import { RULES } from "./data";
import type { Breakthrough, GameState, PowerId } from "./types";

export const TECH_NAME: Record<Breakthrough, string> = {
  long_range: "Long-range aircraft", heavy_tanks: "Heavy tanks", radar: "Radar", logistics: "Logistics",
  sonar: "Sonar", fortified_hubs: "Fortified hubs", kamikaze: "Kamikaze sorties",
};


/** Single source for breakthrough wording (web research modal, war report, iOS bridge). */
export const TECH_INFO: Record<Breakthrough, { name: string; text: string; counter: string }> = {
  long_range: { name: "Long-range aircraft", text: "{who} aircraft all gain +1 movement.", counter: "Expect fighters and bombers to strike from one zone further away." },
  heavy_tanks: { name: "Heavy tanks", text: "{who} tanks attack at +1.", counter: "Their tank attacks hit more often, so defend key territories with extra units." },
  radar: { name: "Radar", text: "{who} anti-air guns hit one number higher (5 or less for fixed guns, 4 for mobile).", counter: "Air raids against them cost more aircraft." },
  logistics: { name: "Logistics", text: "{who} land units move +1 inside their own territory.", counter: "Their reinforcements reach the front a turn sooner." },
  sonar: { name: "Improved sonar", text: "{who} destroyers hit submarines at +1, so enemy subs are far easier to sink.", counter: "Submarines are much less safe near their destroyers." },
  fortified_hubs: { name: "Fortified facilities", text: "{who} infantry defend at +1 in territories with an industrial facility.", counter: "Attacking their industrial centres is harder than it looks." },
  kamikaze: { name: "Kamikaze sorties", text: "{who} aircraft may attack even when they can't fly home afterwards (one-way sorties; survivors are lost if they can't land).", counter: "Their aircraft can strike from further than they could fly home." },
};

/** Effect text for a breakthrough; `who` is e.g. "Your" or "Germany's" (capitalised, possessive). */
export function techText(t: Breakthrough, who: string): string { return TECH_INFO[t].text.replace(/\{who\}/g, who); }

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
