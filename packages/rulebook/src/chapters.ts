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
  aa_gun: "Defence only. Before combat it fires one shot at each attacking aircraft (hits on 4 or less), and it shoots at bombers raiding its territory. It never moves. It is pure anti-air: no attack and no defence die, but it can be taken as a casualty.",
  mobile_aa_gun: "A lighter gun that can go with an assault. Before combat it fires one shot at each enemy aircraft in the battle (hits on 3 or less, at most 3 dice), and it defends a territory the same way. Pure anti-air: no attack and no defence die, but it can be taken as a casualty.",
  fighter: "Must end every turn in a friendly territory or on a carrier with a free slot.",
  bomber: "Can bomb an industrial facility instead of fighting. Must land at the end of the turn.",
  submarine: "Fires first, before the other side rolls, unless a destroyer is present. Cannot hit aircraft.",
  destroyer: "Cancels submarine first strike. Its side's aircraft can hit submarines.",
  cruiser: "Shells one defender when troops land from the sea.",
  carrier: "Carries 2 aircraft. Cannot attack. Aircraft on a sunk carrier are lost.",
  battleship: "Two hit points, healed at the start of its owner's turn. Shells two defenders when troops land.",
  transport: "Carries 2 infantry, or 1 infantry and 1 heavy unit (tank, artillery, anti-air gun). Cannot attack and defends poorly: protect it.",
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
    p(`**Capital cities.** Washington, D.C. (Eastern United States), London (United Kingdom), Berlin (Germany), Moscow and Tokyo are capitals, marked on the map with a tower. While an enemy holds a power's capital, that power collects only **half** of its territory income, rounded down. When its allies liberate one of its territories at that time, **2 infantry** of the original owner rise there, even if the power had been wiped out, so it returns to the war. It stays at half income until it retakes its capital.`),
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
      "**Deploy.** Place your reserve units at your industrial facilities (ships go in a sea zone beside the facility). Anything still in reserve when you end the turn is lost, and its cost is not refunded.",
      "**Income.** Collect credits, then check for victory. The next power begins.",
    ),
    tip("Movement is spent per step. Moving one territory or one sea zone costs 1. Units never lose movement by being close to enemies."),
  ],
});

const units = (): Chapter => ({
  id: "units", title: "Units", summary: "Costs, strength and the special rules of all thirteen units.",
  blocks: [
    p("Attack and defence are the highest number that still hits on a d10. Two-hit units survive their first hit and heal at the start of their owner's turn."),
    { k: "table", head: ["Unit", "Cost", "Atk", "Def", "Move", "Hits", "Special"],
      rows: UNIT_ORDER.map((t) => { const u = RULES.units[t]; return [unitName(t), String(u.cost), String(u.atk), String(u.def_), String(u.move), String(u.hp), UNIT_NOTES[t]]; }) },
  ],
});

/** Hand-written nuances per unit. Numbers (cost, odds, movement, hit points, capacity) are generated from the engine. */
const GUIDE: Record<UnitType, { role: string; notes: string[] }> = {
  infantry: { role: "The backbone of every army: cheap, and the best defender for its price.", notes: [
    "Moves 1 territory a turn and can only cross land borders that are open to it.",
    "Artillery in the same attack lifts it to a higher attack, one artillery per infantry.",
    "Two infantry fill a transport, or one infantry rides with one heavy unit (tank, artillery or mobile anti-air gun).",
    "With the Fortified facilities breakthrough, infantry defend at +1 in territories that hold an industrial facility.",
  ] },
  artillery: { role: "Weak alone, deadly beside infantry.", notes: [
    "Each artillery gives **one** infantry fighting in the same attack +2 attack. Extra artillery without an infantry partner roll at their own number.",
    "It only helps when attacking. On defence it is a poor fighter, so keep it behind your infantry.",
    "Counts as a heavy unit for transports: it can share a boat with one infantry, never with another heavy unit.",
  ] },
  tank: { role: "Fast, tough strikers that win open ground.", notes: [
    "Two hit points: the first hit only damages it and it heals at the start of its owner's turn. Take care that damaged tanks are the last you lose.",
    "Moves 2. **Blitz:** a tank can drive through an empty enemy territory, capturing it on the way, and carry on. Only tanks do this, and only if the territory holds no defenders.",
    "With the Heavy tanks breakthrough it attacks at +1. Rivals only learn of this the first time it is used.",
    "Counts as a heavy unit for transports: one infantry plus one tank, never two tanks.",
  ] },
  aa_gun: { role: "Home-territory defence against bombers and fighters. It never moves.", notes: [
    "**Defence only.** It cannot attack and has no movement at all, so it cannot join an assault. Its value is the shots it fires before round one.",
    "Fires **one die at each attacking aircraft** before combat, with no cap on the number of aircraft, hitting on 4 or less (5 or less with Radar). Aircraft that are hit are removed before they roll.",
    "Only **one gun fires per side** in a battle, so a second static gun in the same territory adds nothing to the volley. It is insurance, not firepower.",
    "It also fires at bombers sent to raid an industrial facility, before the bomber rolls for damage.",
    "**Pure anti-air.** It has no defence die in the regular rounds (defence 0). It only adds its pre-combat volley, but a hit can still land on it as a casualty.",
    "**Cannot move at all** (movement 0), so it can never be loaded on a transport or sent anywhere: it stays where you buy it. Buy it where you need cover, such as beside a production facility, and use the Mobile gun to travel.",
  ] },
  mobile_aa_gun: { role: "A lighter, costlier gun that goes to war with the army.", notes: [
    "**Joins assaults.** Unlike the static gun it may enter enemy territory with an attacking army, but it does not roll to attack.",
    "Fires **one die at each enemy aircraft in the battle, up to a maximum of 3 dice**, **whether its side is attacking or defending**, hitting on 3 or less (4 or less with Radar). It is a weaker shot than the static gun, but it works on offence too.",
    "Pure anti-air: no attack or defence die in the regular rounds, though it can still be taken as a casualty.",
    "Moves 1, so it keeps pace with infantry but not with tanks. Counts as a heavy unit for transports.",
    "Costs 2 more than the static gun (7 against 5). Buy the static gun for home defence and the mobile gun for escorting an advance.",
  ] },
  fighter: { role: "Long-range air power that is strong on both offence and defence.", notes: [
    "Moves 4 (5 with Long-range aircraft). It must end every turn in a friendly territory or on a carrier with a free slot, otherwise it is lost.",
    "An aircraft may only attack if it keeps enough movement to land afterwards. The move preview refuses an attack with no way home. Kamikaze sorties lifts that limit.",
    "Fighters can hit submarines only when their side has a destroyer in the battle.",
    "Fighters defend a carrier they are on, and a carrier moved in during support can catch them (see Aircraft carrier).",
    "Anti-air guns fire at it before combat in any territory that has one.",
  ] },
  bomber: { role: "The longest reach in the game, and the only way to cut an enemy's production.", notes: [
    "Moves 6 (7 with Long-range aircraft). It must land safely in friendly territory; unlike a fighter it can never land on a carrier.",
    "**Two ways to use it.** Join an attack and roll to hit like any unit. Or **raid**: choose Bombing raid when moving into an enemy industrial facility. A raiding bomber stays out of the ground battle.",
    "A raid first meets anti-air fire. If the bomber survives it rolls a six-sided die for facility damage, lowering that facility's capacity.",
    "A stack of bombers plus other units heading for an enemy facility can only attack. Send the bombers alone to raid.",
    "Defends poorly, so keep fighters or ground troops with it.",
  ] },
  submarine: { role: "Cheap raider that strikes first and hides from the air.", notes: [
    "**First strike:** fires before the other side rolls each round, and the ships it hits do not get to fire back.",
    "A destroyer on the other side cancels the first strike. With Improved sonar, destroyers also hit submarines at +1.",
    "Cannot hit aircraft. Aircraft cannot hit it unless their own side has a destroyer present.",
    "If only aircraft attack only submarines and there is no destroyer, the battle ends at once and the aircraft fall back.",
    "Cannot bombard a coast or carry anything.",
  ] },
  destroyer: { role: "Cheap escort and submarine hunter.", notes: [
    "Cancels enemy submarine first strike, and lets its side's aircraft hit submarines.",
    "Moves 3. Defends as well as it attacks, so it is the best value ship for screening transports and carriers.",
    "Cannot bombard a coast, unlike cruisers and battleships.",
  ] },
  cruiser: { role: "Mid-weight warship that supports landings.", notes: [
    "Moves 3.",
    "**Shore bombardment:** in an adjacent sea zone with no enemy units, it shells **one** defender before round one of an amphibious landing. Defenders never fire back at the bombardment.",
    "It must not have fought a sea battle this turn to bombard.",
    "Only one hit point, so it falls quickly to a battleship.",
  ] },
  carrier: { role: "A floating airfield. It cannot fight, so escort it.", notes: [
    "Cannot attack. It defends at its listed number, and its fighters defend with it.",
    "**Carries 2 aircraft** (Japan's carrier holds 3 when national abilities are on). Only fighters can use a slot: bombers can never land on, deploy onto or be carried by a carrier.",
    "Aircraft ending a move at sea must have a free slot. If the carrier is sunk, aircraft on it are lost, so a carrier is the key target in a naval battle.",
    "A carrier moved in during support movement can catch fighters that fly out in the attack: if the fighter has the movement to reach it, the slot counts as a place to land.",
    "Carriers and their aircraft can be selected and moved together.",
  ] },
  battleship: { role: "The strongest ship afloat. Two hit points, heavy guns.", notes: [
    "Moves 2. The first hit only damages it, and it heals at the start of its owner's turn.",
    "**Shore bombardment:** shells **two** defenders before round one of an amphibious landing, under the same conditions as a cruiser.",
    "The most expensive unit, so it is worth screening with a destroyer against submarines.",
  ] },
  transport: { role: "Moves troops across the sea. It does not fight.", notes: [
    "Cannot attack and defends at 1: protect it with warships. If the escort is sunk, its cargo is lost with it.",
    "**Capacity: 2 land units**, as two infantry, or one infantry plus one heavy unit (tank, artillery or mobile anti-air gun). Never two heavy units.",
    "**Loading:** a transport loads free from **one** territory beside its starting sea zone. Each extra territory loaded from in that same zone costs 1 movement. Loading in later zones along its path is free.",
    "**Unloading:** onto one territory a turn; it cannot move again after unloading. Troops landing in a fight are an amphibious assault and cannot retreat.",
    "It may sail empty and ferry troops to your own coast in one phase. A loaded transport can be selected on its own, listed by its cargo.",
  ] },
};

const odds = (n: number) => n <= 0 ? "never hits" : `hits on ${n} or less on a d10 (${n * 10}%)`;
const unitGuide = (): Chapter => ({
  id: "unitguide", title: "Unit guide", summary: "Every unit in detail: cost, odds, movement and its special rules.",
  blocks: [
    p("Each entry lists the unit's cost, how it rolls, how far it moves and what makes it different. Numbers come straight from the game rules, so they are always current."),
    ...UNIT_ORDER.flatMap((t): Block[] => {
      const u = RULES.units[t]; const g = GUIDE[t];
      const dom = u.dom === "land" ? "Land unit" : u.dom === "air" ? "Aircraft" : "Ship";
      const cap = u.tags.find((x) => x.startsWith("carries_")); const [, n] = cap ? cap.split(":") : [];
      return [
        { k: "h", text: unitName(t) },
        p(`**${dom}.** ${g.role}`),
        { k: "table", head: ["Stat", "Value"], rows: [
          ["Cost", `${u.cost} credits`],
          ["Attack", u.atk ? odds(u.atk) : "Cannot attack"],
          ["Defence", odds(u.def_)],
          ["Movement", `${u.move} per turn`],
          ["Hit points", u.hp > 1 ? `${u.hp} (the first hit damages it; it heals at the start of its owner's turn)` : "1"],
          ...(n ? [["Capacity", `${n} ${cap!.startsWith("carries_air") ? "aircraft" : "land units"}`]] : []),
        ] },
        list(...g.notes),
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
    p("A transport carries 2 infantry, or 1 infantry and 1 heavy unit (a tank, artillery or anti-air gun), never two heavy units. Troops board from a coast territory beside the transport's sea zone, and unload onto any coast territory beside it."),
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
    p("**Shore bombardment.** Battleships (2 shots) and cruisers (1 shot) in an adjacent sea zone with no enemy units shell the defenders before round one of an amphibious landing. They must not have fought a sea battle this turn. Only cruisers and battleships may bombard, and only during an amphibious landing on that territory: ships never attack land units on their own, and sailing beside an enemy coast starts no fight. Defenders never fire back. In the attack moves you pick the enemy territory you want to shell; the ship sails to the nearest quiet sea zone beside it. A ship already beside a landing shells it automatically, and one that could shell two landings must be told which before any battle is fought."),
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
  return { chapters: [powers(), turn(), units(), unitGuide(), combat(), transports(), navy(), land(), facilities(), research(), abilities(), victory(), options()] };
}
