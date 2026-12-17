// The computer opponent. `botAction` is a pure function of the state (and a playing style), so the web app, the
// iOS app, recorded scenarios and the balance harness all drive it the same way. It only returns actions; every
// rule stays in engine.ts.
import { RULES, landNeighbors, landNeighborsAll, regionCoast, coastRegions, seaNeighbors, isSea, POWERS } from "./data";
import { apply } from "./engine";
import {
  def, isIcedIn, powerTeam, unitTeam, hostileAt, reachable, moveTargets, unitsAt, cargoOf, freeSlot, pendingBattles, hubCapacity, cargoFits,
  hasFacility, facilityMap, facilityBlock, facilityDamage, FACILITY_COST, unitCost, regionTeam, researchCost, walkNeighbors,
  canLand, incomeOf, deployOptions, canRaid,
} from "./query";
import { bombardChoices, retreaters, retreatFor, isAAType } from "./combat";
import type { Action, GameState, PowerId, Team, Unit, UnitType } from "./types";

/** How a bot likes to play. The balance harness varies these so results don't hang on one temperament. */
export interface BotStyle {
  /** Odds (our strength / theirs) wanted before starting a fight. */
  aggression: number;
  /** Relative appetite for ships, aircraft and tanks when buying. 1 is normal. */
  naval: number;
  air: number;
  armor: number;
}
export const DEFAULT_STYLE: BotStyle = { aggression: 1.05, naval: 1, air: 1, armor: 1 };

const isLand = (u: Unit) => def(u.type).dom === "land";
const isAir = (u: Unit) => def(u.type).dom === "air";
const isShip = (u: Unit) => def(u.type).dom === "sea";
const cost = (us: Unit[]) => us.reduce((a, u) => a + def(u.type).cost, 0);

/** Lanchester strength: expected hits per round times hits it takes to remove the force. */
function power(us: Unit[], attacking: boolean): number {
  let fire = 0, hp = 0;
  let paired = us.filter((u) => u.type === "artillery").length;
  for (const u of us) {
    let v = attacking ? def(u.type).atk : def(u.type).def_;
    if (attacking && u.type === "infantry" && paired > 0) { v += 2; paired--; }
    fire += v / 10;
    hp += def(u.type).hp - u.dmg;
  }
  return fire * hp;
}
/** Our odds attacking `defenders` with `attackers` (after `shots` of shore bombardment). 1 is an even fight. */
function odds(attackers: Unit[], defenders: Unit[], shots = 0): number {
  if (!defenders.length) return 99;
  if (!attackers.length) return 0;
  let d = power(defenders, false);
  if (shots) d *= Math.max(0.3, 1 - shots / defenders.length);
  let att = power(attackers, true);
  // aircraft cannot hit submarines without a destroyer beside them
  const subs = defenders.filter((u) => u.type === "submarine").length;
  if (subs && !attackers.some((u) => u.type === "destroyer")) {
    const dry = power(attackers.filter((u) => !isAir(u)), true);
    att = dry + (att - dry) * (1 - subs / defenders.length);
  }
  return d <= 0 ? 99 : Math.sqrt(att / d);
}

/** Steps over land (all borders armies can walk) from each region to the nearest enemy or neutral ground. */
function frontDistance(s: GameState, t: Team): Map<string, number> {
  const dist = new Map<string, number>();
  const q: string[] = [];
  for (const id of Object.keys(RULES.regions)) {
    if (regionTeam(s, id) !== t && s.owners[id] !== "N") { dist.set(id, 0); q.push(id); }
  }
  for (let i = 0; i < q.length; i++) {
    const c = q[i]!;
    for (const n of walkNeighbors(s, c)) if (!dist.has(n)) { dist.set(n, dist.get(c)! + 1); q.push(n); }
  }
  return dist;
}
/** Steps over water from any of `from` to every sea zone. */
function seaDistance(from: Iterable<string>): Map<string, number> {
  const d = new Map<string, number>();
  const q: string[] = [];
  for (const z of from) if (!d.has(z)) { d.set(z, 0); q.push(z); }
  for (let i = 0; i < q.length; i++) {
    const c = q[i]!;
    for (const n of seaNeighbors(c)) if (!d.has(n)) { d.set(n, d.get(c)! + 1); q.push(n); }
  }
  return d;
}
/**
 * America's second front. While Japan still has industry, the US bot keeps a share of its forces in the Pacific:
 * it builds them on the West Coast and aims its Pacific ships and transports at Japan instead of the nearest enemy.
 */
const PACIFIC = {
  power: "A" as PowerId, rival: "J" as PowerId, port: "pacific_slope",
  /** Share of each arm (warships, transports, army and air force) built for the Pacific. */
  share: { warship: 0.45, transport: 0.4, army: 0.3 },
  zones: new Set([
    "yellow_sea", "e_china", "japan_sea", "okhotsk", "jp_east", "nw_pac", "marianas_sea", "n_pac", "bering", "aleutians", "gulf_alaska",
    "pac_coast", "pac_n1", "pac_n2", "pac_n3", "pac_n4", "midway", "e_pac", "mex_pac", "hawaii", "c_pac", "wake", "pan_pac", "pac_eq_e",
    "carolines", "peru", "s_pac_e", "s_pac_c", "s_pac_w", "chile", "s_pac_s", "s_china", "celebes", "arafura", "coral", "tasman", "java_sea",
  ]),
  home: new Set(["pacific_slope", "sunward_isles", "northern_cape"]),
};
const pacificWar = (s: GameState) =>
  s.active === PACIFIC.power && s.owners[PACIFIC.port] === s.active && hasFacility(s, PACIFIC.port)
  && Object.keys(facilityMap(s)).some((id) => s.owners[id] === PACIFIC.rival);
const inPacific = (u: Unit) => PACIFIC.zones.has(u.loc) || PACIFIC.home.has(u.loc);
/** Sea zones where the Pacific fleet has work: Japanese coasts and Japanese ships. */
function rivalWaters(s: GameState): string[] {
  const coasts = Object.keys(RULES.regions).filter((id) => s.owners[id] === PACIFIC.rival).flatMap((id) => regionCoast(id)).filter((z) => PACIFIC.zones.has(z));
  const ships = s.units.filter((u) => u.owner === PACIFIC.rival && isShip(u) && PACIFIC.zones.has(u.loc)).map((u) => u.loc);
  return [...coasts, ...ships];
}
/** Should the next unit of this kind be built on the West Coast? */
function buildsWest(s: GameState, type: UnitType): boolean {
  if (!pacificWar(s)) return false;
  const arm = (ty: UnitType) => (def(ty).dom !== "sea" ? "army" : ty === "transport" ? "transport" : "warship");
  const kind = arm(type);
  let west = 0, all = 0;
  for (const u of s.units) {
    if (u.owner !== s.active || arm(u.type) !== kind) continue;
    all += def(u.type).cost;
    if (inPacific(u)) west += def(u.type).cost;
  }
  return west < (all + def(type).cost) * PACIFIC.share[kind];
}

const myHubCoasts = (s: GameState) =>
  Object.keys(facilityMap(s)).filter((id) => s.owners[id] === s.active).flatMap((id) => regionCoast(id));
/** Sea zones beside enemy-held coast: where invasions and fleets want to go. */
const enemyCoasts = (s: GameState, t: Team) =>
  Object.keys(RULES.regions).filter((id) => s.owners[id] !== "N" && regionTeam(s, id) !== t).flatMap((id) => regionCoast(id));

/** Victory points each alliance is short of winning. */
function vpGaps(s: GameState): { ours: number; theirs: number } {
  const t = powerTeam(s.active);
  let ours = s.toggles.victory_vp, theirs = s.toggles.victory_vp;
  for (const [id, g] of Object.entries(RULES.regions)) {
    if (!g.vp || s.owners[id] === "N") continue;
    if (regionTeam(s, id) === t) ours -= g.vp; else theirs -= g.vp;
  }
  return { ours, theirs };
}
/** How much more a victory city matters as either alliance closes on the win. */
function vpUrgency(s: GameState, r: string): number {
  const vp = RULES.regions[r]!.vp;
  if (!vp || s.owners[r] === "N") return 0;
  const { ours, theirs } = vpGaps(s);
  const deny = theirs <= 1 ? 25 : theirs === 2 ? 10 : 0;
  if (regionTeam(s, r) === powerTeam(s.active)) return vp * deny;
  return vp * (deny + (ours <= 1 ? 20 : ours === 2 ? 8 : 0));
}
/** Odds discount on storming an enemy victory city when a city either way decides the war. */
function vpNerve(s: GameState, r: string): number {
  if (!RULES.regions[r]!.vp || s.owners[r] === "N" || regionTeam(s, r) === powerTeam(s.active)) return 1;
  const { ours, theirs } = vpGaps(s);
  return theirs <= 1 || ours <= 1 ? 0.88 : 1;
}
export const targetValue = (s: GameState, r: string) => {
  const g = RULES.regions[r]!;
  return g.income + g.vp * 5 + vpUrgency(s, r) + (hasFacility(s, r) ? 8 : 0) + 0.5;
};
/** Regions worth holding at a cost: capitals, victory points and factories. */
const isKey = (s: GameState, loc: string) => RULES.regions[loc]!.vp > 0 || hasFacility(s, loc);

const TRANSPORT_REACH = def("transport").move;

/**
 * The strongest force any single enemy power could throw at `loc` on its next turn: troops next door (tanks from two
 * steps out through their own ground), troops afloat on transports that can sail to its coast, plus aircraft in range.
 */
export function threatTo(s: GameState, loc: string, t: Team, except?: string): Unit[] {
  const ring1 = new Set(walkNeighbors(s, loc));
  const ring2 = new Set<string>();
  for (const n of ring1) if (s.owners[n] !== "N" && regionTeam(s, n) !== t) for (const m of walkNeighbors(s, n)) if (m !== loc && !ring1.has(m)) ring2.add(m);
  const air = new Set<string>();
  let ring = [loc];
  const seen = new Set(ring);
  for (let step = 0; step < 3; step++) {
    const next: string[] = [];
    for (const c of ring) {
      const ns = isSea(c) ? [...seaNeighbors(c), ...coastRegions(c)] : [...landNeighborsAll(c), ...regionCoast(c)];
      for (const n of ns) if (!seen.has(n)) { seen.add(n); next.push(n); air.add(n); }
    }
    ring = next;
  }
  // sea zones from which a loaded transport can reach this shore on its owner's turn
  const landing = new Set(regionCoast(loc));
  for (let step = 0; step < TRANSPORT_REACH; step++) for (const z of [...landing]) for (const n of seaNeighbors(z)) landing.add(n);
  const by = new Map<string, Unit[]>();
  for (const u of s.units) {
    if (u.owner !== "N" && unitTeam(u) !== t && u.loadedOn && isLand(u) && !isAAType(u.type) && landing.has(u.loc)) {
      (by.get(u.owner) ?? by.set(u.owner, []).get(u.owner)!).push(u);
      continue;
    }
    if (u.owner === "N" || unitTeam(u) === t || u.loadedOn || u.loc === except) continue;
    const dom = def(u.type).dom;
    const hits = dom === "land" ? !isAAType(u.type) && (ring1.has(u.loc) || (u.type === "tank" && ring2.has(u.loc))) : dom === "air" && air.has(u.loc);
    if (hits) (by.get(u.owner) ?? by.set(u.owner, []).get(u.owner)!).push(u);
  }
  let worst: Unit[] = [];
  for (const us of by.values()) if (us.some(isLand) && power(us, true) > power(worst, true)) worst = us;
  return worst;
}
/** How much of an attack's strength a key region still lacks: above 0 means it would probably fall. */
function shortfall(s: GameState, loc: string, t: Team, defenders: Unit[]): boolean {
  const foes = threatTo(s, loc, t);
  return foes.length > 0 && odds(foes, defenders) > 0.85;
}
/**
 * Land units of ours that are free to leave: everything not needed to hold a key region. When they are leaving to
 * attack `target`, the troops standing there are not a reason to stay: the attack is what deals with them.
 */
function spare(s: GameState, units: Unit[], t: Team, target?: string): Unit[] {
  const by = new Map<string, Unit[]>();
  for (const u of units) if (isLand(u) && !u.loadedOn) (by.get(u.loc) ?? by.set(u.loc, []).get(u.loc)!).push(u);
  const keep = new Set<string>();
  for (const [loc] of by) {
    if (!isKey(s, loc) || regionTeam(s, loc) !== t || hostileAt(s, loc, t).length) continue;
    const here = unitsAt(s, loc).filter((x) => unitTeam(x) === t && !isShip(x));
    // the best defenders stay
    const land = here.filter((x) => x.owner === s.active && isLand(x)).sort((a, b) => def(b.type).def_ / def(b.type).cost - def(a.type).def_ / def(a.type).cost || a.id.localeCompare(b.id));
    const stay = here.filter((x) => !land.includes(x));
    const foes = threatTo(s, loc, t, target);
    let i = 0;
    // always a token guard, then as many as it takes to make the attack a bad bet
    do { if (land[i]) { keep.add(land[i]!.id); stay.push(land[i]!); } i++; } while (i < land.length && foes.length && odds(foes, stay) > 0.85);
  }
  return units.filter((u) => !keep.has(u.id));
}

/** Units of ours that could join an attack on `loc` this attack-move phase. */
function canReach(s: GameState, movable: Map<string, Set<string>>, loc: string): Unit[] {
  return s.units.filter((u) => movable.get(u.id)?.has(loc));
}

const move = (units: Unit[], to: string): Action => ({ type: "move", unitIds: units.map((u) => u.id), to });
/** Move one origin's worth of `units` to `to`; the rest follow on the next call. */
const moveGroup = (units: Unit[], to: string): Action => move(units.filter((u) => u.loc === units[0]!.loc && !!u.loadedOn === !!units[0]!.loadedOn), to);

/** Where every one of our units could move right now. */
function movement(s: GameState): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const u of s.units) {
    if (u.owner !== s.active || u.raidPending || (u.moves <= 0 && !u.loadedOn)) continue;
    const m = moveTargets(s, u, true);
    if (m.size) out.set(u.id, new Set(m.keys()));
  }
  return out;
}
/** Would an aircraft that flies to `loc` still have the range to get somewhere safe afterwards? */
function flightHome(s: GameState, u: Unit, loc: string): boolean {
  const r = reachable(s, u).get(loc);
  if (!r) return false;
  const left = u.moves - r.cost;
  const t = unitTeam(u) as Team;
  let ring = [loc];
  const seen = new Set(ring);
  for (let step = 0; step < left; step++) {
    const next: string[] = [];
    for (const c of ring) {
      const ns = isSea(c) ? [...seaNeighbors(c), ...coastRegions(c)] : [...landNeighborsAll(c), ...regionCoast(c)];
      for (const n of ns) {
        if (seen.has(n)) continue;
        seen.add(n); next.push(n);
        if (n !== loc && !isSea(n) && regionTeam(s, n) === t && !hostileAt(s, n, t).length) return true;
        if (isSea(n) && unitsAt(s, n).some((c2) => c2.type === "carrier" && unitTeam(c2) === t && freeSlot(s, c2, "air", u.type))) return true;
      }
    }
    ring = next;
  }
  return false;
}

/** Extra odds wanted before a garrison leaves its post to attack the army it was guarding against. */
const ASSAULT_MARGIN = 1.08;

/** Odds wanted before a mostly-aircraft attack on warships. */
const AIR_STRIKE_ODDS = 1.5;

/** Pick the most worthwhile attack (land or sea) and move one group into it. */
function attackStep(s: GameState, style: BotStyle): Action | null {
  const p = s.active, t = powerTeam(p);
  const movable = movement(s);
  const targets = new Set<string>();
  for (const set of movable.values()) for (const l of set) targets.add(l);
  // fights already started: finish bringing up what helps
  for (const u of s.units) if (u.owner === p && u.from !== u.loc && !u.loadedOn && hostileAt(s, u.loc, t).length) targets.add(u.loc);

  let best: { units: Unit[]; to: string; score: number } | null = null;
  for (const loc of targets) {
    const sea = isSea(loc);
    const defenders = hostileAt(s, loc, t);
    const committed = s.units.filter((u) => u.owner === p && u.loc === loc && !u.loadedOn);
    if (sea ? !defenders.length : !defenders.length && regionTeam(s, loc) === t) continue;
    let joiners = canReach(s, movable, loc).filter((u) => !isAAType(u.type) && u.type !== "transport" && def(u.type).atk > 0);
    // cargo going ashore is handled by the invasion step; a lone bomber raid is handled by raidStep
    joiners = joiners.filter((u) => !u.loadedOn || isAir(u));
    joiners = joiners.filter((u) => !isAir(u) || flightHome(s, u, loc));
    joiners = joiners.filter((u) => (sea ? !isLand(u) : !isShip(u)));
    const committedHere = committed.filter((u) => def(u.type).atk > 0);
    const want = style.aggression * (!sea && s.owners[loc] === "N" ? 1.25 : 1) * (sea ? 1 : vpNerve(s, loc));
    const able = joiners;
    joiners = [...able.filter((u) => !isLand(u)), ...spare(s, able.filter(isLand), t)];
    // an army next door pins the garrisons that face it; if they are what it takes to beat it, they march
    if (!sea && defenders.some(isLand) && odds([...committedHere, ...joiners], defenders) < want) {
      const released = [...able.filter((u) => !isLand(u)), ...spare(s, able.filter(isLand), t, loc)];
      if (odds([...committedHere, ...released], defenders) >= want * ASSAULT_MARGIN) joiners = released;
    }
    if (!joiners.length) continue;
    // a Mobile gun escorts an assault on a territory that holds aircraft
    if (!sea && defenders.some((d) => isAir(d))) joiners = [...joiners, ...canReach(s, movable, loc).filter((u) => u.type === "mobile_aa_gun" && !u.loadedOn)];
    const all = [...committed, ...joiners];
    const empty = !defenders.length;
    // only land units can take ground
    if (!sea && !all.some(isLand)) continue;
    let force = joiners;
    if (empty) {
      // walk in with one cheap unit (fast ones can roll through)
      if (committed.some(isLand)) continue;
      force = joiners.filter(isLand).sort((a, b) => def(a.type).cost - def(b.type).cost).slice(0, 1);
      if (!force.length) continue;
    }
    const o = odds(all, defenders);
    const neutral = !sea && s.owners[loc] === "N";
    if (o < want) continue;
    // aircraft are dear and die to any hit: a strike that is mostly air needs clearly the better of it
    if (sea && defenders.some((u) => def(u.type).def_ > 1) && cost(all.filter(isAir)) * 2 > cost(all) && o < AIR_STRIKE_ODDS) continue;
    let value: number;
    if (sea) value = cost(defenders) / 2 + defenders.filter((u) => u.type === "transport").length * 4;
    else value = targetValue(s, loc) + cost(defenders) / 4 - (neutral ? 4 : 0);
    if (value <= 0) continue;
    // would the survivors just be wiped out on the enemy's turn, for less than we gained?
    if (!sea && !empty) {
      const counter = threatTo(s, loc, t).filter((u) => u.loc !== loc);
      const ground = all.filter(isLand);
      const kept = Math.sqrt(Math.max(0.1, 1 - 1 / (o * o)));
      const holders = ground.slice(0, Math.max(1, Math.round(ground.length * kept)));
      if (counter.length && odds(counter, holders) > 1.1 && cost(defenders) + value * 1.5 < cost(holders) * 0.8) continue;
    }
    const score = (value * Math.min(o, 3)) / (1 + (empty ? 0 : cost(defenders) / 40));
    if (!best || score > best.score) {
      // don't throw the whole air force and armoured reserve at a walkover
      let pick = force;
      if (!empty && o > want * 1.8) {
        const sorted = force.slice().sort((a, b) => def(a.type).cost - def(b.type).cost);
        const some: Unit[] = [];
        for (const u of sorted) { if (odds([...committed, ...some], defenders) >= want * 1.8) break; some.push(u); }
        pick = some;
      }
      if (pick.length) best = { units: pick, to: loc, score };
    }
  }
  return best ? moveGroup(best.units, best.to) : null;
}

const CARGO: UnitType[] = ["infantry", "artillery", "tank"];
const boatsOf = (s: GameState, p: PowerId) => s.units.filter((u) => u.owner === p && u.type === "transport" && !u.offloaded);
const aboard = (s: GameState, tr: Unit) => cargoOf(s, tr.id).filter((u) => u.owner === s.active && isLand(u));
/** Clear sea zones beside `r` that this transport is in or can sail to now. */
function berths(s: GameState, tr: Unit, r: string, sail: Map<string, Set<string>>): string[] {
  const t = powerTeam(s.active);
  return regionCoast(r).filter((z) => (z === tr.loc || !!sail.get(tr.id)?.has(z)) && !hostileAt(s, z, t).length);
}

/**
 * Storm a shore with every boat that can get there: troops from all transports, aircraft in range and the guns
 * offshore count together, then the boats close up, warships take station and the troops go in.
 */
function invasionStep(s: GameState, style: BotStyle): Action | null {
  const p = s.active, t = powerTeam(p);
  const laden = boatsOf(s, p).filter((tr) => aboard(s, tr).length);
  if (!laden.length) return embarkStep(s);
  const sail = new Map(laden.map((tr) => [tr.id, new Set(moveTargets(s, tr, true).keys())]));
  const air = s.units.filter((u) => u.owner === p && isAir(u) && !u.raidPending && u.moves > 0 && u.type !== "bomber");
  const airReach = new Map(air.map((u) => [u.id, new Set(moveTargets(s, u, true).keys())]));
  const guns = s.units.filter((u) => u.owner === p && (u.type === "battleship" || u.type === "cruiser") && !u.navalFought && !u.bombarded && !u.loadedOn);
  let best: { r: string; boats: { tr: Unit; zones: string[] }[]; score: number } | null = null;
  for (const r of Object.keys(RULES.regions)) {
    if (!regionCoast(r).length || RULES.regions[r]!.closed) continue;
    const defenders = hostileAt(s, r, t);
    if (regionTeam(s, r) === t && !defenders.length) continue;
    // a boat that has already put troops ashore elsewhere this turn can't add to this landing
    const boats = laden.filter((tr) => !tr.landedAt || tr.landedAt === r).map((tr) => ({ tr, zones: berths(s, tr, r, sail) })).filter((x) => x.zones.length);
    const ashore = s.units.filter((u) => u.owner === p && u.loc === r && !u.loadedOn);
    if (!boats.length) continue;
    const force = [...ashore, ...boats.flatMap((x) => aboard(s, x.tr)), ...air.filter((u) => airReach.get(u.id)!.has(r))];
    const shots = guns.filter((g) => regionCoast(r).includes(g.loc) || regionCoast(r).some((z) => g.moves > 0 && g.loc !== z && moveTargets(s, g, true).has(z)))
      .reduce((n, g) => n + (g.type === "battleship" ? 1.5 : 0.6), 0);
    const o = odds(force, defenders, shots);
    const neutral = s.owners[r] === "N";
    if (o < style.aggression * (neutral ? 1.2 : 0.95) * vpNerve(s, r)) continue;
    const score = (targetValue(s, r) + cost(defenders) / 4 - (neutral ? 5 : 0)) * Math.min(o, 3);
    if (score > 0 && (!best || score > best.score)) best = { r, boats, score };
  }
  if (best) {
    const { r, boats } = best;
    for (const { tr, zones } of boats) {
      if (!zones.includes(tr.loc)) return move([tr], zones[0]!);
    }
    for (const { tr } of boats) {
      // bring the guns alongside before the first boat empties
      const escort = guns.find((g) => g.loc !== tr.loc && g.moves > 0 && hostileAt(s, r, t).length && moveTargets(s, g, true).has(tr.loc));
      if (escort) return move([escort], tr.loc);
      const go = aboard(s, tr).filter((u) => moveTargets(s, u, true).has(r));
      if (go.length) return move(go, r);
    }
  }
  return embarkStep(s);
}

/** Put idle troops aboard any empty berth, from coasts away from the fighting. */
function embarkStep(s: GameState): Action | null {
  const p = s.active, t = powerTeam(p);
  if (s.phase !== "combat_move") return null;
  const front = frontDistance(s, t);
  for (const tr of boatsOf(s, p)) {
    if (!freeSlot(s, tr, "land") || hostileAt(s, tr.loc, t).length) continue;
    // a transport loads from one territory per turn: take the coast that can fill it best
    let pool: Unit[] = [];
    const room = 2 - cargoOf(s, tr.id).length;
    const fit = (us: Unit[]) => { const out: Unit[] = []; for (const u of us) if (out.length < room && cargoFits(cargoOf(s, tr.id).map((c) => c.type), [...out.map((x) => x.type), u.type])) out.push(u); return out; };
    const worth = (us: Unit[]) => fit(us).reduce((n, u) => n + def(u.type).atk, 0);
    for (const r of coastRegions(tr.loc)) {
      if (regionTeam(s, r) !== t || ((front.get(r) ?? 99) <= 1 && !(r === PACIFIC.port && pacificWar(s)))) continue;
      const here = unitsAt(s, r).filter((u) => u.owner === p && u.moves > 0 && CARGO.includes(u.type) && moveTargets(s, u, true).has(tr.loc));
      const free = spare(s, here, t).sort((a, b) => def(b.type).atk - def(a.type).atk || a.id.localeCompare(b.id));
      if (worth(free) > worth(pool)) pool = free;
    }
    if (pool.length) { const load = fit(pool); if (load.length) return move(load, tr.loc); }
  }
  return null;
}

/** Friendly coasts worth shipping troops to: under threat, or a short march from the fighting. */
function footholds(s: GameState): Set<string> {
  const t = powerTeam(s.active);
  const front = frontDistance(s, t);
  const homeFront = Math.min(99, ...s.heldHubs.map((h) => front.get(h) ?? 99));
  return new Set(Object.keys(RULES.regions).filter((r) => {
    if (!regionCoast(r).length || s.owners[r] === "N" || regionTeam(s, r) !== t || hostileAt(s, r, t).length) return false;
    if (isKey(s, r) && shortfall(s, r, t, unitsAt(s, r).filter((x) => unitTeam(x) === t && !isShip(x)))) return true;
    const d = front.get(r) ?? 99;
    return d <= 2 && d < homeFront;
  }));
}

/** Support move for transports: land troops at a foothold, sail the loaded ones toward the war, the empty ones home. */
function convoyStep(s: GameState): Action | null {
  const p = s.active, t = powerTeam(p);
  const mine = boatsOf(s, p);
  if (!mine.length) return null;
  const places = footholds(s);
  for (const tr of mine) {
    for (const u of aboard(s, tr)) {
      const opts = [...moveTargets(s, u, true).keys()].filter((r) => places.has(r)).sort((a, b) => targetValue(s, b) - targetValue(s, a));
      if (opts[0]) return move(aboard(s, tr).filter((x) => moveTargets(s, x, true).has(opts[0]!)), opts[0]);
    }
  }
  const home = seaDistance(myHubCoasts(s));
  const war = seaDistance([...enemyCoasts(s, t), ...[...places].flatMap((r) => regionCoast(r))]);
  const rival = pacificWar(s) ? rivalWaters(s) : [];
  const pacHome = seaDistance(regionCoast(PACIFIC.port));
  const pacWar = seaDistance(rival);
  for (const tr of mine) {
    if (tr.moves <= 0) continue;
    if (isIcedIn(s, tr)) { const out = [...moveTargets(s, tr, true).keys()][0]; if (out) return move([tr], out); }
    const loaded = aboard(s, tr).length > 0;
    const pac = rival.length > 0 && inPacific(tr);
    const dist = loaded ? (pac ? pacWar : war) : pac ? pacHome : home;
    const here = dist.get(tr.loc) ?? 99;
    const opts = [...moveTargets(s, tr, true)].filter(([z]) => (dist.get(z) ?? 99) < here && !threatened(s, z, t)).sort((a, b) => dist.get(a[0])! - dist.get(b[0])!);
    if (opts[0]) return move([tr], opts[0][0]);
  }
  return null;
}

/** Send a spare bomber over an enemy factory. */
function raidStep(s: GameState): Action | null {
  const p = s.active, t = powerTeam(p);
  for (const b of s.units) {
    if (b.owner !== p || b.type !== "bomber" || b.from !== b.loc || b.moves <= 0 || b.raiding) continue;
    let best: { loc: string; v: number } | null = null;
    for (const [loc] of moveTargets(s, b, true)) {
      if (isSea(loc) || !hasFacility(s, loc) || s.owners[loc] === "N" || regionTeam(s, loc) === t) continue;
      const room = hubCapacity(s, loc);
      if (room <= 1 || !canRaid(s, [b], loc) || !flightHome(s, b, loc)) continue;
      const guns = hostileAt(s, loc, t).some((u) => isAAType(u.type)) ? 0.5 : 1;
      const v = room * guns;
      if (!best || v > best.v) best = { loc, v };
    }
    if (best) return { type: "move", unitIds: [b.id], to: best.loc, raid: true };
  }
  return null;
}

/** Threat an enemy fleet/air force poses to our ships, used to decide what to buy and where to keep ships. */
function navalBalance(s: GameState): { ours: number; theirs: number } {
  const t = powerTeam(s.active);
  let ours = 0, theirs = 0;
  for (const u of s.units) {
    if (!isShip(u) || u.type === "transport") continue;
    if (unitTeam(u) === t) { if (u.owner === s.active) ours += def(u.type).cost; }
    else if (u.owner !== "N") theirs += def(u.type).cost;
  }
  // an alliance shares the job
  const mates = POWERS.filter((q) => powerTeam(q) === t && regionCoastHubs(s, q) > 0).length || 1;
  return { ours, theirs: theirs / mates };
}
const regionCoastHubs = (s: GameState, p: PowerId) =>
  Object.keys(facilityMap(s)).filter((id) => s.owners[id] === p && regionCoast(id).length).length;

/** Does this power have to cross water to reach any enemy? */
function needsSea(s: GameState): boolean {
  const t = powerTeam(s.active);
  const front = frontDistance(s, t);
  const hubs = Object.keys(facilityMap(s)).filter((id) => s.owners[id] === s.active);
  return !hubs.some((h) => (front.get(h) ?? 99) <= 3);
}

/** Enemy warships and aircraft of the strongest single power that could strike ships launched into `z` next turn. */
function strikeAt(s: GameState, z: string, t: Team): Unit[] {
  const air = new Set([z]), sea = new Set([z]);
  let ring = [z];
  for (let step = 0; step < 3; step++) {
    const next: string[] = [];
    for (const c of ring) {
      const ns = isSea(c) ? [...seaNeighbors(c), ...coastRegions(c)] : [...landNeighborsAll(c), ...regionCoast(c)];
      for (const n of ns) if (!air.has(n)) { air.add(n); next.push(n); if (isSea(n) && step < 2) sea.add(n); }
    }
    ring = next;
  }
  const by = new Map<string, Unit[]>();
  for (const u of s.units) {
    if (u.owner === "N" || unitTeam(u) === t || def(u.type).atk <= 0) continue;
    const hits = isAir(u) ? air.has(u.loc) : isShip(u) && !u.loadedOn && sea.has(u.loc);
    if (hits) (by.get(u.owner) ?? by.set(u.owner, []).get(u.owner)!).push(u);
  }
  let worst: Unit[] = [];
  for (const us of by.values()) if (power(us, true) > power(worst, true)) worst = us;
  return worst;
}
/** How badly transports launched into `z` would fare: 0 is safe, 1 or more means the enemy would expect to sink them. */
function launchRisk(s: GameState, z: string, t: Team, ordered: UnitType[] = []): number {
  const foes = strikeAt(s, z, t);
  if (!foes.length) return 0;
  const escort = [
    ...unitsAt(s, z).filter((x) => unitTeam(x) === t && isShip(x) && x.type !== "transport"),
    ...ordered.filter((x) => def(x).dom === "sea" && x !== "transport").map((type, i) => ({ id: `order${i}`, type, owner: s.active, loc: z, dmg: 0 }) as Unit),
  ];
  return odds(foes, escort);
}
const LAUNCH_RISK = 1.3;
const launchZones = (s: GameState) => [...new Set(deployOptions(s, "transport").filter((o) => o.ok).flatMap((o) => o.seas.filter((z) => z.ok).map((z) => z.id)))];

/** What to build next, given what is already on order. */
export function nextPurchase(s: GameState, style: BotStyle): UnitType {
  const p = s.active;
  const have = (ty: UnitType) => s.units.filter((u) => u.owner === p && u.type === ty).length + s.reserve[p].filter((x) => x === ty).length;
  const owned = s.units.filter((u) => u.owner === p);
  const coastal = regionCoastHubs(s, p) > 0;
  const overseas = coastal && needsSea(s);
  const nav = navalBalance(s);
  const ordered = s.reserve[p];
  const onOrder = ordered.reduce((n, x) => n + def(x).cost, 0);
  const budget = s.credits[p] + onOrder;
  const spent = (dom: "sea" | "air") => ordered.reduce((n, x) => n + (def(x).dom === dom ? def(x).cost : 0), 0);

  // hubs under air threat get guns
  const guns = Object.keys(facilityMap(s)).filter((h) => s.owners[h] === p).length;
  if (have("aa_gun") < guns && ordered.length === 2) return "aa_gun";
  // a field gun to escort advances once the enemy fields real air power
  const enemyAir = s.units.filter((u) => u.owner !== "N" && unitTeam(u) !== powerTeam(p) && isAir(u)).length;
  if (enemyAir >= 3 && have("mobile_aa_gun") < Math.min(3, Math.ceil(enemyAir / 4)) && ordered.length >= 2 && ordered.length <= 5 && !ordered.includes("mobile_aa_gun")) return "mobile_aa_gun";

  // a land power with no fleet leaves the sea to its allies; transports are wasted while enemy ships rule it
  const atSea = coastal && (overseas || owned.some(isShip));
  if (atSea) {
    const escorted = nav.ours >= nav.theirs * 0.5 || have("transport") < 2;
    const t = powerTeam(p), zones = launchZones(s);
    const safe = (extra: UnitType[]) => !zones.length || zones.some((z) => launchRisk(s, z, t, [...ordered, ...extra]) < LAUNCH_RISK);
    if (overseas && escorted && have("transport") < Math.min(8, 2 + Math.floor(incomeOf(s, p) / 6)) && ordered.filter((x) => x === "transport").length < 2) {
      if (safe([])) return "transport";
      // the launch waters are covered by enemy guns or aircraft: buy the escort first if one would do, else no boats
      if (budget >= 16 && safe(["destroyer"])) return "destroyer";
      if (budget >= 27 && safe(["battleship"])) return "battleship";
    }
    if (!overseas && have("transport") < 1 && ordered.length === 3 && style.naval > 0.9 && safe([])) return "transport";
    const share = (overseas ? 0.35 : 0.12) * style.naval;
    if (nav.theirs > 0 && nav.ours < nav.theirs * 1.2 * style.naval && spent("sea") < budget * share) {
      if (have("carrier") * 2 > have("fighter") + 1) return "fighter";
      if (budget >= 40 && have("battleship") < 2) return "battleship";
      if (budget >= 30 && have("carrier") < 2) return "carrier";
      if (have("destroyer") <= have("submarine")) return budget >= 24 && have("cruiser") < 2 ? "cruiser" : "destroyer";
      return "submarine";
    }
  }
  // an army already waiting at home for ships is worth less than more reach
  const idle = overseas && have("infantry") + have("tank") + have("artillery") > have("transport") * 4 + 6;
  const airShare = (idle ? 0.5 : 0.22) * style.air;
  const airValue = owned.filter(isAir).reduce((n, u) => n + def(u.type).cost, 0) + spent("air");
  const total = owned.reduce((n, u) => n + def(u.type).cost, 0) + onOrder || 1;
  if (airValue / total < airShare) return have("bomber") * 3 < have("fighter") ? "bomber" : "fighter";
  const inf = have("infantry"), tanks = have("tank"), art = have("artillery");
  if (tanks < inf * 0.35 * style.armor) return "tank";
  if (art < inf * 0.3) return "artillery";
  return "infantry";
}

function purchaseStep(s: GameState, style: BotStyle): Action {
  const p = s.active;
  const hurt = s.heldHubs.find((h) => facilityDamage(s, h) > 0 && s.credits[p] > 0);
  if (hurt) return { type: "repair", at: hurt, points: Math.min(facilityDamage(s, hurt), s.credits[p]) };
  const cap = s.heldHubs.reduce((a, h) => a + hubCapacity(s, h), 0);
  const queued = s.reserve[p].length;
  if (queued < cap) {
    let pick = nextPurchase(s, style);
    if (def(pick).dom === "sea" && !deployOptions(s, pick).some((o) => o.ok)) pick = "infantry";
    if (unitCost(s, p, pick) > s.credits[p]) pick = s.credits[p] >= 8 ? "tank" : s.credits[p] >= 5 ? "artillery" : "infantry";
    if (unitCost(s, p, pick) <= s.credits[p]) return { type: "buy", unit: pick, n: 1 };
  } else if (s.credits[p] >= FACILITY_COST + 8 && Object.keys(facilityMap(s)).filter((id) => s.owners[id] === p).length < 4) {
    // production-capped and flush with credits: open another facility in the richest safe territory
    const spot = Object.entries(RULES.regions).filter(([id]) => !facilityBlock(s, id, p)).sort((x, y) => y[1].income - x[1].income)[0];
    if (spot && spot[1].income >= 3) return { type: "buildFacility", at: spot[0] };
  }
  return { type: "endPhase" };
}

/** Fight one round at a time so a losing attack can be called off. */
function combatStep(s: GameState): Action {
  const p = s.active, t = powerTeam(p);
  const loc = pendingBattles(s)[0];
  if (!loc) return { type: "endPhase" };
  const ask = bombardChoices(s).find((c) => !c.pick || !c.options.includes(c.pick));
  if (ask) return { type: "bombardTarget", shipId: ask.shipId, loc: ask.options[0]! };
  const info = s.battles[loc];
  if ((info?.round ?? 0) > 0) {
    const atk = s.units.filter((u) => u.loc === loc && !u.loadedOn && !u.raiding && unitTeam(u) === t);
    const dfn = hostileAt(s, loc, t);
    const stuck = !retreaters(s, loc).some((u) => retreatFor(s, u, loc).length);
    const hopeless = !atk.some((u) => def(u.type).atk > 0);
    const noGround = !isSea(loc) && !atk.some(isLand);
    if (!stuck && (hopeless || (noGround && odds(atk, dfn) < 1.2) || odds(atk, dfn) < 0.7)) return { type: "retreat", loc };
    // bombers and fighters alone, unable to leave: just finish it
    return { type: "fight", loc, mode: (info!.round >= 12 ? "all" : "round") };
  }
  return { type: "fight", loc, mode: "round" };
}

function supportStep(s: GameState): Action {
  const p = s.active, t = powerTeam(p);
  // aircraft home first
  for (const u of s.units) {
    if (u.owner !== p || !isAir(u)) continue;
    const ok = u.loadedOn ? true : isSea(u.loc) ? unitsAt(s, u.loc).some((c) => c.type === "carrier" && unitTeam(c) === t && freeSlot(s, c, "air", u.type)) : canLand(s, u, u.loc);
    if (ok) continue;
    const opts = [...moveTargets(s, u, true)].filter(([l]) => !isSea(l) || unitsAt(s, l).some((c) => c.type === "carrier" && unitTeam(c) === t && freeSlot(s, c, "air", u.type)));
    if (!opts.length) continue;
    // nearest the front
    const front = frontDistance(s, t);
    opts.sort((a, b) => (front.get(a[0]) ?? 9) - (front.get(b[0]) ?? 9) || a[1].cost - b[1].cost);
    return move([u], opts[0]![0]);
  }
  const front = frontDistance(s, t);
  // shore up key regions that would fall to the next enemy turn
  const keys = Object.keys(RULES.regions).filter((r) => s.owners[r] !== "N" && regionTeam(s, r) === t && isKey(s, r) && shortfall(s, r, t, unitsAt(s, r).filter((x) => unitTeam(x) === t && !isShip(x))))
    .sort((a, b) => targetValue(s, b) - targetValue(s, a));
  for (const r of keys) {
    const help = s.units.filter((u) => u.owner === p && !u.loadedOn && u.loc !== r && u.moves > 0 && !isShip(u) && moveTargets(s, u, true).has(r));
    const free = [...help.filter(isAir), ...spare(s, help.filter(isLand), t)];
    if (free.length) return moveGroup(free, r);
  }
  // Mobile guns cover the exposed industrial hubs first (no gun there yet, close to the front), the rest escort the field armies
  const enemyAirNow = s.units.some((x) => x.owner !== "N" && unitTeam(x) !== t && isAir(x));
  for (const g of s.units) {
    if (g.owner !== p || g.type !== "mobile_aa_gun" || g.loadedOn || g.moves <= 0) continue;
    const hubs = Object.keys(facilityMap(s)).filter((h) => s.owners[h] === p && (front.get(h) ?? 99) <= 3 && !unitsAt(s, h).some((x) => x.owner === p && isAAType(x.type) && x.id !== g.id));
    const here = hubs.includes(g.loc) || (unitsAt(s, g.loc).some((x) => x.owner === p && x.type === "aa_gun"));
    if (!enemyAirNow || here) continue;
    const opts = hubs.filter((h) => h !== g.loc && moveTargets(s, g, true).has(h)).sort((x, y) => (front.get(x) ?? 99) - (front.get(y) ?? 99) || x.localeCompare(y));
    if (opts[0]) return move([g], opts[0]);
  }
  // troops march to the front, or to a port if the fighting is overseas
  const overseas = needsSea(s);
  const ports = new Set<string>();
  if (overseas) for (const tr of s.units) if (tr.owner === p && tr.type === "transport") for (const r of coastRegions(tr.loc)) if (s.owners[r] === p) ports.add(r);
  if (overseas && !ports.size) for (const h of s.heldHubs) if (regionCoast(h).length) ports.add(h);
  const portDist = new Map<string, number>();
  if (overseas) {
    const q = [...ports];
    for (const r of q) portDist.set(r, 0);
    for (let i = 0; i < q.length; i++) for (const n of walkNeighbors(s, q[i]!)) if (s.owners[n] === p && !portDist.has(n)) { portDist.set(n, portDist.get(q[i]!)! + 1); q.push(n); }
  }
  const goal = (r: string) => Math.min(front.get(r) ?? 99, overseas ? (portDist.get(r) ?? 99) + 1 : 99);
  const pacific = pacificWar(s);
  for (const u of s.units) {
    if (u.owner !== p || !isLand(u) || u.loadedOn || u.moves <= 0) continue;
    // troops raised for the Pacific wait on the West Coast for their ships
    if (pacific && u.loc === PACIFIC.port) continue;
    const here = goal(u.loc);
    if (here <= 1) continue;
    if (!spare(s, [u], t).length) continue;
    const opts = [...moveTargets(s, u, true).keys()].filter((l) => !isSea(l) && goal(l) < here).sort((a, b) => goal(a) - goal(b) || a.localeCompare(b));
    if (opts[0]) {
      const group = s.units.filter((x) => x.loc === u.loc && x.owner === p && x.type === u.type && x.moves > 0 && !x.loadedOn && moveTargets(s, x, true).has(opts[0]!));
      const free = spare(s, group, t);
      return move(free.length ? free : [u], opts[0]);
    }
  }
  const convoy = convoyStep(s);
  if (convoy) return convoy;
  const home = seaDistance(myHubCoasts(s));
  const enemy = seaDistance(enemyCoasts(s, t));
  // warships: shield transports and home ports, otherwise press toward enemy coasts in company
  const rival = pacific ? rivalWaters(s) : [];
  // with a war on in two oceans, each fleet answers for its own
  const fleets = rival.length
    ? [{ pac: true, at: (u: Unit) => inPacific(u) }, { pac: false, at: (u: Unit) => !inPacific(u) }]
    : [{ pac: false, at: (_: Unit) => true }];
  for (const fleet of fleets) {
  const mine = s.units.filter((u) => u.owner === p && isShip(u) && u.type !== "transport" && fleet.at(u));
  const escortees = s.units.filter((u) => u.owner === p && u.type === "transport" && fleet.at(u)).map((u) => u.loc);
  const guard = escortees.length ? seaDistance(escortees) : fleet.pac ? seaDistance(regionCoast(PACIFIC.port)) : home;
  const strength = power(mine, true);
  const enemyStrength = power(s.units.filter((u) => isShip(u) && u.owner !== "N" && unitTeam(u) !== t && u.type !== "transport" && fleet.at(u)), false);
  const goalMap = strength > enemyStrength * 0.6 && !escortees.length ? (fleet.pac ? seaDistance(rival) : enemy) : guard;
  for (const u of mine) {
    if (u.moves <= 0) continue;
    if (isIcedIn(s, u)) { const out = [...moveTargets(s, u, true).keys()][0]; if (out) return move([u], out); }
    const here = goalMap.get(u.loc) ?? 99;
    if (here === 0) continue;
    const opts = [...moveTargets(s, u, true)].filter(([z]) => isSea(z) && (goalMap.get(z) ?? 99) < here && !threatened(s, z, t, unitsAt(s, z).filter((x) => unitTeam(x) === t).concat(u)))
      .sort((a, b) => goalMap.get(a[0])! - goalMap.get(b[0])!);
    if (opts[0]) return move([u], opts[0][0]);
  }
  }
  return { type: "endPhase" };
}
/** Would ships ending at `z` be overrun by an enemy fleet one move away? */
function threatened(s: GameState, z: string, t: Team, company: Unit[] = []): boolean {
  const near = new Set([z, ...seaNeighbors(z)]);
  const foes = s.units.filter((u) => near.has(u.loc) && !u.loadedOn && u.owner !== "N" && unitTeam(u) !== t && isShip(u) && u.type !== "transport");
  if (!foes.length) return false;
  const friends = company.length ? company : unitsAt(s, z).filter((x) => unitTeam(x) === t && isShip(x));
  return odds(foes, friends) > 1.3;
}

/** Returns the next action for the active power. */
export function botAction(s: GameState, style: BotStyle = DEFAULT_STYLE): Action {
  const p = s.active, t = powerTeam(p);
  switch (s.phase) {
    case "research": {
      const tries = s.toggles.research && s.credits[p] >= 30 && s.tech[p].length < 3 && s.credits[p] >= researchCost(s, p) ? 1 : 0;
      return { type: "research", attempts: tries };
    }
    case "purchase":
      return purchaseStep(s, style);
    case "combat_move":
      return invasionStep(s, style) ?? attackStep(s, style) ?? raidStep(s) ?? { type: "endPhase" };
    case "combat":
      return combatStep(s);
    case "noncombat":
      return supportStep(s);
    case "deploy": {
      // ships that have no free sea zone are skipped rather than blocking everything queued behind them
      for (const next of new Set(s.reserve[p])) {
        const d = def(next);
        const front = frontDistance(s, t);
        const urgent = (h: string) => (d.dom === "land" && shortfall(s, h, t, unitsAt(s, h).filter((x) => unitTeam(x) === t && !isShip(x))) ? 0 : 1);
        const west = buildsWest(s, next);
        const pref = (h: string) => (p !== PACIFIC.power || (h === PACIFIC.port) === west ? 0 : 1);
        const spots = deployOptions(s, next).filter((o) => o.ok).sort((a, b) => urgent(a.hub) - urgent(b.hub) || pref(a.hub) - pref(b.hub) || (front.get(a.hub) ?? 99) - (front.get(b.hub) ?? 99));
        const o = spots[0];
        if (!o) continue;
        if (d.dom !== "sea") return { type: "deploy", unit: next, at: o.hub };
        // transports go into the safest water on offer
        const open = o.seas.filter((z) => z.ok);
        const sz = next === "transport" ? open.map((z) => ({ z, risk: launchRisk(s, z.id, t) })).sort((a, b) => a.risk - b.risk)[0]!.z : open[0]!;
        return { type: "deploy", unit: next, at: o.hub, sea: sz.id };
      }
      return { type: "endPhase" };
    }
  }
}

/** Plays the active power's whole turn. Returns the new state. */
export function botTurn(s: GameState, maxSteps = 400, style: BotStyle = DEFAULT_STYLE): GameState {
  const who: PowerId = s.active;
  let steps = 0;
  while (!s.winner && s.active === who && steps++ < maxSteps) {
    const a = botAction(s, style);
    try { s = apply(s, a); } catch { s = apply(s, { type: "endPhase" }); }
  }
  return s;
}
