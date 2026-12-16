# "Iron Tide" base ruleset v0.3 (DRAFT)

Original design: map, region names and borders, stats, costs, turn flow, abilities and research are my own, not copied from any published game. All numbers are first guesses to tune with a bot-vs-bot simulator. **[?]** marks open questions. Machine-readable data is in `ruleset-v0.json` (61 land regions, 84 sea zones, units, starting setup). Anything in sections 2 to 9 can be overridden by a custom ruleset file.

## 1. Powers and teams
| Id | Power | Team | Turn order | Start income |
|---|---|---|---|---|
| J | Japan | Axis | 1st | 27 |
| B | United Kingdom | Allies | 2nd | 24 |
| G | Germany | Axis | 3rd | 32 |
| A | United States | Allies | 4th | 19 |
| R | Russia | Allies | 5th | 19 |

Allies total 62 income, Axis 59. Neutral regions total 38. Teams win together but credits are not shared. Units of one team may share a region and fight together; only the active power moves.

## 2. Map model
- Graph: 61 **land regions**, 84 **sea zones**. Edges: `land_links`, `sea_links`, and each region's `coast` list. Moving one edge costs 1 move.
- **Ocean scale.** Sea zones are about 1,300 km across in the open ocean (roughly one move of a 2-move ship per zone), finer near coasts and chokepoints. Rough crossing lengths in zone moves, port to port: US east coast to Britain 3 (2 turns for transports, carriers, battleships and subs, 1 for 3-move cruisers and destroyers); US west coast to Japan 5 (3 turns, or 2 for 3-move ships); Hawaii to Japan 4; Britain to India via Suez 6, around the Cape 9; Europe to South Africa 5. Arctic zones (Barents and Kara, East Siberian, Canadian Arctic) freeze together in winter.
- **Sea graph is generated.** `apps/web/scripts/build-sea.mjs` reads the zone anchors in `seaanchors.json`, labels the world's water by over-water distance, then writes `sea_links` (zones that touch, plus the straits in `seaextras.json`) and each coastal region's `coast` list back into the ruleset. `seaextras.json` also holds canal links and a few hand coast additions. Edit anchors, rerun the script, then run `python3 apps/web/scripts/apply-sea-graph.py`, which copies the graph into `ironTide.json` and `ruleset-v0.json`.
- Region fields: `owner`, `income`, `vp`, `hub`, `terrain` (hook for terrain modifiers, none active in v0), `coast`.
- 8 **hubs**: Eastern United States, Western United States (US); United Kingdom, India (UK); Germany (Germany); Moscow, Urals (Russia); Japan (Japan). Only hubs produce; capacity per turn = income of the hub region (US +2 with its ability).
- **Neutrals:** 21 regions, each starts with a garrison of 1 to 3 infantry that never moves.
- Island regions are reachable only by sea. **Canal toggle (on):** if a team owns the Isthmus, a sea link joins the Caribbean Sea and the Gulf of Panama (Pacific side) for that team's ships. Off means no link. **Suez toggle (on):** likewise, if a team owns Egypt, a sea link joins the Eastern Mediterranean and the Red Sea (then on to the Arabian Sea) for that team's ships. Only the owning team may pass; the other team's ships must sail around.

- **Impassable borders (toggle, on):** eight land borders cannot be crossed by land units, and a land unit never retreats across one. Aircraft fly over them and ships are unaffected. They are drawn on the map as dashed ridges with peaks (red when you select a territory they touch), and each territory card lists its barriers. The eight: India and Interior China (the Himalaya; India and China never share a land link, only the ridge is drawn), Kazakhstan and Mongolia (Altai), Siberia and Mongolia (Sayan), Siberia and the Russian Far East (Verkhoyansk taiga), Sahara and West Africa, Sahara and Congo (desert), Brazil and the Andes (Amazon), Brazil and Central America (Darien Gap). Deliberately open: Kazakhstan to Interior China (the Dzungarian Gate and Silk Road corridor north of the Tian Shan), Burma to Interior China (the Burma Road), and the Hindu Kush frontier (India to Iran).
- **Seasons and Arctic ice (toggle, on):** each round is one season, starting Spring 1942, so rounds 4, 8, 12 and 16 are winters. In winter the Arctic Ocean is frozen: ships cannot enter it. Ships already inside may sail out, aircraft are unaffected. The header shows the season and warns "ice soon" the round before, the Arctic zone turns white while frozen, and the war diary opens every round with the season and ice state.

## 3. Units (d10)
A unit **hits** when its roll is at or below its attack (attacking) or defense (defending).

| Unit | Cost | Atk | Def | Move | HP | Notes |
|---|---|---|---|---|---|---|
| Infantry | 3 | 3 | 4 | 1 | 1 | |
| Artillery | 5 | 5 | 3 | 1 | 1 | gives one paired infantry +2 attack |
| Tank | 8 | 6 | 5 | 2 | 2 | blitz: may pass through an empty enemy region and capture it |
| Anti Air Gun | 5 | 0 | 0 | 0 | 1 | immobile, defence only: one pre-combat shot (hits on 4 or less) at each attacking aircraft or raiding bomber; never moves |
| Mobile Anti Air Gun | 7 | 0 | 0 | 1 | 1 | one pre-combat shot (hits on 3 or less) at each enemy aircraft, at most 3 dice, on offence or defence; may join assaults |
| Fighter | 10 | 7 | 8 | 4 | 1 | must end turn in a friendly region or on a carrier |
| Bomber | 13 | 6 | 2 | 6 | 1 | may raid a hub instead of fighting (choose "Bombing raid" when moving in; flak shoots first) |
| Submarine | 8 | 5 | 3 | 2 | 1 | first strike; may submerge; cannot hit aircraft; aircraft cannot hit it without a destroyer on their side |
| Transport | 7 | 0 | 1 | 2 | 1 | carries 2 land units |
| Destroyer | 9 | 5 | 5 | 3 | 1 | cancels submarine first strike and submerging |
| Cruiser | 12 | 6 | 6 | 3 | 1 | one shore bombardment on a landing |
| Aircraft Carrier | 16 | 0 | 4 | 2 | 1 | carries 2 aircraft |
| Battleship | 20 | 8 | 8 | 2 | 2 | two shore bombardments on a landing |

Two-HP units heal fully at the start of their owner's turn. Aircraft on a sunk carrier are lost.

## 4. Turn structure (one power at a time)
1. **Upkeep:** heal; expire temporary effects.
2. **Research** (toggle, on).
3. **Purchase:** spend credits on units, which wait in reserve. No debt.
4. **Attack move:** only units that will fight may move now. A move must end in an enemy-held or neutral territory, or in a sea zone holding enemy units. Also allowed: land units boarding a transport, loaded transports sailing to the landing, and battleships/cruisers sailing to a sea zone beside an enemy or neutral coast to shell a landing. All other repositioning (including aircraft returning, reinforcing friendly territory, empty transports) waits for the support move.
5. **Combat:** resolve each contested location in an order the player chooses.
6. **Support move:** non-combat moves; aircraft land.
7. **Deploy:** place reserve units at hubs held since the turn began, up to capacity. Units left in reserve at the end of the turn are lost (no refund).
8. **Income and victory check.**

Async: a turn is one validated order submission. On timer expiry the engine submits an automatic pass (no purchase, no moves) **[?] or a configurable auto-defend policy?**.

## 5. Combat
1. **Pre-combat:** AA shots at attacking air; shore bombardment on amphibious landings (see below); submarine first strike (unless a destroyer is present).
2. **Round:** both sides roll every unit simultaneously. Each hit deals 1 damage; **the receiving side chooses casualties**.
3. Dead units are removed after the round (first-strike kills are removed before the defender rolls).
4. After any round the attacker may retreat, choosing the destination: any neighbouring territory held by their side that every retreating land or sea unit can reach (aircraft follow if they can, otherwise land where they can). Units that landed from ships cannot retreat. Defenders never retreat.
   - **Naval retreat:** after at least one round the attacking fleet may fall back to any adjacent sea zone with no enemy units in it (normally the zone it sailed from; allied ships there are welcome). Aircraft that fought in the battle must still be able to land: they ride along onto a carrier with a free slot in the destination, otherwise they fly to the nearest friendly territory or carrier within their remaining movement. If any aircraft would be left with nowhere to land, that destination is not offered. Ships that began the turn in the zone, and defenders, never retreat.
   - **Aircraft versus submarines:** aircraft cannot hit submarines at sea unless their own side has a destroyer in the battle (the same destroyer that cancels submarine first strike). Without one, hits rolled by aircraft are assigned only to other ships (or wasted if only submarines remain). Surface ships and submarines hit submarines as normal. If the attackers are only aircraft and the defenders only submarines, with no destroyer on the attacking side, the battle ends at once and the attackers fall back. Sonar (+1 for destroyers against submarines) needs a destroyer anyway, so it does not change this.
5. Repeat until one side is out of units. A land attacker captures if at least one land unit survives.
6. **Loot (on):** capturing a hub steals half the victim's current credits (rounded down).
7. **Neutral penalty (on):** attacking a neutral region costs the attacker 3 credits (min 0), and every neutral region next to it gains 1 extra infantry.
8. Amphibious landings come from transports; a transport in a contested sea zone must survive that battle first.

## 6. Economy
Income = sum of owned regions' income, collected in phase 8. Credits carry over without limit. A hub captured stops producing for its old owner and cannot produce for the captor until held a full turn. A bomber raid cuts that hub's next-turn income by a d6 roll.

## 7. Victory (toggles)
- **Standard (on):** a team wins by holding **10 of 13 victory points** at the end of a full round (every power has taken its turn), but not before round 4. Reaching it mid-round only marks victory as pending; if both teams hold it at round end, more VPs wins, then more income, else a draw; a team that drops below it before the round ends does not win (so an early grab of the two neutral VP territories cannot end the game in a couple of turns). VPs (see `vp` in the JSON): Eastern United States, Western United States, United Kingdom, India, Germany, Moscow, Japan, France, Egypt, Caucasus, Coastal China, Interior China, Indonesia.
- **Elimination:** the other team holds no hub.
- **Turn limit:** after round 16, higher total income wins.

## 8. Research (on)
Phase 2: pay 5 credits per attempt, up to 3 attempts, roll d10 per attempt, hit on 1 or 2. Each hit grants one random unclaimed breakthrough: long-range aircraft (+1 move), heavy tanks (+1 attack), radar (AA hits on 5 or less), logistics (+1 land move in own territory), improved sonar (destroyers hit subs at +1), fortified hubs (+1 defense for infantry in hubs). Each power can hold each breakthrough at most once.

## 9. Power abilities (on)
- **Japan: Carrier doctrine.** Carriers carry 3 aircraft; aircraft have +1 attack against ships.
- **United Kingdom: Imperial shipping.** Transports cost 5; one free sea move of 1 land unit per turn between two UK-owned coastal regions.
- **Germany: Armored doctrine.** In the first round of an attack from its own territory, tanks hit on 7.
- **United States: Arsenal of democracy.** US income grows by 1 each round after the first, up to +6. Each US turn the US pays Lend-Lease out of that growth, up to 4 credits: 1 to the UK while no German submarine is in the North Sea, North Atlantic or Western Approaches, and 1 to Russia for each open route (Arctic convoys: not winter and no Axis ships in the Barents Sea; Persian corridor: the Allies hold Iran and Russia holds the Caucasus; Pacific route: Russia holds the Far East and no Axis ships in the Okhotsk Sea or North Pacific). Every US hub also gets +2 production capacity; research attempts cost 4. Russia starts with 3 infantry in the Far East.
- **Russia: Mass levy, scorched earth and Russian Winter.** Place 1 free infantry in each hub it holds; if Russia loses a region its captor gets no income from it for one turn. In winter rounds (every fourth round) Russian defenders in Russian-held land territories hit 3 higher.

## 10. Start balance tuning (simulator)
`sim/sim.py` is a rough land-only Monte Carlo bot sim (greedy bots, d10 combat, loot, abilities, the 9 VP rule; no air or sea combat yet). The auto-generated setup gave Axis about 75% wins, mostly because Axis neighbors fast-falling neutral VP regions. I scaled start units (Russia x1.7, UK and US x1.2); over 800 games that gives Axis about 55%, which keeps a mild Axis edge so the Allies must cooperate early. Treat as a rough baseline only. It must be re-tuned once the real engine supports air and sea. Rerun with `python3 sim/sim.py 300`.

## 11. Open questions for John
1. Should the real-engine tuning target stay near 55% Axis, or closer to 50%?
2. Hand-design of the setup can wait for the real engine. OK?

## 12. Validation done
Every link, coast and sea zone resolves; the map is connected; no isolated sea zones. Income: Axis 59, Allies 62.

## 13. Balance note (real-engine bots, v1)
With the real engine (air, sea, amphibious) and greedy bots, the original setup gave Axis ~70% wins. Adding +3 infantry to the Eastern United States, Western United States, United Kingdom, India and Moscow hubs gives ~42% Axis over 60 bot games. Bots defend poorly, so treat as a rough baseline and retune against human play.

### Shore bombardment
- Applies when at least one attacking land unit came ashore from a transport this turn.
- Eligible: the attacker's battleships and cruisers in any sea zone adjacent to the landed-on territory, provided that zone holds no enemy units, the ship has not fought a naval battle this turn, and it has not already bombarded this turn.
- Each eligible ship fires once, before round one, at its attack value: cruiser 1 shot (6), battleship 2 shots (8). Defenders destroy nothing in return.
- Every hit is a casualty on the defenders, chosen by the defender's casualty order (two-hit units are damaged first). A battleship's own two hit points are not touched.
- The ship stays where it is and may still move in the support move. The battle screen, odds calculator, 3D scene and war diary all show the volley.
