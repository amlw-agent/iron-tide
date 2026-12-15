import { FACILITY_COST, OPTION_INFO, POWERS, POWER_ABILITIES, RULES, SEA_NAMES, TECH_INFO, teamOf } from "@game/engine";
import type { Breakthrough, UnitType } from "@game/engine";
import type { Block, Chapter, Rulebook } from "./types";

const p = (text: string): Block => ({ k: "p", text });
const list = (...items: string[]): Block => ({ k: "list", items });
const tip = (text: string): Block => ({ k: "note", tone: "tip", text });
const warn = (text: string): Block => ({ k: "note", tone: "warn", text });
const nm = (id: string) => RULES.regions[id]?.name ?? id;
const unitName = (t: string) => t === "aa_gun" ? "Anti Air Gun" : t === "mobile_aa_gun" ? "Mobile Anti Air Gun" : t === "carrier" ? "Aircraft carrier" : t[0]!.toUpperCase() + t.slice(1);
const T = RULES.toggles;

/** What each unit does beyond its numbers. Stats and costs in the table come from the engine. */
const UNIT_NOTES: Record<UnitType, string> = {
  infantry: "Cheap and sturdy on defence. Pairs with artillery.",
  artillery: "Gives one infantry in the same attack +2 attack (one artillery supports one infantry).",
  tank: "Two hit points. May blitz: pass through an empty enemy territory and capture it on the way.",
  aa_gun: "Defence only. Before combat it fires one shot at each attacking aircraft (hits on 4 or less), and it shoots at bombers raiding its territory. It can never move into enemy or neutral ground.",
  mobile_aa_gun: "A lighter gun that can go with an assault. Before combat it fires one shot at each enemy aircraft in the battle (hits on 3 or less), and it defends a territory the same way. Does not attack.",
  fighter: "Must end every turn in a friendly territory or on a carrier with a free slot.",
  bomber: "Can bomb an industrial facility instead of fighting. Must land at the end of the turn.",
  submarine: "Fires first, before the other side rolls, unless a destroyer is present. Cannot hit aircraft.",
  destroyer: "Cancels submarine first strike. Its side's aircraft can hit submarines.",
  cruiser: "Shells one defender when troops land from the sea.",
  carrier: "Carries 2 aircraft. Cannot attack. Aircraft on a sunk carrier are lost.",
  battleship: "Two hit points, healed at the start of its owner's turn. Shells two defenders when troops land.",
  transport: "Carries 2 land units. Cannot attack and defends poorly: protect it.",
};
/** The fuller rules for each unit, shown under the table. Numbers come from the table above. */
const UNIT_DETAIL: Record<UnitType, string[]> = {
  infantry: ["Moves one territory a turn and can board a transport. Gets +2 attack when paired with an artillery piece (one artillery supports one infantry).", "Defends well and can dig in at a facility with the Fortified hubs breakthrough."],
  artillery: ["Moves one territory a turn and can board a transport. Weak on defence.", "Its own attack is boosted when a pair is made, but the +2 goes to an infantry in the same attack, not to the artillery."],
  tank: ["Moves two territories. May blitz: it can pass through an empty enemy-held territory and capture it on the way, but cannot blitz through a territory holding enemy units.", "Has two hit points: the first hit only damages it, and damaged units are lost first. Heavy tanks (breakthrough) add +1 to attack.", "Counts as heavy equipment on a transport."],
  aa_gun: ["Defence only. It can never move into an enemy or neutral territory, so it cannot join an attack.", "Fires one die at every attacking aircraft before round one, hitting on 4 or less (5 with Radar). One gun fires per side per territory: extra guns add no shots. A fixed gun fires in preference to a mobile one.", "Also fires at each bomber raiding its territory. It does not attack in the regular rounds and defends weakly, so keep infantry with it.", "Counts as heavy equipment on a transport."],
  mobile_aa_gun: ["Moves one territory and can go with an assault. It does not attack in the regular rounds.", "Fires one die at every enemy aircraft in the battle before round one, hitting on 3 or less (4 with Radar), whether it is attacking or defending, and at raiding bombers. Weaker than the fixed gun, which is stronger but can only defend.", "Counts as heavy equipment on a transport."],
  fighter: ["Flies four spaces over land and sea. It must end every turn in a friendly territory with no enemy units, or on a carrier with a free slot, and cannot land in a territory captured this turn.", "Strong on both offence and defence. Fighters on a carrier defend it and are lost if it sinks.", "At sea it can hit submarines only if its side has a destroyer in the battle."],
  bomber: ["Flies six spaces and must land in a friendly territory at the end of its turn. Weak on defence.", "Instead of fighting, it may bomb an enemy industrial facility: choose Bombing raid when moving in. Anti-air fires first; a surviving bomber rolls a six-sided die for facility damage.", "Anti-air hits against it on a raid use the same numbers as against any aircraft."],
  submarine: ["Moves two sea zones. Fires first, before the other side rolls, unless an enemy destroyer is present. Units it sinks never get to fire back.", "Cannot be hit by aircraft unless their side has a destroyer. Cannot attack aircraft or land targets."],
  destroyer: ["Moves three sea zones. Cancels enemy submarine first strike and lets its side's aircraft hit submarines.", "A solid, cheap fleet unit, and the Sonar breakthrough adds +1 against submarines."],
  cruiser: ["Moves three sea zones. When troops land from the sea it shells one defender before round one; shelled units never fire back.", "A ship that fights at sea cannot also shell the shore the same turn."],
  carrier: ["Moves two sea zones and carries two aircraft (three for Japan with national abilities on). It cannot attack and defends only modestly: its aircraft defend with it.", "If it sinks, the aircraft aboard are lost."],
  battleship: ["Moves two sea zones. The strongest unit afloat, with two hit points that heal at the start of its owner's turn.", "When troops land from the sea it shells two defenders before round one."],
  transport: ["Moves two sea zones and carries land units: see the transport chapter for loading limits and costs. It cannot attack, and defends poorly, so escort it.", "Cargo on a sunk transport is lost."],
};
const UNIT_ORDER: UnitType[] = ["infantry", "artillery", "tank", "aa_gun", "mobile_aa_gun", "fighter", "bomber", "submarine", "destroyer", "cruiser", "carrier", "battleship", "transport"];

const powers = (): Chapter => ({
  id: "basics", title: "The war at a glance", summary: "Powers, teams, income and how the game is won.",
  blocks: [
    p(`Five powers fight in two teams. Each power takes its own turn in this order, and a **round** is one turn for every power. Teams win together, but credits are not shared.`),
    { k: "table", head: ["Turn", "Power", "Team", "Income at start"], rows: POWERS.map((id, i) => [String(i + 1), RULES.factions[id].name, RULES.factions[id].team,
      String(Object.entries(RULES.regions).reduce((n, [, r]) => n + (r.owner === id ? r.income : 0), 0))]) },
    p(`**Combat dice.** Every roll is a d10. A unit **hits** when it rolls its attack number or lower (attacking) or its defence number or lower (defending). Infantry attack at 3, so they hit on 1, 2 or 3.`),
    p(`**Income.** At the end of its turn a power collects the income of every territory it owns. Credits carry over without limit.`),
    p(`**Control.** A territory is yours when you hold units there, or after you capture it. An empty territory keeps showing its owner's flag. Sea zones are never owned. Liberating an ally's territory returns it to its original owner.`),
    p(`**Neutral territories** hold small garrisons that never move. They are worth attacking only for income or victory points.`),
  ],
});

const turn = (): Chapter => ({
  id: "turn", title: "Phases of a turn", summary: "What you can do, and when.",
  blocks: [
    p("Each turn runs through these phases in order. The panel on the right always shows the current one."),
    list(
      ...(T.research ? ["**Research** (optional rule). Pay for attempts at a secret breakthrough."] : []),
      "**Purchase.** Spend credits on units. They wait in reserve until the deploy phase. You can only buy as many units as your facilities can deploy this turn. You can also build or repair industrial facilities now.",
      "**Attack moves.** Move the units that will fight. Every move here must end in an enemy-held or neutral territory, or in a sea zone holding enemy ships. Also allowed now: land units boarding a transport, loaded transports sailing to a landing, and battleships and cruisers moving beside an enemy coast to shell a landing. Repositioning waits for the support move.",
      "**Combat.** Resolve each contested location, in any order you choose. Fight round by round or all at once.",
      "**Support moves.** Non-combat moves: reposition, reinforce, bring aircraft home. Aircraft must land safely by the end of this phase.",
      "**Deploy.** Place your reserve units at your industrial facilities (ships go in a sea zone beside the facility).",
      "**Income.** Collect credits, then check for victory. The next power begins.",
    ),
    tip("Movement is spent per step. Moving one territory or one sea zone costs 1. Units never lose movement by being close to enemies."),
  ],
});

const units = (): Chapter => ({
  id: "units", title: "Units", summary: "Costs, strength and the full rules of every unit.",
  blocks: [
    p("Attack and defence are the highest number that still hits on a d10. Two-hit units survive their first hit and heal at the start of their owner's turn."),
    { k: "table", head: ["Unit", "Cost", "Atk", "Def", "Move", "Hits", "Special"],
      rows: UNIT_ORDER.map((t) => { const u = RULES.units[t]; return [unitName(t), String(u.cost), String(u.atk), String(u.def_), String(u.move), String(u.hp), UNIT_NOTES[t]]; }) },
    ...UNIT_ORDER.flatMap((t): Block[] => {
      const u = RULES.units[t];
      const hit = (n: number) => n > 0 ? `hits on ${n} or less` : "cannot attack";
      return [
        p(`**${unitName(t)}** (${u.dom === "land" ? "land" : u.dom === "air" ? "air" : "sea"} unit)`),
        list(
          `Cost ${u.cost}. Attack: ${hit(u.atk)}. Defence: ${hit(u.def_)}. Movement ${u.move}. ${u.hp > 1 ? `${u.hp} hit points.` : "1 hit point."}`,
          ...UNIT_DETAIL[t],
        ),
      ];
    }),
  ],
});

const combat = (): Chapter => ({
  id: "combat", title: "Combat and casualties", summary: "How a battle plays out, who picks the losses, and retreating.",
  blocks: [
    list(
      "**Before round one.** Anti-air guns shoot at attacking aircraft (a mobile gun with the attackers shoots at defending aircraft), warships shell a landing, and submarines strike first.",
      "**Each round.** Both sides roll every unit at once. Each hit removes one hit point. Units destroyed in the round are removed after both sides have rolled, except units killed by a submarine first strike or by shelling, which never get to roll.",
      "**You choose your own casualties.** Defenders lose units in the order their owner set. Attackers can set a loss order per army: units that entered from the same origin die in the order you give. Two-hit units are damaged before they are killed.",
      "**The battle ends** when one side has no units left, or the attacker retreats. A land attacker captures the territory if at least one land unit survives. The attacker is told which dice are good luck and bad luck in the report.",
    ),
    p("**Retreating.** After at least one round the attacker may retreat. Land units go to any neighbouring territory held by their side that all of them can reach; aircraft follow if they can. Units that landed from ships cannot retreat. Defenders never retreat. A fleet may fall back to any adjacent sea zone with no enemy units in it; its aircraft must still be able to land, otherwise that retreat is not offered."),
    warn("If every land attacker arrived by sea, there is no retreat: troops that landed from transports fight to the end."),
    ...(T.loot ? [p("**Facility loot** (optional rule). Capturing an industrial facility also seizes half of the previous owner's credits, rounded down.")] : []),
    ...(T.neutral_penalty ? [p("**Neutral penalty** (optional rule). Attacking a neutral territory costs you up to 3 credits, and each neutral territory next to it gains an extra infantry.")] : []),
  ],
});

const transports = (): Chapter => ({
  id: "transports", title: "Transports and landings", summary: "Loading, sailing and unloading troops.",
  blocks: [
    p("A transport carries 2 land units. Troops board from a coast territory beside the transport's sea zone, and unload onto any coast territory beside it."),
    p("**Loading costs.** A transport starts its turn in a sea zone. It loads **free from one territory** beside that starting zone. Each extra territory it loads from in the starting zone costs **1 movement** (the transport shuffles from one shore to the next). For example, a transport beside Japan and Taiwan can take 1 infantry from Taiwan and 1 artillery from Japan, ending the loading with 1 movement left."),
    p("**Pickups along the way are free.** Once the transport has sailed into another sea zone, it can load there from a coast without paying that penalty. Pick up a unit, sail on, pick up another, then unload, all in one turn if it has the movement."),
    tip("The quick load buttons offer every legal mix. Loading by hand (pick the land units, then tap the sea zone) gives the same result."),
    p("**Unloading.** A transport unloads onto one territory per turn, and cannot move again after it has unloaded. It may also sail empty, and cargo may be set down on your own coast to ferry troops."),
    p("**Landing in a fight.** If the sea zone holds enemy ships, the transport must survive that sea battle first. Troops landing from a transport are an amphibious assault: they cannot retreat, and your battleships and cruisers in adjacent friendly sea zones shell the defenders first (cruisers once, battleships twice)."),
    p("Each loaded transport moves on its own, selectable by its cargo."),
  ],
});

const navy = (): Chapter => ({
  id: "sea", title: "Ships, submarines and carriers", summary: "Sea battles, submarines, destroyers and aircraft at sea.",
  blocks: [
    p("**Submarines.** A submarine fires before anyone else in the round, and the kills it makes never shoot back. A destroyer on the other side cancels that first strike. Submarines cannot hit aircraft."),
    p("**Destroyers.** The key counter to submarines. An aircraft cannot hit a submarine at sea unless its own side has a destroyer in the battle. Without one, aircraft hits go to other ships, or are wasted if only submarines remain. If aircraft alone attack submarines alone, the battle ends at once and the aircraft fall back."),
    p("**Carriers.** A carrier holds 2 aircraft (Japan's holds 3 with national abilities on). An aircraft ending its move at sea needs a free carrier slot; fighters defend their carrier. If the carrier sinks, aircraft on it are lost. Aircraft may attack only if they could land afterwards: on friendly territory, on a carrier already there, or in a sea zone that one of your carriers with free deck space can reach in the support move (a carrier that has not yet sailed counts). If the aircraft survives, you must sail that carrier there before ending the support move, or the aircraft is lost, as in a one-way sortie. Aircraft that cannot fly home at all are lost unless you have researched kamikaze sorties."),
    p("**Aircraft range.** An aircraft may only attack if it keeps enough movement to land afterwards in friendly territory or on a carrier. The move preview refuses an attack with no way home."),
    p("**Shore bombardment.** Battleships (2 shots) and cruisers (1 shot) in an adjacent sea zone with no enemy units shell the defenders before round one of an amphibious landing. They must not have fought a sea battle this turn. Defenders never fire back."),
    ...RULES.canals.map((c) => p(`**${c.name}** (optional rule). Ships may pass between ${seaName(c.link[0])} and ${seaName(c.link[1])}, but only for the team that owns ${nm(c.requires_owner_of)}. The other team sails around.`)),
    ...(T.arctic_winter !== false ? [p("**Arctic ice** (optional rule). Round 1 is Spring 1942 and every fourth round is winter. In winter the Arctic seas freeze: ships cannot enter them. Ships already inside may leave, and aircraft are unaffected. The header warns \"ice soon\" a round ahead.")] : []),
  ],
});

const land = (): Chapter => ({
  id: "land", title: "Terrain and borders", summary: "Impassable ranges, the sealed Sahara and the open corridors.",
  blocks: [
    ...(T.impassable_borders !== false ? [
      p("**Impassable borders** (optional rule). These land borders cannot be crossed on foot, and a land unit never retreats across one. Aircraft fly over them, and ships are unaffected. They show on the map as dashed ridges, and a territory's card lists its barriers:"),
      list(...RULES.impassable.map((b) => `**${b.name}**, ${nm(b.link[0])} and ${nm(b.link[1])}. ${b.why}`)),
      p("Some corridors are deliberately open, such as the Hindu Kush frontier and the Burma Road, so the powers can still link up."),
    ] : []),
    ...Object.entries(RULES.regions).filter(([, r]) => r.closed).map(([, r]) => p(`**${r.name} is sealed.** No land unit may enter, cross or land there, at any time. Aircraft may overfly it but cannot end a move on it.`)),
  ],
});

const facilities = (): Chapter => ({
  id: "facilities", title: "Facilities and bombing raids", summary: "Where units are built, and how bombers cut production.",
  blocks: [
    p("Units are built **only at industrial facilities**. Each facility's capacity per turn equals the income of its territory. You cannot buy more units than your facilities can deploy."),
    p(`**New facilities.** Cost ${FACILITY_COST} credits in the purchase phase, on a territory you own with income 2 or more and no enemy units. A new facility works from the next turn. A facility that changes hands cannot produce for its captor until it has been held through a full turn.`),
    p("**Repair.** Repairing damage costs 1 credit per point, in the purchase phase."),
    p("**Bombing raids.** A bomber may raid an enemy facility instead of fighting: choose Bombing raid when moving in. Anti-air guns shoot first. If the bomber survives it rolls a six-sided die for damage. Damage lowers that facility's capacity and can reach twice its capacity. Raiding bombers stay out of the ground battle."),
  ],
});

const research = (): Chapter => ({
  id: "research", title: "Research", summary: "Secret breakthroughs and when rivals learn of them.",
  blocks: T.research ? [
    p("**Research** (optional rule). Before purchasing, pay 5 credits per attempt, up to 3 attempts per turn. Each attempt rolls a d10 and hits on a 1 or 2. A hit grants a random breakthrough you do not yet have. A miss keeps nothing, and spent credits are the only loss."),
    p("**Breakthroughs are secret.** Other powers learn of one only when it is first used in play, and the war diary then records it. Your own list is visible in the settings."),
    { k: "table", head: ["Breakthrough", "Effect"], rows: (Object.keys(TECH_INFO) as Breakthrough[]).map((b) => [TECH_INFO[b].name, TECH_INFO[b].text.replace(/\{who\}/g, "Your")]) },
  ] : [p("Research is turned off in this ruleset.")],
});

const abilities = (): Chapter => ({
  id: "powers", title: "National abilities", summary: "The edge each power brings (optional rule).",
  blocks: [
    p("When **power abilities** are on, each power has one national edge. This section is generated from the live rules, so it always matches the game."),
    ...POWERS.flatMap((id) => [p(`**${RULES.factions[id].name}: ${POWER_ABILITIES[id].name}.** ${POWER_ABILITIES[id].text}`)]),
  ],
});

const victory = (): Chapter => ({
  id: "victory", title: "Victory", summary: "Victory points, hubs and the turn limit.",
  blocks: [
    p(`**Victory points.** A team wins by holding **${T.victory_vp} of ${Object.values(RULES.regions).reduce((n, r) => n + r.vp, 0)} victory points** at the end of a full round, but not before round 4. Reaching the threshold mid-round only marks victory as pending; if you drop below it before the round ends, you do not win. If both teams hold it at round end, more points win, then more income, else a draw.`),
    p(`The points are: ${Object.values(RULES.regions).filter((r) => r.vp).map((r) => r.name).join(", ")}.`),
    p("**Elimination.** A team that holds none of the other team's industrial facilities wins at once."),
    p(`**Turn limit.** After round ${T.turn_limit}, the team with the higher total income wins.`),
  ],
});

const options = (): Chapter => ({
  id: "options", title: "Game options", summary: "The optional rules you can switch when setting up a game.",
  blocks: [{ k: "table", head: ["Option", "What it does"], rows: OPTION_INFO.map((o) => [o.label, o.text]) },
    p(`Teams: ${[...new Set(POWERS.map((id) => teamOf(id)))].join(" and ")}. Options are fixed when the game starts.`)],
});

const seaName = (id: string) => SEA_NAMES[id] ?? id;

export function buildRulebook(): Rulebook {
  return { chapters: [powers(), turn(), units(), combat(), transports(), navy(), land(), facilities(), research(), abilities(), victory(), options()] };
}
