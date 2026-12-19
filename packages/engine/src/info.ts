import type { PowerId, Toggles } from "./types";

/** Plain-language help for every optional rule on the new-game screen. One source for web and iOS. */
export type OptionKey = "research" | "power_abilities" | "loot" | "neutral_penalty" | "panama_canal" | "suez_canal" | "impassable_borders" | "arctic_winter";

export const OPTION_INFO: { key: OptionKey; label: string; text: string }[] = [
  { key: "research", label: "Research breakthroughs", text: "Spend credits each turn to roll for a permanent breakthrough, such as heavy tanks or radar. A breakthrough stays secret until its owner first uses it in play." },
  { key: "power_abilities", label: "Power abilities", text: "Each power gets one national edge, such as Russia's mass levy or Japan's carrier air groups. The new-game screen and the war report list them." },
  { key: "loot", label: "Facility loot", text: "Capturing an industrial facility also seizes half of the previous owner's credits." },
  { key: "neutral_penalty", label: "Neutral attack penalty", text: "Attacking a neutral territory costs up to 3 credits, and the neutral territories next to it send reinforcements to defend." },
  { key: "panama_canal", label: "Panama canal", text: "Ships may pass between the Caribbean and the Pacific, but only for the team that owns Central America." },
  { key: "suez_canal", label: "Suez canal", text: "Ships may pass between the Mediterranean and the Red Sea, but only for the team that owns Egypt." },
  { key: "impassable_borders", label: "Impassable terrain", text: "Mountain ranges, deserts and jungles that armies cannot cross on foot (the Himalaya, the Sahara and others). Aircraft and ships are not blocked. Turn it off to open every land border." },
  { key: "arctic_winter", label: "Arctic winter ice", text: "Every fourth round is winter, and the Arctic seas freeze: ships cannot sail into them. Ships already there cannot attack, but still defend against aircraft, who hit them more easily. Each ice sea drains to one open sea (Barents and Kara to the Norwegian Sea, East Siberian to the Bering Sea, Canadian Arctic to the Labrador Sea): iced ships may only sail out there, one step, and are lost to the ice if they stay. If an enemy holds that exit they fight normally. Aircraft are unaffected." },
];

/** The capital-city rule, in plain words. One source for the rulebook, the setup screens and the bridge. */
export const CAPITAL_RULE = {
  title: "Capital cities",
  text: "Every power has a capital: Washington, D.C. (Eastern United States), London (United Kingdom), Berlin (Germany), Moscow and Tokyo. While an enemy holds a power's capital, that power collects only half of its territory income, rounded down. When its allies liberate one of its territories while its capital is lost (even if the power was wiped out), 2 infantry of the original owner rise there and bring it back into play. It stays at half income until it retakes its capital.",
};

/** What each power's national ability does (active only when the Power abilities option is on). */
export const POWER_ABILITIES: Record<PowerId, { name: string; text: string }> = {
  G: { name: "Blitzkrieg", text: "In the first round of an attack, German tanks that start from German-owned land hit at 7 instead of 6." },
  J: { name: "Carrier air groups", text: "Japanese carriers hold 3 fighters instead of 2, and Japanese aircraft hit at +1 in sea battles." },
  B: { name: "Imperial shipping", text: "Transports cost 5 instead of 7. Once per turn, in the support move, one UK land unit may sail between two coastal UK territories, however far apart." },
  A: { name: "Arsenal of democracy", text: "US income grows by 1 each round after the first, up to +6. Each US turn the US pays Lend-Lease out of that growth, up to 4 credits: 1 to the UK while the North Atlantic is clear of German submarines, and 1 to Russia for each open route (Arctic convoys, Persian corridor once the Allies hold Iran, Pacific route). Industrial facilities in US territories can also build 2 more units each turn, and research costs 4 credits instead of 5." },
  R: { name: "Mass levy, scorched earth and Russian Winter", text: "At the start of each Russian turn, every facility Russia holds raises a free infantry. A Russian territory captured by an enemy pays no income to its captor. In winter rounds (every fourth round) Russian defenders in Russian-held land territories hit 1 higher, so infantry defend at 5." },
};

export const optionInfo = (key: keyof Toggles) => OPTION_INFO.find((o) => o.key === key);

/** The move-phase coach shown in the side panel: three steps with the current one lit, and what the map highlights mean.
 * One source of wording for web and iOS (the map colours are the same on both: white selected, green sources, orange dashed
 * destinations with their move cost). UI text only: no rule is decided here. */
export interface MoveHint { title: string; step: 1 | 2 | 3; steps: string[]; legend: { kind: "sel" | "src" | "tgt"; text: string }[]; note: string }
export function moveHint(o: { phase: "combat_move" | "noncombat"; selected: boolean; canMoveHere: boolean; picked: number; planning: boolean; verb: "Click" | "Tap";
  /** Name of the place the picked units stand in: step 1 then reads "Selected 9 units in Manchuria" (the selected place may be the destination). */
  source?: string | null }): MoveHint {
  const attack = o.phase === "combat_move";
  const step = o.picked > 0 ? 3 : o.canMoveHere ? 2 : 1;
  const legend: MoveHint["legend"] = [{ kind: "sel", text: "White outline: the place you selected" }];
  if (o.picked > 0) {
    legend.push({ kind: "src", text: "Green outline: where your picked units are" });
    legend.push({ kind: "tgt", text: "Orange dashed: where the picked units can go (the small number is the moves it costs)" });
  }
  return {
    title: `${attack ? "Attack moves" : "Support moves"}: how to move`,
    step,
    steps: [
      o.picked > 0 && o.source ? `Selected ${o.picked} unit${o.picked === 1 ? "" : "s"} in ${o.source}`
        : o.picked === 0 && o.selected && !o.canMoveHere ? "Nothing of yours can move from here: select another territory or sea zone with your units" : "Select a territory or sea zone with your units",
      `Choose units: + on a row, or Select all`,
      o.planning ? "Check the odds, then Confirm attack or Cancel" : `${o.verb} a highlighted destination on the map`,
    ],
    legend,
    note: attack
      ? "Moving into an enemy territory, or a sea zone with enemy ships, is an attack: you see the odds before you confirm, and can cancel."
      : "Support moves never start a fight. Aircraft must end where they can land (a red ✈! marks one that can't).",
  };
}
