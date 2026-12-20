import { RULES, POWERS, CAPITAL_NAMES, SEA_NAMES, teamOf, isSea, regionCoast, landNeighbors, coastRegions } from "./data";
import { roll } from "./rng";
import {
  def, unitTeam, powerTeam, hostileAt, unitsAt, cargoOf, canBoardFrom, unitById, reachable, maxMoves, canLand, freeSlot, canUseDeck, airSeaBlock, hasReturn,
  incomeOf, holdsCapital, capitalIncome, vpOf, grossTeamIncome, hubCapacity, purchaseRoom, deployCapacity, unitCost, researchCost, pendingBattles, regionTeam, has, abilities,
  hasFacility, isIcedIn, seasonOf, lendLeaseStatus, arcticFreezesNext, facilityMap, facilityMax, facilityDamage, facilityBlock, FACILITY_COST, attackMoveBlock, canRaid, pendingRaids, whyCantMove,
  planBoarding, isShellShip, shellApproach,
} from "./query";
import { bombardShips, bombardOptions, bombardChoices, fightRound, battleStatus, battleSides, removeUnit, bestGun, flakNeed, neutralNeighborsBoost, retreaters, retreatFor, retreatOptions, seaRetreatAir, attackersHarmless, submergeable, defenderShouldDive } from "./combat";
import { luckOf } from "./luck";
import { recordLoot } from "./profit";
import { recordSpend, recordWarBattle, recordBattleRecord } from "./war";
import { revealTech } from "./reveal";
import { EngineError } from "./types";
import { isClean, FILTER_MESSAGE } from "./moderation";
import type { Action, DiaryKind, DiaryEntry, ResearchResult, Breakthrough, GameState, Phase, PowerId, Team, Unit, UnitType } from "./types";

const BREAKTHROUGHS: Breakthrough[] = ["long_range", "heavy_tanks", "radar", "logistics", "sonar", "fortified_hubs", "kamikaze"];
const PHASE_ORDER: Phase[] = ["research", "purchase", "combat_move", "combat", "noncombat", "deploy"];
const fail = (m: string): never => { throw new EngineError(m); };

export function newGame(seed = 1, toggles: Partial<GameState["toggles"]> = {}): GameState {
  const s: GameState = {
    version: 1,
    toggles: { ...RULES.toggles, ...toggles },
    rng: seed >>> 0,
    round: 1,
    active: POWERS[0]!,
    phase: "purchase",
    credits: {} as any, reserve: {} as any, tech: {} as any,
    owners: {}, units: [], nextId: 1,
    heldHubs: [], deployed: {}, incomeDamage: {}, noIncome: {}, neutralPaid: [], battles: {},
    ukSeaUsed: false, researchTried: false, winner: null, log: [], policy: { attLandLast: false, attOrder: "cheap", defOrder: "cheap" },
  };
  for (const p of POWERS) { s.credits[p] = 0; s.reserve[p] = []; s.tech[p] = []; }
  for (const [id, r] of Object.entries(RULES.regions)) s.owners[id] = r.owner;
  const add = (type: UnitType, owner: PowerId | "N", loc: string) =>
    s.units.push({ id: `u${s.nextId++}`, type, owner, loc, dmg: 0, moves: 0, from: loc });
  for (const [loc, us] of Object.entries(RULES.setupLand)) {
    const owner = s.owners[loc]!;
    for (const [t, n] of Object.entries(us)) for (let i = 0; i < n!; i++) add(t as UnitType, owner, loc);
  }
  for (const [loc, groups] of Object.entries(RULES.setupSea))
    for (const g of groups) for (let i = 0; i < g.n; i++) add(g.unit, g.owner, loc);
  for (const p of POWERS) s.credits[p] = incomeOf(s, p);
  for (const p of POWERS) recordStats(s, p);
  beginTurn(s);
  note(s, "note", "The war begins. Japan moves first.");
  seasonNote(s);
  s.log.push("Game begins. Japan moves first.");
  return s;
}

/** Diary line at the start of each round: the season and the state of the Arctic ice. */
export function seasonNote(s: GameState) {
  const se = seasonOf(s.round);
  if (s.toggles.arctic_winter === false) { note(s, "round", `Round ${s.round}: ${se.label}.`); return; }
  const ice = se.winter ? "The Arctic Ocean is frozen: ships cannot enter it, and ships left there cannot attack (unless an enemy blocks their exit), are easier for aircraft to hit, and must sail out to their open sea on their turn or be lost to the ice." : arcticFreezesNext(s) ? "Ice is forming: the Arctic Ocean closes to ships next round." : "The Arctic Ocean is open to shipping.";
  note(s, "round", `Round ${s.round}: ${se.label}. ${ice}`);
}
export function note(s: GameState, kind: DiaryKind, text: string, extra: Partial<DiaryEntry> = {}) {
  (s.diary ??= []).push({ round: s.round, power: s.active, kind, text, ...extra });
  if (s.diary.length > 2500) s.diary = s.diary.slice(-2000);
}
function recordStats(s: GameState, p: PowerId) {
  const mine = s.units.filter((u) => u.owner === p);
  const regions = Object.entries(s.owners).filter(([id, o]) => o === p && !isSea(id));
  const vp = regions.reduce((n, [id]) => n + (RULES.regions[id]?.vp ?? 0), 0);
  (s.history ??= []).push({ round: s.round, power: p, income: incomeOf(s, p), regions: regions.length, vp, units: mine.length, value: mine.reduce((n, u) => n + def(u.type).cost, 0), credits: s.credits[p], luck: luckOf(s, p) });
  if (s.history.length > 600) s.history = s.history.slice(-500);
}
const countText = (types: string[]) => {
  const m = new Map<string, number>(); for (const t of types) m.set(t, (m.get(t) ?? 0) + 1);
  return [...m.entries()].map(([k, n]) => `${n} ${k.replace("_", " ")}`).join(", ");
};

function beginTurn(s: GameState) {
  const p = s.active;
  s.heldHubs = Object.keys(facilityMap(s)).filter((id) => s.owners[id] === p);
  delete s.bombardPick; s.takenThisTurn = []; s.deployed = {}; s.lossOrders = {}; s.neutralPaid = []; s.battles = {}; s.ukSeaUsed = false; s.researchTried = false; s.raidLog = [];
  for (const u of s.units) {
    if (u.owner !== p) continue;
    u.dmg = 0; u.raiding = false; u.raidPending = false; u.unloaded = false; u.offloaded = false; delete u.loadedFrom; delete u.landedAt; u.bombarded = false; u.navalFought = false; u.from = u.loc;
    u.moves = maxMoves(s, u);
    if (def(u.type).dom === "land" && has(s, p, "logistics") && s.owners[u.loc] === p) u.moves += 1;
    u.m0 = u.moves;
  }
  if (abilities(s) && p === "R") {
    for (const h of s.heldHubs) {
      s.units.push({ id: `u${s.nextId++}`, type: "infantry", owner: "R", loc: h, dmg: 0, moves: 1, from: h });
    }
    if (s.heldHubs.length) note(s, "deploy", `Mass levy: ${s.heldHubs.length} free infantry raised.`);
    if (s.heldHubs.length) s.log.push(`Russia raises ${s.heldHubs.length} free infantry (mass levy).`);
  }
  s.phase = s.toggles.research ? "research" : "purchase";
}

function team(s: GameState) { return powerTeam(s.active); }

function captureRegion(s: GameState, region: string, by: PowerId) {
  const prev = s.owners[region]!;
  const orig = RULES.regions[region]!.owner;
  let nu: PowerId = by;
  if (orig !== "N" && orig !== by && teamOf(orig) === powerTeam(by)) nu = orig;
  const capitalLost = nu !== by && !holdsCapital(s, nu);
  s.owners[region] = nu;
  (s.takenThisTurn ??= []).push(region);
  note(s, "capture", `${RULES.regions[region]!.name} ${nu !== by ? `liberated and returned to ${RULES.factions[nu].name}` : `captured from ${prev === "N" ? "the neutrals" : RULES.factions[prev].name}`}.`, { loc: region });
  s.log.push(`${RULES.factions[by].name} takes ${RULES.regions[region]!.name}${nu !== by ? ` (returned to ${RULES.factions[nu].name})` : ""}.`);
  if (capitalLost) {
    for (let i = 0; i < 2; i++) s.units.push({ id: `u${s.nextId++}`, type: "infantry", owner: nu, loc: region, dmg: 0, moves: 0, from: region });
    note(s, "capture", `${RULES.factions[nu].name} has lost ${CAPITAL_NAMES[nu]}, but the people rise: 2 ${RULES.factions[nu].name} infantry appear in ${RULES.regions[region]!.name}.${holdsCapital(s, nu) ? "" : ` ${RULES.factions[nu].name} collects only half its income until it retakes ${CAPITAL_NAMES[nu]}.`}`, { loc: region });
    s.log.push(`Liberation: 2 ${RULES.factions[nu].name} infantry rise in ${RULES.regions[region]!.name}.`);
  }
  if (prev !== "N" && teamOf(prev) !== powerTeam(by)) {
    if (hasFacility(s, region) && s.toggles.loot) {
      const loot = Math.floor(s.credits[prev]! / 2);
      if (loot > 0) { s.credits[prev]! -= loot; s.credits[by] += loot; recordLoot(s, by, loot); s.log.push(`Loot: ${loot} credits seized from ${RULES.factions[prev].name}.`); }
    }
    if (abilities(s) && prev === "R" && nu !== "R") s.noIncome[region] = true;
  }
  if (nu === "R") delete s.noIncome[region];
}

function applyNeutralPenalty(s: GameState, region: string) {
  if (!s.toggles.neutral_penalty || s.neutralPaid.includes(region)) return;
  s.neutralPaid.push(region);
  const pay = Math.min(3, s.credits[s.active]);
  s.credits[s.active] -= pay;
  neutralNeighborsBoost(s, region);
  s.log.push(`Attacking neutral ${RULES.regions[region]!.name}: -${pay} credits; neighbouring neutrals reinforce.`);
}

const OFFLOADED_MSG = "This transport has already unloaded troops this turn, so it can't move again.";

const nameOf = (id: string) => RULES.regions[id]?.name ?? id;
const LOAD_MORE_MSG = (t: Unit) => `This transport already took troops from ${(t.loadedFrom ?? []).map(nameOf).join(" and ")} and has no movement left to call at another shore (each extra territory costs 1 movement).`;
const LAND_ONE_MSG = (at: string) => `A transport unloads into only one territory per turn, and this one already landed troops in ${nameOf(at)}.`;

function doMove(s: GameState, unitIds: string[], to: string, onto?: string, lossOrder?: UnitType[], raid?: boolean) {
  if (s.phase !== "combat_move" && s.phase !== "noncombat" && s.phase !== "combat") fail("You can't move in this phase");
  if (!unitIds.length) fail("No units selected");
  if (raid) {
    if (s.phase !== "combat_move") fail("Bombing raids are launched in the attack moves");
    if (!canRaid(s, unitIds.map((id) => unitById(s, id) ?? fail("Unknown unit")), to)) fail("A raid needs bombers and an enemy industrial facility");
  }
  const t = team(s);
  const movers = unitIds.map((id) => unitById(s, id) ?? fail("Unknown unit"));
  const plans = movers.map((u) => {
    if (u.offloaded) fail(OFFLOADED_MSG);
    const r = reachable(s, u).get(to);
    if (!r) fail(whyCantMove(s, u, to) ?? `${def(u.type).dom === "air" ? "Aircraft" : "Unit"} can't reach ${RULES.regions[to]?.name ?? to}`);
    const why = u.offloaded ? OFFLOADED_MSG : attackMoveBlock(s, u, to);
    if (why) fail(why);
    return { u, r: r!, used: ((u.m0 ?? u.moves) - u.moves) + r!.cost };
  });
  if (s.phase === "combat_move") for (const u of movers) if (def(u.type).dom === "air" && has(s, u.owner as PowerId, "kamikaze") && !hasReturn(s, u, to)) revealTech(s, u.owner, "kamikaze", "aircraft flew a one-way sortie", to);
  const airFull = airSeaBlock(s, movers, to);
  if (airFull) fail(airFull);
  // loaded cargo moves with its carrier, so skip carried units when their carrier is also moving
  const moving = new Set(unitIds);
  const wasCargo = new Set(plans.filter(({ u }) => u.loadedOn).map(({ u }) => u.id));
  const boarders = plans.map(({ u }) => u).filter((u) => def(u.type).dom === "land" && !u.loadedOn);
  let boardPlan: Map<string, string> | null = null;
  if (isSea(to) && boarders.length) {
    if (onto && unitById(s, onto)?.offloaded) fail("That transport has already unloaded this turn, so it can't take on new troops.");
    boardPlan = planBoarding(s, boarders, to, onto);
    if (!boardPlan) fail(boarders.length > 1 ? "That group can't all board the transports there: each carries 2 infantry, or 1 infantry and 1 heavy unit (tank, artillery or anti-air gun), never two heavy units, and a transport that already unloaded can't take more." : unitsAt(s, to).some((x) => x.type === "transport" && !x.offloaded && freeSlot(s, x, "land")) ? "A transport carries 2 infantry, or 1 infantry and 1 heavy unit (tank, artillery or anti-air gun), never two heavy units" : "No room on a transport there");
  }
  const hostileDest = hostileAt(s, to, t).length > 0;
  if (!isSea(to) && hostileDest && s.owners[to] === "N") applyNeutralPenalty(s, to);

  for (const { u, r } of plans) {
    if (moving.has(u.loadedOn ?? "") && def(u.type).dom !== "land") continue;
    delete u.submerged; // a sub that sails surfaces
    const d = def(u.type);
    const wasLoaded = u.loadedOn;
    // path replay for blitz captures
    if (d.tags.includes("blitz") && !isSea(to)) {
      const path: string[] = [];
      let cur: string | null = to;
      const rr = reachable(s, u);
      while (cur && cur !== u.loc) { path.unshift(cur); cur = rr.get(cur)?.prev ?? null; }
      for (const step of path.slice(0, -1)) {
        if (!isSea(step) && regionTeam(s, step) !== t && hostileAt(s, step, t).length === 0) captureRegion(s, step, s.active);
      }
    }
    const from = u.loc;
    if (d.dom === "land" && isSea(to)) {
      // load
      const tr = unitById(s, boardPlan?.get(u.id) ?? "") ?? null;
      if (!tr || tr.loc !== to || !freeSlot(s, tr, "land")) fail("No room on a transport there");
      if (!freeSlot(s, tr!, "land", u.type)) fail("A transport carries 2 infantry, or 1 infantry and 1 heavy unit (tank, artillery or anti-air gun), never two heavy units");
      const lf = tr!.loadedFrom ?? [];
      if (!lf.includes(u.loc)) {
        // the first shore is free; every further shore in the same sea zone costs the transport 1 movement
        if (lf.length) { if (tr!.moves < 1) fail(LOAD_MORE_MSG(tr!)); tr!.moves -= 1; }
        tr!.loadedFrom = [...lf, u.loc];
      }
      u.loc = to; u.loadedOn = tr!.id; u.moves = 0;
    } else if (d.dom === "land" && wasLoaded && s.phase === "combat_move" && hostileAt(s, u.loc, t).length) {
      // amphibious assault through a contested sea: declare now, land after the sea battle is won
      const ferry = unitById(s, wasLoaded);
      if (ferry && ferry.type === "transport") {
        if (ferry.landedAt && ferry.landedAt !== to) fail(LAND_ONE_MSG(ferry.landedAt));
        ferry.moves = 0; ferry.landedAt = to;
      }
      u.landPlan = to; u.moves = 0;
    } else if (d.dom === "land" && wasLoaded) {
      const ferry = wasLoaded ? unitById(s, wasLoaded) : undefined;
      if (ferry && ferry.type === "transport") {
        if (ferry.landedAt && ferry.landedAt !== to) fail(LAND_ONE_MSG(ferry.landedAt));
        ferry.moves = 0; ferry.offloaded = true; ferry.landedAt = to;
      }
      u.loc = to; delete u.loadedOn; u.moves = 0; u.unloaded = true;
      if (hostileAt(s, to, t).length && !s.battles[to]) s.battles[to] = { round: 0, done: false, amphibFrom: from };
      else if (hostileAt(s, to, t).length && s.battles[to] && !s.battles[to]!.amphibFrom) s.battles[to]!.amphibFrom = from;
    } else {
      u.loc = to;
      const hostile = hostileDest;
      if (d.dom === "air") {
        u.moves -= r.cost;
        if (isSea(to) && !hostile) autoLoadAir(s, u);
        else if (isSea(to)) delete u.loadedOn; else delete u.loadedOn;
      } else {
        u.moves = hostile ? 0 : u.moves - r.cost;
        if (hostile) u.moves = 0;
        else if (d.dom === "land" && regionTeam(s, to) !== t) u.moves = Math.min(u.moves, 0);
      }
      if (d.dom !== "air") delete u.loadedOn;
      if (u.type === "transport") delete u.loadedFrom; // a new sea zone: its first shore is free again
      for (const c of cargoOf(s, u.id)) c.loc = to;
    }
    void from;
  }
  // a later attack move replaces the order: a bomber sent elsewhere is no longer raiding
  if (s.phase === "combat_move") for (const { u } of plans) { u.raiding = !!raid; u.raidPending = !!raid; }
  for (const { u, used } of plans) {
    const d = def(u.type), spent = used;
    if (wasCargo.has(u.id) && d.dom === "land") continue;
    if (d.dom === "air" && spent > d.move) revealTech(s, u.owner, "long_range", "aircraft flew beyond their normal range", u.loc);
    if (d.dom === "land" && spent > d.move) revealTech(s, u.owner, "logistics", "troops covered extra ground", u.loc);
  }
  if (lossOrder?.length && hostileDest) {
    const valid = [...new Set(lossOrder)].filter((t) => t in RULES.units);
    const lo = ((s.lossOrders ??= {})[to] ??= {});
    for (const { u } of plans) lo[u.from] = valid;
  }
  // a carrier that sails to fighters waiting at sea catches them (support moves)
  if (isSea(to) && !hostileDest && s.phase === "noncombat" && plans.some(({ u }) => u.type === "carrier")) {
    for (const x of s.units) if (x.loc === to && x.owner === s.active && def(x.type).dom === "air" && !x.loadedOn) autoLoadAir(s, x);
  }
  // land units that arrive in an empty hostile-owned region capture it
  if (!isSea(to) && hostileAt(s, to, t).length === 0 && regionTeam(s, to) !== t) {
    if (plans.some(({ u }) => def(u.type).dom === "land" && !u.landPlan)) captureRegion(s, to, s.active);
  }
  // clear flak etc: none
}

/**
 * Declared landings from sea zone `zone` (or every zone) whose enemy ships are gone: the troops go ashore now and
 * start the land battle, or take an empty territory. Returns diary/report lines.
 */
function settleLandings(s: GameState, zone?: string): string[] {
  const t = team(s), out: string[] = [], landed = new Set<string>();
  for (const u of [...s.units]) {
    if (!u.landPlan || u.owner !== s.active || (zone && u.loc !== zone)) continue;
    const ferry = u.loadedOn ? unitById(s, u.loadedOn) : undefined;
    if (!ferry) { delete u.landPlan; continue; }
    if (hostileAt(s, u.loc, t).length) continue;
    const to = u.landPlan, from = u.loc;
    delete u.landPlan; delete u.loadedOn;
    u.loc = to; u.moves = 0; u.unloaded = true;
    ferry.moves = 0; ferry.offloaded = true; ferry.landedAt = to;
    landed.add(to);
    if (hostileAt(s, to, t).length) { if (!s.battles[to]) s.battles[to] = { round: 0, done: false, amphibFrom: from }; else if (!s.battles[to]!.amphibFrom) s.battles[to]!.amphibFrom = from; }
  }
  for (const to of landed) {
    out.push(`The transports unload at ${nm(to)}.`);
    if (!hostileAt(s, to, t).length && regionTeam(s, to) !== t) captureRegion(s, to, s.active);
  }
  return out;
}

function autoLoadAir(s: GameState, u: Unit) {
  const mates = unitsAt(s, u.loc).filter((x) => unitTeam(x) === unitTeam(u) && x.type === "carrier" && freeSlot(s, x, "air", u.type));
  const c = mates.find((x) => x.owner === u.owner) ?? mates[0];
  if (c) u.loadedOn = c.id; else delete u.loadedOn;
}

/** Add a finished battle to the war ledger once. `result` is from the attacker's side. */
function countBattle(s: GameState, loc: string, result: "won" | "lost" | "draw") {
  const info = s.battles[loc];
  if (!info || info.counted || !info.round) return;
  info.counted = true;
  recordWarBattle(s, s.active, info.start?.def[0]?.owner ?? "N", result);
  recordBattleRecord(s, loc, info, result);
}
/** "2 submarines from Azores and Sargasso Sea, 3 infantry from Germany (2) and Poland (1)": where each attacking unit started its turn. Movement is public, so this reveals no secret research. */
export function originsText(units: Unit[]): string {
  const byType = new Map<string, Map<string, number>>();
  for (const u of units) {
    const o = byType.get(u.type) ?? new Map<string, number>(); byType.set(u.type, o);
    o.set(u.from ?? u.loc, (o.get(u.from ?? u.loc) ?? 0) + 1);
  }
  return [...byType.entries()].map(([type, o]) => {
    const n = [...o.values()].reduce((a, b) => a + b, 0), name = `${n} ${type.replace(/_/g, " ")}${n === 1 || type === "infantry" || type === "artillery" ? "" : "s"}`;
    const parts = [...o.entries()].map(([f, k]) => (o.size > 1 && [...o.values()].some((x) => x > 1) ? `${nm(f)} (${k})` : nm(f)));
    return `${name} from ${parts.length > 1 ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}` : parts[0]}`;
  }).join("; ");
}

function runBattle(s: GameState, loc: string, all: boolean) {
  if (!pendingBattles(s).includes(loc)) fail("No battle to fight there");
  if (!s.battles[loc]?.round) {
    const { atk } = battleSides(s, loc);
    if (atk.length) note(s, "battle", `${nm(loc)} attacked by ${originsText(atk)}.`, { loc });
  }
  const lines: string[] = [];
  let guard = 0;
  do {
    lines.push(...fightRound(s, loc).lines);
    guard++;
    if (battleStatus(s, loc) !== "ongoing") break;
    // stalemate check: attackers cannot hit anything
    if (attackersHarmless(s, loc)) {
      lines.push("Attackers cannot damage the defenders; they fall back.");
      doRetreat(s, loc, true);
      s.battles[loc]!.done = true;
      break;
    }
  } while (all && guard < 80);
  const st = battleStatus(s, loc);
  const info = s.battles[loc]!;
  if (st === "attacker_won" || st === "defender_won" || st === "draw") countBattle(s, loc, st === "attacker_won" ? "won" : st === "draw" ? "draw" : "lost");
  let outcome: "attacker_won" | "defender_won" | "ongoing" | "stalemate" | "draw" = st;
  if (st === "attacker_won") {
    info.done = true;
    if (!isSea(loc)) {
      const { atk } = battleSides(s, loc);
      if (atk.some((u) => def(u.type).dom === "land") && regionTeam(s, loc) !== team(s)) captureRegion(s, loc, s.active);
    }
    lines.push(`Victory at ${nm(loc)}.`);
    if (isSea(loc)) lines.push(...settleLandings(s, loc));
  } else if (st === "draw") { info.done = true; lines.push(`Mutual destruction at ${nm(loc)}.`);
  } else if (st === "defender_won") { info.done = true; lines.push(`The attack on ${nm(loc)} fails.`); }
  if (st !== "ongoing") {
    const { atk, dfn: dem } = battleSides(s, loc);
    const aL = (info.start?.att.length ?? atk.length) - atk.length, dL = (info.start?.def.length ?? dem.length) - dem.length;
    const bomb = info.history?.[0]?.pre.find((e) => e.kind === "bombard");
    const bombTxt = bomb ? ` Naval bombardment: ${bomb.rolls.length} shot${bomb.rolls.length === 1 ? "" : "s"}, ${bomb.rolls.filter((r) => r.hit).length} hit${bomb.rolls.filter((r) => r.hit).length === 1 ? "" : "s"}, ${bomb.casualties.filter((c) => c.fate === "destroyed").length} defenders destroyed.` : "";
    const verb = st === "attacker_won" ? "won" : st === "draw" ? "ended in mutual destruction" : "was repulsed";
    note(s, "battle", `${isSea(loc) ? "Naval battle" : "Attack"} at ${nm(loc)} ${verb} after ${info.round} round${info.round === 1 ? "" : "s"}. Attacker lost ${aL}, defender lost ${dL}.${bombTxt}`, { loc, result: st === "attacker_won" ? "won" : st === "draw" ? "draw" : "lost" });
  }
  s.lastReport = { loc, attacker: s.active, round: s.round, rounds: info.round, outcome: outcome as any, lines, start: info.start, history: info.history, amphib: !!info.amphibFrom };
  s.log.push(...lines.map((l) => `[${nm(loc)}] ${l}`));
}
const nm = (loc: string) => RULES.regions[loc]?.name ?? SEA_NAMES[loc] ?? loc;

function doRetreat(s: GameState, loc: string, forced = false, to?: string) {
  const movers = retreaters(s, loc);
  if (!forced && !movers.length) fail("Units that landed from ships cannot retreat");
  if (to && !forced && !retreatOptions(s, loc).includes(to)) fail("Every retreating unit must be able to reach that territory (held by you or an ally, next to the battle)");
  if (isSea(loc) && !forced && !to) {
    const ok = retreatOptions(s, loc);
    if (!ok.length) fail("There is no clear sea zone to fall back to where every aircraft can still land");
    to = ok.find((z) => movers.some((u) => u.from === z)) ?? ok[0];
  }
  const choice = new Map<string, string>();
  const tally = new Map<string, number>();
  const atSea = isSea(loc);
  for (const u of movers) {
    if (atSea && def(u.type).dom === "air") continue; // aircraft follow the fleet (see below)
    const opts = retreatFor(s, u, loc);
    if (!opts.length) continue;
    const pick = to && opts.includes(to) ? to : opts.includes(u.from) ? u.from : opts.slice().sort((a, b) => (unitsAt(s, b).length) - (unitsAt(s, a).length))[0]!;
    choice.set(u.id, pick); tally.set(pick, (tally.get(pick) ?? 0) + 1);
  }
  if (to && !choice.size && !forced) fail("Units can only retreat to a neighbouring territory held by you or an ally");
  if (!choice.size && !forced) fail("There is nowhere safe to retreat to");
  let moved = 0;
  // at sea, aircraft follow the fleet onto a carrier or fly to the nearest landing they can reach
  const target = [...tally.keys()][0];
  const airPlan = atSea ? seaRetreatAir(s, loc, target ?? loc) ?? new Map() : new Map();
  for (const u of movers) {
    const air = airPlan.get(u.id);
    if (air) {
      u.loc = air.dest; u.moves = Math.max(0, u.moves - (air.dest === target ? 0 : air.cost)); moved++;
      continue;
    }
    const d = choice.get(u.id); if (!d) continue;
    u.loc = d; u.moves = 0; moved++;
    if (u.type === "transport") delete u.loadedFrom;
    for (const c of cargoOf(s, u.id)) { c.loc = d; delete c.landPlan; } // a fleet that falls back calls off its landings
  }
  for (const u of movers) if (def(u.type).dom === "air" && airPlan.has(u.id) && isSea(u.loc)) autoLoadAir(s, u);
  if (moved) s.battles[loc] ??= { round: 0, done: false };
  countBattle(s, loc, "lost");
  const dest = [...tally.keys()].map(nm).join(", ");
  note(s, "battle", `Attackers retreat from ${nm(loc)}${dest ? ` to ${dest}` : ""}.`, { loc, to: [...tally.keys()][0], result: "retreated" });
  s.log.push(`Attackers retreat from ${nm(loc)}.`);
}

function doBuildFacility(s: GameState, at: string) {
  if (s.phase !== "purchase") fail("Build facilities in the purchase phase");
  const p = s.active;
  const why = facilityBlock(s, at, p); if (why) fail(why);
  s.credits[p] -= FACILITY_COST; recordSpend(s, p, "facilities", FACILITY_COST);
  (s.facilities ??= facilityMap(s))[at] = { damage: 0 };
  note(s, "industry", `Built an industrial facility at ${nm(at)} (${FACILITY_COST} credits). It can deploy from next turn.`, { loc: at });
}
function doRepair(s: GameState, at: string, points: number) {
  if (s.phase !== "purchase") fail("Repair facilities in the purchase phase");
  const p = s.active;
  if (s.owners[at] !== p || !hasFacility(s, at)) fail("You can only repair your own facilities");
  const dmg = facilityDamage(s, at);
  const n = Math.min(dmg, Math.max(1, points | 0));
  if (n <= 0) fail("Nothing to repair");
  if (n > s.credits[p]) fail("Not enough credits (repairs cost 1 per point)");
  s.credits[p] -= n; recordSpend(s, p, "facilities", n);
  s.facilities![at]!.damage = dmg - n;
  note(s, "industry", `Repaired ${n} damage at ${nm(at)} for ${n} credits (capacity ${hubCapacity(s, at)}/${facilityMax(s, at)}).`, { loc: at });
}

function endPhase(s: GameState) {
  const p = s.active;
  if (s.phase === "purchase" && s.reserve[p].length) note(s, "purchase", `Purchased ${countText(s.reserve[p])}.`);
  if (s.phase === "deploy") {
    const hubs = Object.entries(s.deployed).filter(([, n]) => n > 0);
    if (hubs.length) note(s, "deploy", `Deployed ${hubs.reduce((n, [, c]) => n + c, 0)} units at ${hubs.map(([h]) => nm(h)).join(", ")}.`, { loc: hubs[0]![0] });
  }
  switch (s.phase) {
    case "combat_move": for (const b of pendingRaids(s)) { b.raidPending = false; resolveRaid(s, b); } settleLandings(s); break;
    case "combat": if (pendingBattles(s).length) fail("Resolve every battle first (fight or retreat)"); for (const u of s.units) delete u.landPlan; break;
    case "noncombat": {
      // Winter ice: a ship left in the Arctic must sail out to the nearest open sea this turn, or it is crushed by the ice
      // (spared only when every way out is blocked by enemy ships).
      for (const u of [...s.units]) {
        if (u.owner !== p || !s.units.includes(u) || !isIcedIn(s, u)) continue;
        if (!reachable(s, u, "noncombat").size) continue; // boxed in by enemy ships: spared
        note(s, "note", `A ${u.type} was left in the frozen ${nm(u.loc)} and was crushed by the ice.`, { loc: u.loc });
        s.log.push(`A ${u.type} of ${RULES.factions[p].name} was lost to the ice at ${nm(u.loc)}.`);
        removeUnit(s, u.id);
      }
      for (const u of [...s.units]) {
        if (u.owner !== p || def(u.type).dom !== "air") continue;
        if (isSea(u.loc) && !u.loadedOn) autoLoadAir(s, u);
        const ok = u.loadedOn ? !!unitById(s, u.loadedOn) : canLand(s, u, u.loc);
        if (!ok) { note(s, "note", `A ${u.type} ran out of fuel at ${nm(u.loc)} and was lost.`, { loc: u.loc }); s.log.push(`A ${u.type} of ${RULES.factions[p].name} ran out of fuel at ${nm(u.loc)}.`); removeUnit(s, u.id); }
      }
      break;
    }
    case "deploy": {
      // Units bought but not placed are gone: their cost is not refunded (John, 2026-12-15).
      if (s.reserve[p].length) {
        note(s, "deploy", `${countText(s.reserve[p])} bought but never deployed: lost, cost not refunded.`);
        s.log.push(`${RULES.factions[p].name} left ${s.reserve[p].length} purchased unit${s.reserve[p].length > 1 ? "s" : ""} undeployed; they are lost.`);
        s.reserve[p] = [];
      }
      return endTurn(s);
    }
  }
  let i = PHASE_ORDER.indexOf(s.phase) + 1;
  if (!s.toggles.research && PHASE_ORDER[i] === "research") i++;
  s.phase = PHASE_ORDER[i]!;
  if (s.phase === "combat" && !pendingBattles(s).length) { s.phase = "combat"; }
}

const vpMet = (s: GameState, tm: Team) => s.round >= 4 && vpOf(s, tm) >= s.toggles.victory_vp;

/** Teams that currently hold the victory-point threshold. They only win if they still hold it when the round ends. */
function updateVpPending(s: GameState) {
  const now = (["Axis", "Allies"] as Team[]).filter((tm) => vpMet(s, tm));
  for (const tm of now) if (!(s.vpPending ?? []).includes(tm)) s.log.push(`${tm} hold ${vpOf(s, tm)} victory points. Victory is pending the end of the round.`);
  for (const tm of s.vpPending ?? []) if (!now.includes(tm)) s.log.push(`${tm} lost the victory-point threshold before the round ended.`);
  s.vpPending = now;
}

/** End of a full round: a team that still holds the threshold wins. If both do, more points wins, then income, else a draw. */
function resolveVpVictory(s: GameState): boolean {
  const ax = vpMet(s, "Axis"), al = vpMet(s, "Allies");
  if (!ax && !al) return false;
  const a = vpOf(s, "Axis"), b = vpOf(s, "Allies");
  let w: Team | "draw";
  if (ax && al) {
    const ia = grossTeamIncome(s, "Axis"), ib = grossTeamIncome(s, "Allies");
    w = a !== b ? (a > b ? "Axis" : "Allies") : ia !== ib ? (ia > ib ? "Axis" : "Allies") : "draw";
  } else w = ax ? "Axis" : "Allies";
  s.winner = w;
  s.winReason = ax && al ? `both alliances held the threshold at round end (${a} to ${b} victory points)` : `held ${w === "Axis" ? a : b} victory points at the end of the round`;
  return true;
}

function endTurn(s: GameState) {
  const p = s.active;
  // income
  let inc = 0;
  for (const [id, r] of Object.entries(RULES.regions)) {
    if (s.owners[id] !== p) continue;
    if (s.noIncome[id]) { delete s.noIncome[id]; continue; }
    inc += Math.max(0, r.income - (s.incomeDamage[id] ?? 0));
    delete s.incomeDamage[id];
  }
  if (!holdsCapital(s, p)) {
    const full = inc;
    inc = capitalIncome(s, p, inc);
    note(s, "income", `${CAPITAL_NAMES[p]} is not held: income halved (${full} to ${inc}).`);
  }
  if (p === "A" && abilities(s)) {
    const ll = lendLeaseStatus(s);
    if (ll.bonus > 0) {
      inc += ll.bonus - ll.aid;
      const open = ll.routes.filter((r) => r.open).length;
      note(s, "income", `Mobilisation: +${ll.bonus} credits.${ll.aid ? ` Lend-Lease sent ${ll.aid}: United Kingdom +${ll.ukAid}, Russia +${ll.ruAid}.` : ""}`);
      if (ll.aid) {
        s.credits.B += ll.ukAid; s.credits.R += ll.ruAid;
        s.log.push(`Lend-Lease: United Kingdom +${ll.ukAid}, Russia +${ll.ruAid} (${open} of ${ll.routes.length} routes open).`);
      }
    }
  }
  s.credits[p] += inc;
  note(s, "income", `Collected ${inc} credits (treasury ${s.credits[p]}).`);
  recordStats(s, p);
  s.log.push(`${RULES.factions[p].name} collects ${inc} credits.`);
  // victory
  const t = powerTeam(p);
  updateVpPending(s);
  const other: Team = t === "Axis" ? "Allies" : "Axis";
  const hubsOf = (tm: Team) => Object.keys(facilityMap(s)).filter((id) => s.owners[id] !== "N" && powerTeam(s.owners[id] as PowerId) === tm).length;
  if (hubsOf(other) === 0) { s.winner = t; s.winReason = "eliminated the enemy's hubs"; return; }
  // next power
  const idx = POWERS.indexOf(p);
  let ni = idx;
  for (let k = 0; k < POWERS.length; k++) {
    ni = (ni + 1) % POWERS.length;
    if (ni === 0) {
      if (k >= 0 && POWERS.indexOf(p) >= 0 && ni <= idx) { /* wrapped */ }
    }
    const np = POWERS[ni]!;
    if (incomeOf(s, np) > 0 || s.units.some((u) => u.owner === np)) break;
  }
  if (ni <= idx) {
    if (resolveVpVictory(s)) return;
    s.round += 1;
    if (s.round > s.toggles.turn_limit) {
      const a = grossTeamIncome(s, "Axis"), b = grossTeamIncome(s, "Allies");
      s.winner = a === b ? "draw" : a > b ? "Axis" : "Allies";
      s.winReason = `turn limit reached (income ${a} vs ${b})`;
      return;
    }
    s.log.push(`— Round ${s.round} —`);
  }
  s.active = POWERS[ni]!;
  if (ni <= idx) seasonNote(s);
  beginTurn(s);
}

function doResearch(s: GameState, attempts: number) {
  if (s.phase !== "research") fail("Not the research phase");
  if (s.researchTried) fail("Already researched this turn");
  attempts = Math.min(3, Math.max(0, attempts | 0));
  const p = s.active, cost = researchCost(s, p);
  if (attempts * cost > s.credits[p]) fail("Not enough credits");
  s.credits[p] -= attempts * cost; recordSpend(s, p, "research", attempts * cost);
  s.researchTried = true;
  const result: ResearchResult = { id: (s.lastResearch?.id ?? 0) + 1, round: s.round, power: p, cost: attempts * cost, attempts: [] };
  for (let i = 0; i < attempts; i++) {
    const r = roll(s);
    const left = BREAKTHROUGHS.filter((b) => !s.tech[p].includes(b));
    if (r <= 2 && left.length) {
      const b = left[Math.floor(((roll(s) - 1) / 10) * left.length)]!;
      s.tech[p].push(b);
      result.attempts.push({ roll: r, hit: true, tech: b });
      note(s, "research", `Research attempt ${i + 1}: rolled ${r}. Breakthrough: ${b.replace("_", " ")}! (kept secret until first used)`, { only: p });
    } else {
      result.attempts.push({ roll: r, hit: false });
      note(s, "research", `Research attempt ${i + 1}: rolled ${r} (needed 2 or less). No breakthrough.`, { only: p });
    }
  }
  if (attempts > 0) { s.lastResearch = result; note(s, "research", `${RULES.factions[p].name} funded ${attempts} research attempt${attempts > 1 ? "s" : ""}. Results are secret.`); s.log.push(`${RULES.factions[p].name} funded research.`); }
  s.phase = "purchase";
}

function doDeploy(s: GameState, unit: UnitType, at: string, sea?: string) {
  if (s.phase !== "deploy") fail("Not the deploy phase");
  const p = s.active;
  const i = s.reserve[p].indexOf(unit);
  if (i < 0) fail("No such unit in reserve");
  if (!s.heldHubs.includes(at) || s.owners[at] !== p) fail("Units deploy only at industrial facilities you have held since your turn began");
  if ((s.deployed[at] ?? 0) >= hubCapacity(s, at)) fail(hubCapacity(s, at) === 0 ? "That facility is too damaged to produce" : "That facility is at capacity this turn");
  let loc = at;
  if (def(unit).dom === "sea") {
    if (!sea) fail(`Pick a sea zone beside ${nm(at)} for the ${unit}`);
    if (!regionCoast(at).includes(sea!)) fail(`${nm(sea!)} doesn't border ${nm(at)}. Ships deploy to a sea zone beside the facility (${regionCoast(at).map(nm).join(", ") || "none: it is landlocked"}).`);
    if (hostileAt(s, sea!, team(s)).length) fail(`Enemy ships in ${nm(sea!)} block that sea zone`);
    loc = sea!;
  }
  let carrier: Unit | undefined;
  if (def(unit).dom === "air" && sea) {
    if (!canUseDeck(unit)) fail("Bombers can't be placed on carriers; deploy them on land. Only fighters use carrier decks.");
    // Fighters may go straight onto a carrier with free deck space in a sea zone beside the facility,
    // including a carrier deployed this turn (John, 2026-12-16).
    if (!regionCoast(at).includes(sea)) fail(`${nm(sea)} doesn't border ${nm(at)}. Aircraft can be placed on carriers only in a sea zone beside the facility.`);
    if (hostileAt(s, sea, team(s)).length) fail(`Enemy ships in ${nm(sea)} block that sea zone`);
    carrier = unitsAt(s, sea).find((c) => c.owner === p && c.type === "carrier" && freeSlot(s, c, "air", unit)) ?? unitsAt(s, sea).find((c) => unitTeam(c) === team(s) && c.type === "carrier" && freeSlot(s, c, "air", unit));
    if (!carrier) fail(`No friendly carrier with free deck space in ${nm(sea)}`);
    loc = sea;
  }
  s.reserve[p].splice(i, 1);
  s.deployed[at] = (s.deployed[at] ?? 0) + 1;
  s.units.push({ id: `u${s.nextId++}`, type: unit, owner: p, loc, dmg: 0, moves: 0, from: loc, ...(carrier ? { loadedOn: carrier.id } : {}) });
}

export const CHAT_MAX = 280;
/** Chat is out-of-band: allowed from any power at any time, never touches the rules state. */
function applyChat(prev: GameState, a: Extract<Action, { type: "chat" }>): GameState {
  const text = String(a.text ?? "").replace(/\s+/g, " ").trim().slice(0, CHAT_MAX);
  if (!text) throw new EngineError("Write a message first");
  if (!RULES.factions[a.from]) throw new EngineError("Unknown sender");
  if (!isClean(text)) throw new EngineError(FILTER_MESSAGE);
  if (a.channel !== "all" && a.channel !== "team") throw new EngineError("Unknown channel");
  const chat = [...(prev.chat ?? [])];
  const id = (chat[chat.length - 1]?.id ?? 0) + 1;
  chat.push({ id, round: prev.round, from: a.from, channel: a.channel, text, at: Date.now() });
  return { ...prev, chat: chat.slice(-400) };
}

export function apply(prev: GameState, a: Action): GameState {
  if (a.type === "chat") return applyChat(prev, a);
  if (prev.winner) throw new EngineError("The game is over");
  const s = structuredClone(prev) as GameState;
  const p = s.active;
  switch (a.type) {
    case "research": doResearch(s, a.attempts); break;
    case "buy": {
      if (s.phase !== "purchase") fail("Not the purchase phase");
      const n = Math.max(1, a.n | 0), c = unitCost(s, p, a.unit) * n;
      if (c > s.credits[p]) fail("Not enough credits");
      const room = purchaseRoom(s, p);
      if (n > room) fail(room === 0 ? `Your facilities can't deploy any more units this turn (capacity ${deployCapacity(s, p)}, ${s.reserve[p].length} already bought)` : `Your facilities can deploy only ${room} more unit${room > 1 ? "s" : ""} this turn`);
      s.credits[p] -= c; recordSpend(s, p, "units", c);
      for (let i = 0; i < n; i++) s.reserve[p].push(a.unit);
      break;
    }
    case "unbuy": {
      if (s.phase !== "purchase") fail("Not the purchase phase");
      for (let i = 0; i < Math.max(1, a.n | 0); i++) {
        const k = s.reserve[p].indexOf(a.unit);
        if (k < 0) fail("Nothing to refund");
        s.reserve[p].splice(k, 1);
        s.credits[p] += unitCost(s, p, a.unit); recordSpend(s, p, "units", -unitCost(s, p, a.unit));
      }
      break;
    }
    case "move": {
      const movers = a.unitIds.map((id) => prev.units.find((u) => u.id === id)).filter((u): u is Unit => !!u);
      if (!isSea(a.to) && !a.raid && s.phase === "combat_move" && movers.length && movers.every(isShellShip)) {
        // cruisers and battleships name the coast they will shell and sail to the nearest sea zone that can bombard it
        const groups = new Map<string, string[]>();
        for (const u of a.unitIds.map((id) => unitById(s, id) ?? fail("Unknown unit"))) {
          if (u.offloaded) fail(OFFLOADED_MSG);
          const ap = shellApproach(s, u, a.to);
          if (!ap) return fail(`${u.type === "cruiser" ? "A cruiser" : "A battleship"} can't get to a quiet sea zone beside ${nm(a.to)} to shell it`);
          (groups.get(ap.zone) ?? groups.set(ap.zone, []).get(ap.zone)!).push(u.id);
        }
        for (const [zone, ids] of groups) {
          const who = ids.map((id) => unitById(s, id)!);
          const at = who[0]!.loc;
          if (zone !== at) doMove(s, ids, zone);
          for (const id of ids) (s.bombardPick ??= {})[id] = a.to;
          note(s, "move", zone === at ? `${countText(who.map((u) => u.type))} in ${nm(at)} will shell ${nm(a.to)}.` : `Sent ${countText(who.map((u) => u.type))} from ${nm(at)} to ${nm(zone)} to shell ${nm(a.to)}.`, { loc: at, to: zone });
        }
        break;
      }
      doMove(s, a.unitIds, a.to, a.onto, a.lossOrder, a.raid);
      if (movers.length && a.raid) note(s, "move", `Sent ${countText(movers.map((u) => u.type))} from ${nm(movers[0]!.loc)} to bomb the facility at ${nm(a.to)}.`, { loc: movers[0]!.loc, to: a.to });
      else if (movers.length) note(s, "move", `${s.phase === "combat_move" ? "Advanced" : "Moved"} ${countText(movers.map((u) => u.type))} from ${nm(movers[0]!.loc)} to ${nm(a.to)}.`, { loc: movers[0]!.loc, to: a.to });
      break;
    }
    case "fight": {
      doPhaseGuard(s, "combat");
      // a ship that could shell two landings must be told which before any of them is fought
      const ask = bombardChoices(s).find((c) => !c.pick || !c.options.includes(c.pick));
      if (ask) fail(`Choose which landing your ${ask.type} in ${nm(ask.at)} shells (${ask.options.map(nm).join(" or ")}) before fighting`);
      runBattle(s, a.loc, a.mode === "all"); break;
    }
    case "retreat": {
      doPhaseGuard(s, "combat");
      if (!pendingBattles(s).includes(a.loc)) fail("No battle there");
      if (!(s.battles[a.loc]?.round)) fail("Fight at least one round first (use Undo to take back the move)");
      doRetreat(s, a.loc, false, a.to);
      { const inf = s.battles[a.loc]; s.lastReport = { loc: a.loc, attacker: s.active, round: s.round, rounds: inf?.round ?? 0, outcome: "retreated", lines: ["Attackers retreat."], start: inf?.start, history: inf?.history, amphib: !!inf?.amphibFrom }; }
      break;
    }
    case "submerge": {
      doPhaseGuard(s, "combat");
      if (!pendingBattles(s).includes(a.loc)) fail("No battle there");
      const subs = submergeable(s, a.loc, a.side);
      if (!subs.length) fail(isSea(a.loc) ? "No submarine can dive: fight a round first, and enemy destroyers keep subs from escaping" : "Submarines only dive at sea");
      for (const u of subs) u.submerged = true;
      const line = `${subs.length} submarine${subs.length === 1 ? "" : "s"} dive${subs.length === 1 ? "s" : ""} out of the fight and vanish beneath the waves.`;
      const st = battleStatus(s, a.loc);
      const inf = s.battles[a.loc]!;
      if (st !== "ongoing") inf.done = true;
      s.log.push(`[${nm(a.loc)}] ${line}`);
      note(s, "battle", `Naval battle at ${nm(a.loc)}: ${line}`, { loc: a.loc });
      s.lastReport = { loc: a.loc, attacker: s.active, round: s.round, rounds: inf.round, outcome: st === "ongoing" ? "ongoing" : st, lines: [line], start: inf.start, history: inf.history, amphib: !!inf.amphibFrom };
      break;
    }
    case "buildFacility": doBuildFacility(s, a.at); break;
    case "repair": doRepair(s, a.at, a.points); break;
    case "raid": doRaid(s, a.unitId); break;
    case "ukShip": doUkShip(s, a.unitId, a.to); break;
    case "deploy": doDeploy(s, a.unit, a.at, a.sea); break;
    case "policy": s.policy = { ...s.policy, ...a.policy }; break;
    case "bombardTarget": {
      if (s.phase !== "combat_move" && s.phase !== "combat") fail("Choose a bombardment target before the battle");
      const ship = unitById(s, a.shipId);
      if (!ship || !bombardOptions(s, ship).includes(a.loc)) fail("That ship cannot shell there");
      (s.bombardPick ??= {})[a.shipId] = a.loc;
      break;
    }
    case "lossOrder": {
      if (s.phase !== "combat_move" && s.phase !== "combat") fail("Loss orders are set before the battle");
      if (!(Object.hasOwn(RULES.regions, a.loc) || isSea(a.loc)) || !(Object.hasOwn(RULES.regions, a.from) || isSea(a.from))) fail("Unknown location");
      if ((s.battles[a.loc]?.round ?? 0) > 0) fail("The battle has already begun");
      if (!Array.isArray(a.order) || a.order.some((t) => !(t in RULES.units))) fail("Unknown unit type in loss order");
      ((s.lossOrders ??= {})[a.loc] ??= {})[a.from] = [...new Set(a.order)];
      break;
    }
    case "endPhase": endPhase(s); break;
  }
  if (s.log.length > 400) s.log = s.log.slice(-300);
  return s;
}
function doPhaseGuard(s: GameState, ph: Phase) { if (s.phase !== ph) fail(`Only in the ${ph.replace("_", " ")} phase`); }

function doRaid(s: GameState, id: string) {
  doPhaseGuard(s, "combat");
  const u = unitById(s, id);
  if (!u || u.owner !== s.active || u.type !== "bomber") fail("Only your bombers can raid");
  const b = u!;
  if (isSea(b.loc) || !hasFacility(s, b.loc) || regionTeam(s, b.loc) === team(s) || s.owners[b.loc] === "N") fail("Raids target an enemy industrial facility");
  if (b.raiding) fail("This bomber has already raided");
  b.raiding = true;
  resolveRaid(s, b);
}

/** Anti-air fire, then d6 facility damage (a facility can be wrecked to twice its capacity). */
function resolveRaid(s: GameState, b: Unit) {
  b.raiding = true;
  const rep: import("./types").RaidReport = { loc: b.loc, power: b.owner as PowerId, unitId: b.id, shotDown: false, damage: 0, capacity: 0, max: facilityMax(s, b.loc) };
  const gun = bestGun(hostileAt(s, b.loc, team(s)));
  if (gun) {
    const owner = gun.owner as PowerId;
    const radar = has(s, owner, "radar");
    if (radar) revealTech(s, owner, "radar", "anti-air guns fired with radar", b.loc);
    rep.aaNeed = flakNeed(s, gun); rep.aaRoll = roll(s);
    if (rep.aaRoll <= rep.aaNeed) {
      rep.shotDown = true; rep.capacity = hubCapacity(s, b.loc);
      removeUnit(s, b.id);
      (s.raidLog ??= []).push(rep);
      note(s, "raid", `Bomber shot down by anti-air (rolled ${rep.aaRoll}, needed ${rep.aaNeed} or less) raiding ${nm(rep.loc)}.`, { loc: rep.loc });
      s.log.push("The raiding bomber is shot down.");
      return;
    }
  }
  const d6 = roll(s, 6);
  const fac = (s.facilities ??= facilityMap(s))[b.loc]!;
  const room = Math.max(0, rep.max * 2 - fac.damage);
  rep.dice = d6; rep.damage = Math.min(d6, room);
  fac.damage += rep.damage;
  rep.capacity = hubCapacity(s, b.loc);
  (s.raidLog ??= []).push(rep);
  note(s, "raid", `Bombing raid on the facility at ${nm(rep.loc)}${rep.aaRoll !== undefined ? ` (anti-air missed, rolled ${rep.aaRoll})` : ""}: ${rep.damage} damage (capacity now ${rep.capacity} of ${rep.max}).`, { loc: rep.loc });
  s.log.push(`Bomber raids ${nm(rep.loc)}: ${rep.damage} facility damage.`);
}

function doUkShip(s: GameState, id: string, to: string) {
  if (!abilities(s) || s.active !== "B") fail("Only the UK has imperial shipping");
  if (s.phase !== "noncombat") fail("Use imperial shipping in the support move");
  if (s.ukSeaUsed) fail("Already used this turn");
  const u = unitById(s, id);
  if (!u || u.owner !== "B" || def(u.type).dom !== "land" || u.loadedOn) fail("Pick a UK land unit");
  const from = u!.loc;
  if (isSea(to) || s.owners[to] !== "B" || s.owners[from] !== "B") fail("Both regions must be UK-owned");
  if (!regionCoast(from).length || !regionCoast(to).length) fail("Both regions must be coastal");
  if (hostileAt(s, to, "Allies").length) fail("Enemy units block that region");
  u!.loc = to; u!.moves = 0; s.ukSeaUsed = true;
}

/** After a fight action, a bot-controlled defender dives its subs when losing (shared by web and iOS). */
export function botDefenderDive(game: GameState, a: Action, isBot: (p: PowerId) => boolean): GameState {
  if (a.type !== "fight" || !pendingBattles(game).includes(a.loc) || !defenderShouldDive(game, a.loc)) return game;
  const owner = submergeable(game, a.loc, "defender")[0]!.owner as PowerId;
  return isBot(owner) ? apply(game, { type: "submerge", loc: a.loc, side: "defender" }) : game;
}
export { pendingBattles, reachable };
export function currentBattleLocs(s: GameState) { return pendingBattles(s); }
void landNeighbors; void coastRegions; void unitTeam;

export interface SimResult {
  trials: number; win: number; lose: number; draw: number; rounds: number;
  attStart: Partial<Record<UnitType, number>>; defStart: Partial<Record<UnitType, number>>;
  attSurv: Partial<Record<UnitType, number>>; defSurv: Partial<Record<UnitType, number>>;
  attLossCost: number; defLossCost: number;
  /** Ships that would shell the coast before round one, and the average defenders they destroy. */
  bombard: { ships: Partial<Record<UnitType, number>>; kills: number };
}
/** Monte-Carlo the battle at `loc` with the units currently there (the attacker is the active power). */
export function simulateBattle(prev: GameState, loc: string, trials = 200, policy?: Partial<GameState["policy"]>): SimResult {
  const base = structuredClone(prev) as GameState;
  base.phase = "combat";
  // troops with a declared landing here are counted as landed (the forecast assumes their sea battle is won)
  if (!isSea(loc)) for (const u of base.units) if (u.landPlan === loc) {
    const from = u.loc;
    delete u.landPlan; delete u.loadedOn; u.loc = loc; u.unloaded = true;
    base.battles[loc] ??= { round: 0, done: false, amphibFrom: from };
  }
  if (policy) base.policy = { ...base.policy, ...policy };
  const r: SimResult = { trials, win: 0, lose: 0, draw: 0, rounds: 0, attStart: {}, defStart: {}, attSurv: {}, defSurv: {}, attLossCost: 0, defLossCost: 0, bombard: { ships: {}, kills: 0 } };
  for (const sh of bombardShips(base, loc)) r.bombard.ships[sh.type] = (r.bombard.ships[sh.type] ?? 0) + 1;
  const sides0 = battleSides(base, loc);
  const cost = (us: Unit[]) => us.reduce((a, u) => a + def(u.type).cost, 0);
  for (const u of sides0.atk) r.attStart[u.type] = (r.attStart[u.type] ?? 0) + 1;
  for (const u of sides0.dfn) r.defStart[u.type] = (r.defStart[u.type] ?? 0) + 1;
  const aCost = cost(sides0.atk), dCost = cost(sides0.dfn);
  for (let i = 0; i < trials; i++) {
    const g = structuredClone(base) as GameState;
    g.rng = (prev.rng + 104729 * (i + 1)) >>> 0;
    g.battles[loc] = { round: 0, done: false, amphibFrom: prev.battles[loc]?.amphibFrom };
    try { runBattle(g, loc, true); } catch { break; }
    const out = g.lastReport?.outcome;
    if (out === "attacker_won") r.win++; else if (out === "defender_won") r.lose++; else r.draw++;
    r.rounds += g.lastReport?.rounds ?? 0;
    r.bombard.kills += (g.lastReport?.history?.[0]?.pre.find((e) => e.kind === "bombard")?.casualties.filter((c) => c.fate === "destroyed").length ?? 0) / trials;
    const end = battleSides(g, loc);
    // units may have retreated; count only those still in the fight location
    for (const u of end.atk) r.attSurv[u.type] = (r.attSurv[u.type] ?? 0) + 1 / trials;
    for (const u of end.dfn) r.defSurv[u.type] = (r.defSurv[u.type] ?? 0) + 1 / trials;
    r.attLossCost += (aCost - cost(end.atk)) / trials;
    r.defLossCost += (dCost - cost(end.dfn)) / trials;
  }
  r.rounds /= trials; r.win /= trials; r.lose /= trials; r.draw /= trials;
  return r;
}
