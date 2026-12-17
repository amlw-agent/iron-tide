import { recordLuck } from "./luck";
import { recordProfit } from "./profit";
import { recordWarRound } from "./war";
import { RULES, landNeighbors, seaNeighbors, isSea, teamOf } from "./data";
import { regionCoast } from "./data";
import { roll } from "./rng";
import { revealTech } from "./reveal";
import { isIcedIn, isIceTrapped, ICE_ZONES, ICE_AIR_BONUS, arcticFrozen, pendingBattles, seasonOf, def, has, abilities, hostileAt, powerTeam, unitTeam, unitById, cargoOf, hasFacility, walkNeighbors, reachable, canUseDeck } from "./query";
const AIR_TYPES = new Set<string>(["fighter", "bomber"]);
import type { UnitType, CasualtyPolicy, Casualty, DieRoll, GameState, PowerId, PreEvent, RoundDetail, Team, Unit, UnitSnap } from "./types";

export function removeUnit(s: GameState, id: string) {
  const dead = new Set<string>([id]);
  for (const u of s.units) if (u.loadedOn && dead.has(u.loadedOn)) dead.add(u.id);
  s.units = s.units.filter((u) => !dead.has(u.id));
}

const isShipFight = (loc: string) => RULES.seaZones.includes(loc);
/** A Mobile gun fires at most this many dice per battle (still one die per aircraft). */
export const MOBILE_FLAK_DICE = 3;
export const isAAType = (t: string) => t === "aa_gun" || t === "mobile_aa_gun";
export const isArmed = (u: Unit) => def(u.type).atk > 0 || isAAType(u.type) || u.type === "carrier";
/** The gun a side fires (one volley per region): a fixed Anti Air Gun beats a Mobile one. */
export const bestGun = (us: Unit[]) => us.find((u) => u.type === "aa_gun") ?? us.find((u) => u.type === "mobile_aa_gun");
/** Hit-on number for a gun on a d10: 4 fixed, 3 mobile, +1 with radar. */
export const flakNeed = (s: GameState, gun: Unit) => (gun.type === "aa_gun" ? 4 : 3) + (gun.owner !== "N" && has(s, gun.owner as PowerId, "radar") ? 1 : 0);

/** Russian Winter: Russian defenders in a Russian-held territory hit this much higher during winter rounds (national abilities on). */
export const RUSSIAN_WINTER_BONUS = 1;

function statFor(s: GameState, u: Unit, attacking: boolean, ctx: { loc: string; round: number; enemies: Unit[]; pairBoost: boolean }): number {
  const d = def(u.type);
  const owner = u.owner as PowerId;
  if (attacking && isIcedIn(s, u) && !isIceTrapped(s, u)) return 0; // iced-in ships cannot attack unless trapped (they still defend)
  let v = attacking ? d.atk : d.def_;
  if (attacking) {
    if (u.type === "tank" && has(s, owner, "heavy_tanks")) { v += 1; revealTech(s, owner, "heavy_tanks", "tanks attacked with heavier armour", ctx.loc); }
    if (u.type === "tank" && abilities(s) && owner === "G" && ctx.round === 0 && s.owners[u.from] === "G") v = Math.max(v, 7);
    if (d.dom === "air" && abilities(s) && owner === "J" && isShipFight(ctx.loc)) v += 1;
    if (ctx.pairBoost) v += 2;
    if (d.dom === "air" && ICE_ZONES.has(ctx.loc) && arcticFrozen(s)) v += ICE_AIR_BONUS; // sitting ducks in the ice
  } else if (u.type === "infantry" && has(s, owner, "fortified_hubs") && hasFacility(s, ctx.loc)) { v += 1; revealTech(s, owner, "fortified_hubs", "defenders dug in at a facility", ctx.loc); }
  if (!attacking && d.def_ > 0 && owner === "R" && abilities(s) && !isShipFight(ctx.loc) && s.owners[ctx.loc] === "R" && seasonOf(s.round).winter) v += RUSSIAN_WINTER_BONUS;
  if (u.type === "destroyer" && has(s, owner, "sonar") && ctx.enemies.some((e) => e.type === "submarine")) { v += 1; revealTech(s, owner, "sonar", "destroyers hunted submarines", ctx.loc); }
  return Math.min(v, 10);
}

/** Transports are always the last units lost in a sea battle (never sea fodder), whatever any loss order says. */
const tLast = (u: Unit) => (u.type === "transport" ? 1 : 0);
const makeOrder = (kind: "cheap" | "costly", keep?: string, sea = false) => (a: Unit, b: Unit) => {
  if (keep) { if (a.id === keep) return 1; if (b.id === keep) return -1; }
  if (sea && tLast(a) !== tLast(b)) return tLast(a) - tLast(b);
  const ua = isArmed(a) ? 0 : 1, ub = isArmed(b) ? 0 : 1;
  if (ua !== ub) return ua - ub;
  const da = a.dmg > 0 ? 0 : 1, db = b.dmg > 0 ? 0 : 1;
  if (da !== db) return da - db;
  const d = def(a.type).cost - def(b.type).cost;
  return kind === "cheap" ? d : -d;
};
/** The attacker's land unit that should die last (cheapest land unit), if the policy asks for it. */
const keeper = (p: CasualtyPolicy, atk: Unit[]) => (p.attLandLast ? atk.filter((u) => def(u.type).dom === "land" && !isAAType(u.type)).sort((a, b) => def(a.type).cost - def(b.type).cost)[0]?.id : undefined);
/** Default loss order (first to die first): unarmed units, then by cost per the policy. */
export function defaultLossOrder(policy: CasualtyPolicy | undefined): UnitType[] {
  const types = Object.keys(RULES.units) as UnitType[];
  const armed = (t: UnitType) => (def(t).atk > 0 || isAAType(t) || t === "carrier" ? 1 : 0);
  const dir = policy?.attOrder === "costly" ? -1 : 1;
  return types.sort((a, b) => (a === "transport" ? 1 : 0) - (b === "transport" ? 1 : 0) || armed(a) - armed(b) || dir * (def(a).cost - def(b).cost));
}
/** Complete a (possibly partial) chosen order with every unit type so each has a rank. */
export function effectiveLossOrder(s: GameState, loc: string, from: string): UnitType[] {
  const chosen: UnitType[] = (s.lossOrders?.[loc]?.[from] ?? []).filter((t) => t !== "transport");
  const rest = defaultLossOrder(s.policy).filter((t) => !chosen.includes(t));
  return [...chosen, ...rest]; // defaultLossOrder keeps transports last
}
/** An attacking army = the units that came into `loc` from the same origin (units already there form their own). */
export function armiesAt(s: GameState, loc: string): { from: string; units: Unit[]; order: UnitType[]; chosen: boolean }[] {
  const by = new Map<string, Unit[]>();
  for (const u of battleSides(s, loc).atk) (by.get(u.from) ?? by.set(u.from, []).get(u.from)!).push(u);
  return [...by.entries()].map(([from, units]) => ({ from, units, order: effectiveLossOrder(s, loc, from), chosen: !!s.lossOrders?.[loc]?.[from] }))
    .sort((a, b) => b.units.length - a.units.length || a.from.localeCompare(b.from));
}
/**
 * Casualty picker for the attacker. Every hit is dealt to one army, then taken from that army by its own loss order.
 * Hits are split in proportion to army size (the next hit goes to the army that has absorbed the fewest hits
 * relative to its size; ties go to the larger army, then by origin id). The kept land unit (if any) is the very
 * last casualty of the whole attack: armies that still hold other units always absorb hits first.
 */
export function armyPicker(s: GameState, loc: string, keepId?: string) {
  const taken = new Map<string, number>(), size0 = new Map<string, number>();
  return {
    pick(pool: Unit[]): Unit | undefined {
      const by = new Map<string, Unit[]>();
      for (const u of pool) (by.get(u.from) ?? by.set(u.from, []).get(u.from)!).push(u);
      for (const [k, us] of by) if (!size0.has(k)) size0.set(k, us.length);
      let cands = [...by.entries()].filter(([, us]) => us.some((u) => u.id !== keepId));
      if (!cands.length) cands = [...by.entries()];
      if (!cands.length) return undefined;
      cands.sort(([ka], [kb]) => ((taken.get(ka) ?? 0) + 1) / size0.get(ka)! - ((taken.get(kb) ?? 0) + 1) / size0.get(kb)! || size0.get(kb)! - size0.get(ka)! || ka.localeCompare(kb));
      const [key, us] = cands[0]!;
      const order = effectiveLossOrder(s, loc, key);
      const sea = isSea(loc);
      us.sort((a, b) => (a.id === keepId ? 1 : 0) - (b.id === keepId ? 1 : 0) || (sea ? tLast(a) - tLast(b) : 0) || order.indexOf(a.type) - order.indexOf(b.type) || (b.dmg > 0 ? 1 : 0) - (a.dmg > 0 ? 1 : 0) || a.id.localeCompare(b.id));
      taken.set(key, (taken.get(key) ?? 0) + 1);
      return us[0];
    },
  };
}
type Order = ((a: Unit, b: Unit) => number) | { pick: (pool: Unit[]) => Unit | undefined };
/** Give every die a target: hits get the unit they struck (in order), misses get a unit the shot went wide of. */
function assign(rolls: DieRoll[], hitTargets: string[], enemies: Unit[], subFirst = false) {
  const hits = rolls.filter((r) => r.hit);
  const rank = (r: DieRoll) => (r.type === "submarine" ? 0 : AIR_TYPES.has(r.type) ? 1 : 2);
  const ordered = subFirst ? hits.map((r, i) => [r, i] as const).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map((x) => x[0]) : hits;
  ordered.forEach((r, i) => { r.targetId = hitTargets[i]; });
  let k = 0;
  for (const r of rolls) {
    if (r.need && !r.hit && enemies.length) { r.targetId = enemies[k % enemies.length]!.id; k++; }
  }
}
const snap = (u: Unit): UnitSnap => ({ id: u.id, type: u.type, owner: u.owner, dmg: u.dmg });
export const snapshot = (us: Unit[]) => us.map(snap);
function applyHits(s: GameState, side: Unit[], hits: number, noAir: boolean, log: Casualty[] | undefined, order: Order, targets?: string[], noSub = false): number {
  let applied = 0;
  for (let i = 0; i < hits; i++) {
    const pool = side.filter((u) => s.units.includes(u) && (!noAir || def(u.type).dom !== "air") && (!noSub || u.type !== "submarine"));
    const t = typeof order === "function" ? pool.sort(order)[0] : order.pick(pool);
    if (!t) break;
    applied++;
    targets?.push(t.id);
    if (t.dmg + 1 >= def(t.type).hp) {
      log?.push({ unitId: t.id, type: t.type, owner: t.owner, fate: "destroyed" });
      // aircraft aboard a sunk carrier go down with it, and count as losses
      for (const c of cargoOf(s, t.id)) if (def(c.type).dom === "air") log?.push({ unitId: c.id, type: c.type, owner: c.owner, fate: "destroyed" });
      removeUnit(s, t.id);
    }
    else { t.dmg += 1; log?.push({ unitId: t.id, type: t.type, owner: t.owner, fate: "damaged" }); }
  }
  return applied;
}

const enemyDestroyer = (side: Unit[]) => side.some((u) => u.type === "destroyer");

/** Subs of one side that could dive now (after at least one round at sea, and only if the other side has no destroyer). */
export function submergeable(s: GameState, loc: string, side: "attacker" | "defender"): Unit[] {
  if (!isSea(loc) || !(s.battles[loc]?.round)) return [];
  const { atk, dfn } = battleSides(s, loc);
  const mine = side === "attacker" ? atk : dfn, theirs = side === "attacker" ? dfn : atk;
  if (theirs.some((u) => u.type === "destroyer")) return [];
  return mine.filter((u) => u.type === "submarine");
}
/** Simple bot rule for the defender: dive when the defending fleet is worth less than the attackers. */
export function defenderShouldDive(s: GameState, loc: string): boolean {
  if (!submergeable(s, loc, "defender").length) return false;
  const { atk, dfn } = battleSides(s, loc);
  const worth = (us: Unit[]) => us.reduce((n, u) => n + def(u.type).cost, 0);
  return worth(dfn) < worth(atk);
}
export function battleSides(s: GameState, loc: string) {
  const team = powerTeam(s.active);
  const atk = s.units.filter((u) => u.loc === loc && !u.loadedOn && !u.raiding && !u.submerged && unitTeam(u) === team);
  const dfn = hostileAt(s, loc, team);
  return { atk, dfn };
}

/** Attackers that may withdraw: everything except units that landed from ships this turn. */
export function retreaters(s: GameState, loc: string): Unit[] {
  return battleSides(s, loc).atk.filter((u) => !u.unloaded && u.from !== loc);
}
/** Where one unit may fall back to: a neighbouring territory held by its side (or a clear sea zone). */
export function retreatFor(s: GameState, u: Unit, loc: string): string[] {
  const team = powerTeam(s.active);
  const d = def(u.type).dom;
  const out: string[] = [];
  if (d !== "sea" && !isSea(loc)) for (const r of walkNeighbors(s, loc)) {
    if (s.owners[r] === "N" || teamOf(s.owners[r] as PowerId) !== team) continue;
    if (!hostileAt(s, r, team).length) out.push(r);
  }
  if (d !== "land") {
    const seas = isSea(loc) ? seaNeighbors(loc) : (RULES.regions[loc]?.coast ?? []);
    for (const z of seas) {
      if (d === "air" && (!canUseDeck(u.type) || !unitsCarrier(s, u, z))) continue;
      if (!hostileAt(s, z, team).length) out.push(z);
    }
  }
  return out;
}
const unitsCarrier = (s: GameState, u: Unit, z: string) => s.units.some((c) => c.loc === z && unitTeam(c) === unitTeam(u) && c.type === "carrier");
/**
 * Where the aircraft of a retreating fleet would end up if the fleet falls back to `to` (sea battles only).
 * Aircraft ride along when a retreating carrier (or one already at `to`) has a free slot; otherwise each flies to the
 * nearest friendly landing within its remaining movement. Returns null when some aircraft would have nowhere to land.
 */
export function seaRetreatAir(s: GameState, loc: string, to: string): Map<string, { dest: string; cost: number }> | null {
  const out = new Map<string, { dest: string; cost: number }>();
  const team = powerTeam(s.active);
  const movers = retreaters(s, loc);
  const air = movers.filter((u) => def(u.type).dom === "air");
  if (!air.length) return out;
  const going = new Set(movers.filter((u) => def(u.type).dom === "sea").map((u) => u.id));
  const slots = new Map<string, number>(); // free carrier slots by zone
  const addSlots = (z: string, n: number) => slots.set(z, (slots.get(z) ?? 0) + n);
  for (const c of s.units) if (c.type === "carrier" && unitTeam(c) === team && c.loc !== loc && !going.has(c.id)) addSlots(c.loc, Math.max(0, carrierCapOf(s, c) - cargoOf(s, c.id).length));
  for (const c of movers) if (c.type === "carrier") addSlots(to, Math.max(0, carrierCapOf(s, c) - cargoOf(s, c.id).length));
  for (const u of air) {
    const deck = canUseDeck(u.type);
    if (deck && (slots.get(to) ?? 0) > 0) { addSlots(to, -1); out.set(u.id, { dest: to, cost: 1 }); continue; }
    let best: { dest: string; cost: number } | null = null;
    for (const [d, r] of reachable(s, u, "noncombat")) {
      if (isSea(d) && (!deck || (slots.get(d) ?? 0) <= 0)) continue;
      if (!best || r.cost < best.cost) best = { dest: d, cost: r.cost };
    }
    if (!best) return null;
    if (isSea(best.dest)) addSlots(best.dest, -1);
    out.set(u.id, best);
  }
  return out;
}
const carrierCapOf = (s: GameState, c: Unit) => (c.owner === "J" && abilities(s) ? 3 : 2);

/** Destinations the attacker may pick for a retreat from `loc`: every retreating non-air unit must be able to reach it
 *  (aircraft just fall back to the pick if they can, otherwise to a landing spot of their own).
 *  At sea the aircraft must also be able to land (on a carrier or friendly ground within reach), or the fleet can't leave them behind. */
export function retreatOptions(s: GameState, loc: string): string[] {
  const movers = retreaters(s, loc);
  const core = movers.filter((u) => def(u.type).dom !== "air");
  const group = core.length ? core : movers;
  let set: Set<string> | null = null as Set<string> | null;
  for (const u of group) {
    const o = new Set(retreatFor(s, u, loc));
    set = set ? new Set([...set].filter((d: string) => o.has(d))) : o;
  }
  const opts = set ? [...set] : [];
  if (!isSea(loc)) return opts;
  return opts.filter((to) => !!seaRetreatAir(s, loc, to));
}

/** True when the attacker has nothing in the fight that can hurt the defenders (so the battle can never end by itself). */
export function attackersHarmless(s: GameState, loc: string): boolean {
  const { atk, dfn } = battleSides(s, loc);
  if (atk.every((u) => def(u.type).atk === 0)) return true;
  // aircraft cannot find submarines without a destroyer on their own side
  if (isShipFight(loc) && dfn.length && dfn.every((u) => u.type === "submarine") && !enemyDestroyer(atk)) return atk.every((u) => def(u.type).atk === 0 || def(u.type).dom === "air");
  return false;
}

/** Roll one full round. Returns log lines and a structured breakdown for the UI. */
export function fightRound(s: GameState, loc: string): { lines: string[]; detail: RoundDetail } {
  const lines: string[] = [];
  const info = (s.battles[loc] ??= { round: 0, done: false });
  const first = info.round === 0;
  const sea = isShipFight(loc);
  let { atk, dfn } = battleSides(s, loc);
  const team = powerTeam(s.active);
  if (first) info.start = { att: snapshot(atk), def: snapshot(dfn) };
  const pol = s.policy ?? { attLandLast: false, attOrder: "cheap", defOrder: "cheap" };
  const aOrder = armyPicker(s, loc, keeper(pol, atk));
  const dOrder = makeOrder(pol.defOrder, undefined, isSea(loc));
  const detail: RoundDetail = { n: info.round + 1, pre: [], attRolls: [], defRolls: [], attCas: [], defCas: [], attLeft: [], defLeft: [] };

  if (sea) for (const u of atk) u.navalFought = true; // a ship that fights at sea cannot also shell the shore this turn
  if (first && !sea) {
    // anti-air volleys (one per side per region): the defender's gun fires at attacking aircraft, and a Mobile gun
    // that came with the assault fires at defending aircraft
    for (const side of ["defender", "attacker"] as const) {
      const gun = side === "defender" ? bestGun(dfn) : atk.find((u) => u.type === "mobile_aa_gun");
      if (!gun) continue;
      const thr = flakNeed(s, gun);
      const air = (side === "defender" ? atk : dfn).filter((u) => def(u.type).dom === "air").slice(0, gun.type === "mobile_aa_gun" ? MOBILE_FLAK_DICE : Infinity);
      if (air.length && gun.owner !== "N" && has(s, gun.owner as PowerId, "radar")) revealTech(s, gun.owner as PowerId, "radar", "anti-air guns fired with radar", loc);
      const rolls: DieRoll[] = [], cas: Casualty[] = [];
      for (const a of air) {
        const r = roll(s);
        rolls.push({ unitId: gun.id, type: gun.type, owner: gun.owner, need: thr, roll: r, hit: r <= thr, note: `at ${a.type}`, targetId: a.id });
        if (r <= thr) { cas.push({ unitId: a.id, type: a.type, owner: a.owner, fate: "destroyed" }); removeUnit(s, a.id); }
      }
      if (air.length) {
        lines.push(`Anti-air fires at ${air.length} aircraft: ${cas.length} shot down`);
        detail.pre.push({ kind: "aa", label: "Anti-air fire", side, rolls, casualties: cas });
      }
    }
    if (isAmphibious(s, loc)) {
      const ships = bombardShips(s, loc);
      const rolls: DieRoll[] = [];
      for (const sh of ships) {
        const shots = u2shots(sh);
        sh.bombarded = true;
        for (let k = 0; k < shots; k++) { const r = roll(s); const need = def(sh.type).atk; rolls.push({ unitId: sh.id, type: sh.type, owner: sh.owner, need, roll: r, hit: r <= need }); }
      }
      if (ships.length) {
        const hits = rolls.filter((r) => r.hit).length;
        const cas: Casualty[] = [];
        const tg: string[] = [];
        const n = applyHits(s, dfn, hits, false, cas, dOrder, tg);
        assign(rolls, tg, dfn);
        lines.push(`Bombardment by ${ships.map((x) => x.type).join(", ")}: ${rolls.length} shot${rolls.length === 1 ? "" : "s"}, ${hits} hit${hits === 1 ? "" : "s"}, ${n} defender${n === 1 ? "" : "s"} lost`);
        detail.pre.push({ kind: "bombard", label: "Naval bombardment", side: "attacker", rolls, casualties: cas });
      }
    }
    ({ atk, dfn } = battleSides(s, loc));
  }

  const rollSide = (side: Unit[], enemies: Unit[], attacking: boolean, filter: (u: Unit) => boolean) => {
    let subHits = 0, hits = 0, airHits = 0;
    const rolls: DieRoll[] = [];
    // aircraft cannot find submarines at sea unless their own side has a destroyer in the battle
    const blind = sea && !enemyDestroyer(side) && enemies.some((e) => e.type === "submarine");
    const art = side.filter((u) => u.type === "artillery").length;
    let boost = attacking ? art : 0;
    for (const u of side.filter(filter)) {
      const c = { loc, round: info.round, enemies, pairBoost: false };
      if (attacking && u.type === "infantry" && boost > 0) { c.pairBoost = true; boost--; }
      const need = statFor(s, u, attacking, c);
      if (need > 0) {
        const r = roll(s);
        const hit = r <= need;
        const air = def(u.type).dom === "air";
        rolls.push({ unitId: u.id, type: u.type, owner: u.owner, need, roll: r, hit, note: c.pairBoost ? "artillery support" : !attacking && u.owner === "R" && abilities(s) && !sea && s.owners[loc] === "R" && seasonOf(s.round).winter ? "Russian Winter" : air && blind ? "no destroyer: cannot hit submarines" : undefined });
        if (hit) { if (u.type === "submarine") subHits++; else if (air) airHits++; else hits++; }
      } else rolls.push({ unitId: u.id, type: u.type, owner: u.owner, need: 0, roll: 0, hit: false });
    }
    return { hits, subHits, airHits, rolls };
  };

  const firstStrike = (u: Unit, enemies: Unit[]) => u.type === "submarine" && !enemyDestroyer(enemies);

  let killedD = 0, killedA = 0;
  if (sea) {
    const aFS = rollSide(atk, dfn, true, (u) => firstStrike(u, dfn));
    const dFS = rollSide(dfn, atk, false, (u) => firstStrike(u, atk));
    const dCas: Casualty[] = [], aCas: Casualty[] = [];
    const tD: string[] = [], tA: string[] = [];
    killedD += applyHits(s, dfn, aFS.subHits + aFS.hits, true, dCas, dOrder, tD);
    killedA += applyHits(s, atk, dFS.subHits + dFS.hits, true, aCas, aOrder, tA);
    assign(aFS.rolls, tD, dfn); assign(dFS.rolls, tA, atk);
    if (aFS.rolls.length) detail.pre.push({ kind: "first_strike", label: "Submarine first strike", side: "attacker", rolls: aFS.rolls, casualties: dCas });
    if (dFS.rolls.length) detail.pre.push({ kind: "first_strike", label: "Submarine first strike", side: "defender", rolls: dFS.rolls, casualties: aCas });
    ({ atk, dfn } = battleSides(s, loc));
  }
  const blindA = sea && !enemyDestroyer(atk), blindD = sea && !enemyDestroyer(dfn);
  const aG = rollSide(atk, dfn, true, (u) => !sea || !firstStrike(u, dfn));
  const dG = rollSide(dfn, atk, false, (u) => !sea || !firstStrike(u, atk));
  const aliveD = dfn.slice(), aliveA = atk.slice();
  const tD2: string[] = [], tA2: string[] = [];
  killedD += applyHits(s, aliveD, aG.subHits, true, detail.defCas, dOrder, tD2) + applyHits(s, aliveD, aG.airHits, false, detail.defCas, dOrder, tD2, blindA) + applyHits(s, aliveD, aG.hits, false, detail.defCas, dOrder, tD2);
  killedA += applyHits(s, aliveA, dG.subHits, true, detail.attCas, aOrder, tA2) + applyHits(s, aliveA, dG.airHits, false, detail.attCas, aOrder, tA2, blindD) + applyHits(s, aliveA, dG.hits, false, detail.attCas, aOrder, tA2);
  assign(aG.rolls, tD2, dfn, true); assign(dG.rolls, tA2, atk, true);
  detail.attRolls = aG.rolls; detail.defRolls = dG.rolls;
  lines.push(`Round ${info.round + 1}: attacker scores ${killedD} hit${killedD === 1 ? "" : "s"}, defender scores ${killedA}`);
  info.round += 1;
  const after = battleSides(s, loc);
  detail.attLeft = snapshot(after.atk); detail.defLeft = snapshot(after.dfn);
  recordLuck(s, detail);
  recordProfit(s, s.active, info.start?.def[0]?.owner ?? "N", detail, first);
  recordWarRound(s, s.active, info.start?.def[0]?.owner ?? "N", detail);
  (info.history ??= []).push(detail);
  return { lines, detail };
}
/** Is the attack on this land territory an amphibious landing (some attackers came off a transport)? */
export function isAmphibious(s: GameState, loc: string): boolean {
  if (isSea(loc)) return false;
  return battleSides(s, loc).atk.some((u) => u.unloaded && def(u.type).dom === "land");
}
/**
 * Shore bombardment: the active side's cruisers and battleships in a sea zone next to the landing
 * (clear of enemy units) that did not fight a naval battle this turn and have not bombarded yet.
 * Each fires once before round one at its attack value (cruiser 1 shot, battleship 2); hits kill defenders.
 */
export function bombardShips(s: GameState, loc: string): Unit[] {
  if (isSea(loc) || !isAmphibious(s, loc)) return [];
  const team = powerTeam(s.active);
  return regionCoast(loc).flatMap((z) => {
    if (hostileAt(s, z, team).length) return [];
    return s.units.filter((u) => u.loc === z && !u.loadedOn && u.owner === s.active && !isIcedIn(s, u) && (u.type === "cruiser" || u.type === "battleship") && !u.bombarded && !u.navalFought)
      .filter((u) => { const o = bombardOptions(s, u); const pick = s.bombardPick?.[u.id]; return o.length < 2 || !pick || !o.includes(pick) || pick === loc; });
  });
}
/**
 * Landings this ship could shell right now (land regions beside its zone with an amphibious battle not yet begun).
 * Two or more means the player chooses (a ship shells one coast only); until they choose, it shells the first one fought.
 */
export function bombardOptions(s: GameState, ship: Unit): string[] {
  if (!isSea(ship.loc) || ship.bombarded || ship.navalFought || ship.loadedOn || ship.owner !== s.active) return [];
  if (ship.type !== "cruiser" && ship.type !== "battleship") return [];
  if (hostileAt(s, ship.loc, powerTeam(s.active)).length) return [];
  return pendingBattles(s).filter((l) => !isSea(l) && regionCoast(l).includes(ship.loc) && !(s.battles[l]?.round) && isAmphibious(s, l));
}
/** Ships that can shell more than one landing and still need the player to pick. */
export function bombardChoices(s: GameState): { shipId: string; type: UnitType; at: string; options: string[]; pick?: string }[] {
  return s.units.flatMap((u) => { const o = bombardOptions(s, u); return o.length > 1 ? [{ shipId: u.id, type: u.type, at: u.loc, options: o, pick: s.bombardPick?.[u.id] }] : []; });
}
function u2shots(u: Unit) { return u.type === "battleship" ? 2 : 1; }

/** After a round: is the battle over? */
export function battleStatus(s: GameState, loc: string): "ongoing" | "attacker_won" | "defender_won" | "draw" {
  const { atk, dfn } = battleSides(s, loc);
  if (!dfn.length) return atk.length ? "attacker_won" : "draw";
  if (!atk.length) return "defender_won";
  return "ongoing";
}

export function neutralNeighborsBoost(s: GameState, region: string) {
  for (const n of walkNeighbors(s, region)) {
    if (s.owners[n] === "N" && n !== region) {
      s.units.push({ id: `u${s.nextId++}`, type: "infantry", owner: "N", loc: n, dmg: 0, moves: 0, from: n });
    }
  }
}
export { unitById, cargoOf };
void ({} as Team);

/** What each unit would roll right now (for the battle screen). */
export function previewBattle(s: GameState, loc: string) {
  const info = s.battles[loc];
  const { atk, dfn } = battleSides(s, loc);
  const round = info?.round ?? 0;
  let boost = atk.filter((u) => u.type === "artillery").length;
  const sea = isShipFight(loc);
  const row = (u: Unit, attacking: boolean, enemies: Unit[]) => {
    let pair = false;
    if (attacking && u.type === "infantry" && boost > 0) { pair = true; boost--; }
    const need = statFor(s, u, attacking, { loc, round, enemies, pairBoost: pair });
    const blind = sea && def(u.type).dom === "air" && !(attacking ? atk : dfn).some((x) => x.type === "destroyer") && enemies.some((e) => e.type === "submarine");
    const note = blind ? "can't hit subs: no destroyer" : pair ? "artillery +2" : u.type === "submarine" && sea && !enemies.some((e) => e.type === "destroyer") ? "first strike" : undefined;
    return { id: u.id, type: u.type, owner: u.owner, dmg: u.dmg, need, note };
  };
  return {
    att: atk.map((u) => row(u, true, dfn)),
    def: dfn.map((u) => row(u, false, atk)),
    round, amphib: !!info?.amphibFrom, sea,
    bombard: round === 0 ? bombardShips(s, loc).map((u) => ({ id: u.id, type: u.type, owner: u.owner, shots: u2shots(u), need: def(u.type).atk })) : [],
    aa: !sea && round === 0 && ((!!bestGun(dfn) && atk.some((u) => def(u.type).dom === "air")) || (atk.some((u) => u.type === "mobile_aa_gun") && dfn.some((u) => def(u.type).dom === "air"))),
  };
}
