import type { CanalDef } from "./data";
import { RULES, POWERS, CAPITALS, SEA_NAMES, teamOf, isSea, landNeighbors, landNeighborsAll, landNeighborsOpen, isClosed, seaNeighbors, coastRegions, regionCoast } from "./data";
import type { GameState, Phase, PowerId, Team, Unit, UnitDef, UnitType } from "./types";

export const def = (t: UnitType): UnitDef => RULES.units[t];
export const unitTeam = (u: Unit) => teamOf(u.owner);
export const powerTeam = (p: PowerId): Team => RULES.factions[p].team;
export const has = (s: GameState, p: PowerId | "N", b: import("./types").Breakthrough) => p !== "N" && s.tech[p].includes(b);
export const abilities = (s: GameState) => s.toggles.power_abilities;

export const unitsAt = (s: GameState, loc: string) => s.units.filter((u) => u.loc === loc && !u.loadedOn);
export const allAt = (s: GameState, loc: string) => s.units.filter((u) => u.loc === loc);
export const unitById = (s: GameState, id: string) => s.units.find((u) => u.id === id);
/** Units of other sides present at `loc`. Aircraft parked on carriers count: they defend their fleet. */
export const hostileAt = (s: GameState, loc: string, team: Team) =>
  s.units.filter((u) => u.loc === loc && (!u.loadedOn || def(u.type).dom === "air") && !u.submerged && unitTeam(u) !== team);
export const regionTeam = (s: GameState, loc: string) => teamOf(s.owners[loc]!);

export function carrierCap(s: GameState, c: Unit): number {
  if (c.type === "transport") return 2;
  return c.owner === "J" && abilities(s) ? 3 : 2;
}
/** A transport can take troops from `loc` if it has loaded nowhere in this zone yet, already loads from `loc`, or can pay 1 move for another shore. */
export const canBoardFrom = (t: Unit, loc: string) => !t.loadedFrom?.length || t.loadedFrom.includes(loc) || t.moves >= 1;
/** A transport that unloaded this turn is done: it can't move again, so nothing may board it either. */
export const canBoardTransport = (t: Unit, loc: string) => t.type === "transport" && !t.offloaded && !t.landedAt && canBoardFrom(t, loc);
export const cargoOf = (s: GameState, id: string) => s.units.filter((u) => u.loadedOn === id);
/** Heavy equipment: a transport carries at most one of these, never two (tank + artillery is illegal). */
export const HEAVY_CARGO = new Set<string>(["tank", "artillery", "aa_gun", "mobile_aa_gun"]);
export const isHeavy = (type: string) => HEAVY_CARGO.has(type);
/** Can `types` (land unit types about to board) join `existing` cargo on a transport? 2 infantry, or 1 infantry + 1 heavy. */
export function cargoFits(existing: string[], types: string[], cap = 2): boolean {
  const all = [...existing, ...types];
  return all.length <= cap && all.filter(isHeavy).length <= 1;
}
/**
 * Spread land units over the friendly transports in sea zone `to`, so a whole selection boards in one go.
 * Transports with the most movement left are tried first; one that already unloaded this turn is never used.
 * `onto` forces a single transport. Returns unit id -> transport id, or null when the group can't all board.
 */
export function planBoarding(s: GameState, units: Unit[], to: string, onto?: string): Map<string, string> | null {
  const team = unitTeam(units[0]!);
  let ts = unitsAt(s, to).filter((x) => unitTeam(x) === team && x.type === "transport");
  if (onto) ts = ts.filter((x) => x.id === onto);
  ts = ts.filter((x) => canBoardTransport(x, units[0]!.loc)).sort((a, b) => b.moves - a.moves);
  const load = new Map(ts.map((t) => [t.id, cargoOf(s, t.id).map((c) => c.type as string)]));
  const order = [...units].sort((a, b) => Number(isHeavy(b.type)) - Number(isHeavy(a.type)));
  const out = new Map<string, string>();
  const go = (i: number): boolean => {
    if (i === order.length) return true;
    const u = order[i]!;
    for (const t of ts) {
      if (!canBoardTransport(t, u.loc)) continue;
      const have = load.get(t.id)!;
      if (!cargoFits(have, [u.type], carrierCap(s, t))) continue;
      have.push(u.type); out.set(u.id, t.id);
      if (go(i + 1)) return true;
      have.pop(); out.delete(u.id);
    }
    return false;
  };
  return go(0) ? out : null;
}

/**
 * Transports that could each take the whole selection alone, when they differ in movement left (e.g. one has sailed a
 * zone already and one is fresh). The player is asked which to use; empty means there is nothing to ask.
 */
export function boardingChoices(s: GameState, units: Unit[], to: string): Unit[] {
  if (!units.length || !isSea(to) || units.some((u) => def(u.type).dom !== "land" || u.loadedOn)) return [];
  const team = unitTeam(units[0]!);
  const fits = unitsAt(s, to).filter((x) => unitTeam(x) === team && x.type === "transport" && planBoarding(s, units, to, x.id));
  return new Set(fits.map((t) => t.moves)).size > 1 ? fits.sort((a, b) => b.moves - a.moves) : [];
}

/** Only fighters may sit on a carrier deck; bombers never can (John, 2026-12-17). */
export const canUseDeck = (type: string) => type === "fighter";

export function freeSlot(s: GameState, c: Unit, kind: "land" | "air", type?: string) {
  if (kind === "land" && c.type !== "transport") return false;
  if (kind === "air" && (c.type !== "carrier" || (type !== undefined && !canUseDeck(type)))) return false;
  if (kind === "land" && type) return cargoFits(cargoOf(s, c.id).map((x) => x.type), [type], carrierCap(s, c));
  return cargoOf(s, c.id).length < carrierCap(s, c);
}

/** Borders armies may cross right now (impassable terrain removed unless the toggle is off). */
export const walkNeighbors = (s: GameState, loc: string) =>
  s.toggles.impassable_borders === false ? landNeighborsOpen(loc) : landNeighbors(loc);

// ---- Seasons: every round is one season, starting in spring 1942. ----
export const SEASONS = ["Spring", "Summer", "Autumn", "Winter"] as const;
export interface SeasonInfo { name: (typeof SEASONS)[number]; year: number; winter: boolean; label: string }
export function seasonOf(round: number): SeasonInfo {
  const r = Math.max(1, round) - 1;
  const name = SEASONS[r % 4]!;
  const year = 1942 + Math.floor(r / 4);
  return { name, year, winter: name === "Winter", label: `${name} ${year}` };
}
/** Is the Arctic Ocean frozen to ships this round? */
export const arcticFrozen = (s: GameState) => s.toggles.arctic_winter !== false && seasonOf(s.round).winter;
/** Will it freeze next round (a warning for planners)? */
export const arcticFreezesNext = (s: GameState) => s.toggles.arctic_winter !== false && seasonOf(s.round + 1).winter;
/** Arctic waters that freeze in winter (ships cannot enter; iced-in ships cannot fight and must sail out to the nearest open sea). */
export const ICE_ZONES = new Set(["arctic", "arctic_e", "arctic_w"]);
export const isIceZone = (z: string) => ICE_ZONES.has(z);
/** Is this ship iced in? In winter a ship left in an Arctic zone cannot attack (it still defends against aircraft) unless an enemy blocks its exit, and may only sail one step out. */
export const isIcedIn = (s: GameState, u: Unit) => def(u.type).dom === "sea" && !u.loadedOn && ICE_ZONES.has(u.loc) && arcticFrozen(s);
/** The one open sea each Arctic zone drains into (John): Barents & Kara to the Norwegian Sea, East Siberian to the Bering Sea, Canadian Arctic to the Labrador Sea (nearest open water). */
export const ICE_EXIT: Record<string, string[]> = { arctic: ["norwegian"], arctic_e: ["bering"], arctic_w: ["labrador"] };
export const iceExits = (loc: string) => ICE_EXIT[loc] ?? seaNeighbors(loc).filter((n) => !ICE_ZONES.has(n));
/** An iced-in ship whose way out is held by enemy units: it is trapped and fights normally (it may attack the blockers). */
export const isIceTrapped = (s: GameState, u: Unit) => isIcedIn(s, u) && iceExits(u.loc).every((z) => hostileAt(s, z, unitTeam(u) as Team).length > 0);
/** Aircraft hit iced-in ships this much easier in winter (sitting ducks). */
export const ICE_AIR_BONUS = 1;

export function maxMoves(s: GameState, u: Unit): number {
  const d = def(u.type);
  let m = d.move;
  if (d.dom === "air" && has(s, u.owner as PowerId, "long_range")) m += 1;
  return m;
}

export interface Reach { cost: number; prev: string | null }

/** A canal is open only to the team that owns its territory (and only while its toggle is on). */
export function canalOpenFor(s: GameState, c: CanalDef, team: Team) {
  return s.toggles[c.toggle] !== false && regionTeam(s, c.requires_owner_of) === team;
}
export function canalState(s: GameState, c: CanalDef): { enabled: boolean; team: Team } {
  return { enabled: s.toggles[c.toggle] !== false, team: regionTeam(s, c.requires_owner_of) as Team };
}
function seaEdges(s: GameState, loc: string, team: Team, air = false): string[] {
  // Winter ice: ships may sail out of the Arctic but never into or within it. Aircraft ignore the ice.
  const out = [...seaNeighbors(loc)].filter((n) => air || !ICE_ZONES.has(n) || !arcticFrozen(s));
  for (const c of RULES.canals) {
    if (!canalOpenFor(s, c, team)) continue;
    const [a, b] = c.link;
    if (loc === a) out.push(b);
    else if (loc === b) out.push(a);
  }
  return out;
}

/** Where a unit can legally go right now (shortest cost + parent for path replay). */
export function reachable(s: GameState, u: Unit, phase: Phase = s.phase): Map<string, Reach> {
  const out = new Map<string, Reach>();
  const team = unitTeam(u) as Team;
  const d = def(u.type);
  const cm = phase === "combat_move";
  const nc = phase === "noncombat";
  const cb = phase === "combat";
  if (u.owner !== s.active || u.offloaded) return out;

  // Land units riding a transport: unload only.
  if (d.dom === "land" && u.loadedOn) {
    if (!(cm || nc || cb)) return out;
    if (u.landPlan) return out; // the landing is already declared
    // enemy ships here: the landing can still be declared in the attack moves; it runs only after the sea battle is won
    const contested = hostileAt(s, u.loc, team).length > 0;
    if (contested && !cm) return out;
    const ferry = u.loadedOn ? s.units.find((x) => x.id === u.loadedOn) : undefined;
    for (const r of coastRegions(u.loc)) {
      if (ferry?.landedAt && ferry.landedAt !== r) continue; // one landing territory per turn
      const hostile = hostileAt(s, r, team).length > 0;
      const friendly = regionTeam(s, r) === team && !hostile;
      if (friendly || ((cm || cb) && u.type !== "aa_gun")) out.set(r, { cost: 1, prev: u.loc });
      else if (contested && cm && u.type !== "aa_gun") out.set(r, { cost: 1, prev: u.loc });
    }
    return out;
  }
  if (!(cm || nc)) return out;

  const queue: [string, number][] = [[u.loc, 0]];
  const seen = new Map<string, number>([[u.loc, 0]]);
  const offer = (loc: string, cost: number, prev: string) => {
    const cur = out.get(loc);
    if (!cur || cur.cost > cost) out.set(loc, { cost, prev });
  };

  if (d.dom === "land") {
    const blitz = d.tags.includes("blitz");
    while (queue.length) {
      const [loc, c] = queue.shift()!;
      if (c >= u.moves) continue;
      for (const n of walkNeighbors(s, loc)) {
        const hostile = hostileAt(s, n, team).length > 0;
        const ownerTeam = regionTeam(s, n);
        const friendly = ownerTeam === team && !hostile;
        if (friendly) {
          if (!seen.has(n) || seen.get(n)! > c + 1) {
            seen.set(n, c + 1); offer(n, c + 1, loc); queue.push([n, c + 1]);
          }
        } else if (cm && u.type !== "aa_gun") { // a fixed Anti Air Gun never enters enemy or neutral ground
          if (blitz && ownerTeam !== "N" && !hostile) {
            if (!seen.has(n)) { seen.set(n, c + 1); offer(n, c + 1, loc); queue.push([n, c + 1]); }
          } else offer(n, c + 1, loc);
        }
      }
      // loading onto a friendly transport
      if (!hostileAt(s, loc, team).length && regionTeam(s, loc) === team) {
        for (const sz of regionCoast(loc)) {
          // an enemy ship in the zone only starts a sea battle; boarding is fine during attack moves
          if (!cm && hostileAt(s, sz, team).length) continue;
          const t = unitsAt(s, sz).find((x) => unitTeam(x) === team && x.type === "transport" && freeSlot(s, x, "land") && canBoardTransport(x, loc));
          if (t) offer(sz, c + 1, loc);
        }
      }
    }
    return out;
  }

  if (d.dom === "sea") {
    if (isIcedIn(s, u)) { // iced in: one step to the nearest open water, never further, and no fighting from the ice
      if (u.moves >= 1) for (const n of iceExits(u.loc)) { const hostile = hostileAt(s, n, team).length > 0; if (!hostile || (cm && isIceTrapped(s, u))) out.set(n, { cost: 1, prev: u.loc }); }
      return out;
    }
    while (queue.length) {
      const [loc, c] = queue.shift()!;
      if (c >= u.moves) continue;
      for (const n of seaEdges(s, loc, team)) {
        const hostile = hostileAt(s, n, team).length > 0;
        if (!hostile) {
          if (!seen.has(n)) { seen.set(n, c + 1); offer(n, c + 1, loc); queue.push([n, c + 1]); }
        } else if (cm) offer(n, c + 1, loc);
      }
    }
    return out;
  }

  // air
  const start = u.loc;
  while (queue.length) {
    const [loc, c] = queue.shift()!;
    if (c >= u.moves) continue;
    const ns = isSea(loc)
      ? [...seaEdges(s, loc, team, true), ...coastRegions(loc)]
      : [...landNeighborsAll(loc), ...regionCoast(loc)];
    for (const n of ns) {
      if (seen.has(n)) continue;
      seen.set(n, c + 1);
      queue.push([n, c + 1]);
      if (n === start) continue;
      if (isClosed(n)) continue; // overflight only: no stopping in sealed terrain
      if (cm) offer(n, c + 1, loc);
      else if (canLand(s, u, n) || (isSea(n) && carrierCanCatch(s, n, team, u))) offer(n, c + 1, loc);
    }
  }
  return out;
}

export const KAMIKAZE_MSG = "Aircraft can only attack when they keep enough movement to land afterwards on friendly territory or a carrier (including a sea zone a friendly carrier with deck space can sail to in the support move; if you do not move it there, the aircraft is lost). A one-way sortie needs the Kamikaze sorties breakthrough.";
/** Does this aircraft have no safe landing within its remaining movement after reaching `to`? (true when it would be a one-way trip and the owner lacks the breakthrough) */
export function isOneWay(s: GameState, u: Unit, to: string): boolean {
  if (def(u.type).dom !== "air") return false;
  if (has(s, u.owner as PowerId, "kamikaze")) return false;
  return !hasReturn(s, u, to);
}
/** Can a friendly carrier with a free deck slot sail to sea zone `loc` during the support move, to catch aircraft `u` landing there? */
export function carrierCanCatch(s: GameState, loc: string, team: Team, u: Unit): boolean {
  if (!canUseDeck(u.type)) return false;
  if (s.phase !== "combat_move" && s.phase !== "combat" && s.phase !== "noncombat") return false;
  return s.units.some((c) => c.type === "carrier" && c.owner === u.owner && !c.loadedOn && c.loc !== loc
    && Math.max(0, carrierCap(s, c) - cargoOf(s, c.id).filter((x) => x.id !== u.id).length) > 0
    && reachable(s, c, "noncombat").has(loc));
}
/** Is there a friendly landing within the aircraft's movement left after reaching `to`? */
export function hasReturn(s: GameState, u: Unit, to: string): boolean {
  const cost = reachable(s, u).get(to)?.cost;
  if (cost === undefined) return true;
  const team = unitTeam(u) as Team;
  const left = u.moves - cost;
  const seen = new Set([to]);
  let frontier = [to];
  for (let step = 0; step <= left && frontier.length; step++) {
    const next: string[] = [];
    for (const loc of frontier) {
      {
        if (!hostileAt(s, loc, team).length) {
          if (isSea(loc)) { if (canUseDeck(u.type) && (carrierRoom(s, loc, team, new Set([u.id])) > 0 || unitsAt(s, loc).some((c) => c.type === "carrier" && unitTeam(c) === team && cargoOf(s, c.id).some((x) => x.id === u.id)) || carrierCanCatch(s, loc, team, u))) return true; }
          else if (regionTeam(s, loc) === team && !isClosed(loc) && !s.takenThisTurn?.includes(loc)) return true;
        }
      }
      if (step === left) continue;
      const ns = isSea(loc) ? [...seaEdges(s, loc, team, true), ...coastRegions(loc)] : [...landNeighborsAll(loc), ...regionCoast(loc)];
      for (const n of ns) if (!seen.has(n)) { seen.add(n); next.push(n); }
    }
    frontier = next;
  }
  return false;
}
export const ATTACK_MOVE_MSG = "Attack moves must end in an enemy or neutral territory or sea zone (or load/ferry for an amphibious landing). Other repositioning waits for the support move.";
/**
 * Attack-move limit: during the attack-move phase only units that engage in combat may move.
 * Allowed: ending in a hostile territory/sea zone (enemy-held, neutral or occupied by enemy units);
 * land units loading onto a transport; transports carrying cargo; battleships/cruisers moving
 * next to an enemy or neutral coast to shell a landing. Returns null when allowed, otherwise the reason.
 */
/** A ship that began its turn sharing a sea zone with enemy units may sail away to a quiet zone during the attack-move phase (the only non-attacking move allowed there). */
export function escapesFight(s: GameState, u: Unit): boolean {
  if (def(u.type).dom !== "sea" || !isSea(u.from)) return false;
  return hostileAt(s, u.from, unitTeam(u) as Team).length > 0;
}
export function attackMoveBlock(s: GameState, u: Unit, to: string): string | null {
  if (s.phase !== "combat_move") return null;
  const team = unitTeam(u) as Team;
  const d = def(u.type);
  const hostileHere = hostileAt(s, to, team).length > 0;
  if (d.dom === "air" && (hostileHere || (!isSea(to) && regionTeam(s, to) !== team)) && isOneWay(s, u, to)) return KAMIKAZE_MSG;
  if (isSea(to)) {
    if (hostileHere) return null;
    if (d.dom === "land") return null; // boarding a transport
    // transports are non-combatants: they may ferry (load, sail, load more, sail, unload) during the attack-move phase
    if (u.type === "transport") return null;
    if (d.dom === "sea" && escapesFight(s, u)) return null; // slipping away from a shared sea zone
    if (d.dom === "sea" && isIcedIn(s, u)) return null; // sailing out of the ice
    if (d.dom === "sea" && (u.type === "cruiser" || u.type === "battleship") && coastRegions(to).some((r) => regionTeam(s, r) !== team)) return null;
    return ATTACK_MOVE_MSG;
  }
  if (hostileHere || regionTeam(s, to) !== team) return null;
  if (d.dom === "land" && u.loadedOn) return null; // landing troops on your own coast completes a ferry
  return ATTACK_MOVE_MSG;
}
/**
 * Would moving these units to `to` start a fight the player must confirm (the attack panel)?
 * Troops boarding a transport in a sea zone are never an attack, even if an enemy ship sits there:
 * the sea battle is fought later, in the combat phase.
 */
export function isAttackMove(s: GameState, units: Unit[], to: string): boolean {
  if (!isSea(to) && units.length && units.every(isShellShip)) return false; // sailing to shell a coast attacks nothing: only a landing there does
  const hostile = hostileAt(s, to, powerTeam(s.active)).length > 0;
  if (isSea(to)) return hostile && !units.every((u) => def(u.type).dom === "land" && !u.loadedOn);
  return hostile || s.owners[to] === "N";
}
/** Troops still aboard a transport in a sea zone held by enemy ships: their landing waits for that sea battle to be won. */
export function landsAfterSeaBattle(s: GameState, units: Unit[]): boolean {
  return s.phase === "combat_move" && units.some((u) => def(u.type).dom === "land" && !!u.loadedOn && hostileAt(s, u.loc, unitTeam(u) as Team).length > 0);
}
/** May these units fly a bombing raid on `to`? Bombers only, against an enemy-owned industrial facility. */
export function canRaid(s: GameState, units: Unit[], to: string): boolean {
  if (isSea(to) || !units.length || !units.every((u) => u.type === "bomber")) return false; // a bomber riding a carrier (loadedOn) may still raid
  return hasFacility(s, to) && s.owners[to] !== "N" && regionTeam(s, to) !== powerTeam(s.active);
}
/** A mixed stack (bombers plus other units) heading for an enemy facility: it can only attack, and the bombers could raid alone. */
export function raidNeedsSoloBombers(s: GameState, units: Unit[], to: string): boolean {
  const bombers = units.filter((u) => u.type === "bomber");
  return s.phase === "combat_move" && bombers.length > 0 && bombers.length < units.length && canRaid(s, bombers, to);
}
/** Raids declared this turn that wait for the combat phase. */
export const pendingRaids = (s: GameState) => s.units.filter((u) => u.raidPending && u.owner === s.active);
/** Cruisers and battleships: the only ships that can shell a coast. */
export const isShellShip = (u: Unit) => u.type === "cruiser" || u.type === "battleship";
/**
 * The sea zone a cruiser or battleship would sail to in order to shell `land`: the cheapest zone beside it that the ship
 * can reach (or already sits in) with no enemy units, so it can fire when a landing goes in. null when there is none.
 */
export function shellApproach(s: GameState, u: Unit, land: string, reach: Map<string, Reach> = reachable(s, u)): { zone: string; cost: number } | null {
  if (isSea(land) || !isShellShip(u) || u.loadedOn || u.owner !== s.active || isIcedIn(s, u)) return null;
  const team = unitTeam(u) as Team;
  if (regionTeam(s, land) === team && !hostileAt(s, land, team).length) return null; // never your own ground
  if (RULES.regions[land]?.closed) return null;
  let best: { zone: string; cost: number } | null = null;
  for (const z of regionCoast(land)) {
    if (hostileAt(s, z, team).length) continue;
    const c = z === u.loc ? 0 : reach.get(z)?.cost;
    if (c === undefined) continue;
    if (!best || c < best.cost) best = { zone: z, cost: c };
  }
  return best;
}
/**
 * Destinations a unit may pick right now, honouring the attack-move limit.
 * In the attack moves a cruiser or battleship picks the LAND territory it wants to shell (it sails to the nearest sea zone
 * that can bombard it), not the sea zone beside the coast. `zones` keeps the old sea-zone choice (the bots use it).
 */
export function moveTargets(s: GameState, u: Unit, zones = false): Map<string, Reach> {
  const out = reachable(s, u);
  if (s.phase !== "combat_move") return out;
  const shell = !zones && isShellShip(u);
  const raw = shell ? new Map(out) : null;
  for (const k of [...out.keys()]) if (attackMoveBlock(s, u, k)) out.delete(k);
  if (shell && raw) {
    for (const k of [...out.keys()]) {
      // a quiet sea zone allowed only for being beside an enemy coast is picked through the land territory instead
      if (isSea(k) && !hostileAt(s, k, unitTeam(u) as Team).length && !escapesFight(s, u) && !isIcedIn(s, u)) out.delete(k);
    }
    for (const L of Object.keys(RULES.regions)) {
      if (!regionCoast(L).length) continue;
      const a = shellApproach(s, u, L, raw);
      if (a) out.set(L, { cost: a.cost, prev: a.zone });
    }
  }
  return out;
}

/**
 * Who actually moves when a mixed selection (e.g. "select all" in a sea zone) is sent to `to`. Land units aboard a
 * selected carrier ride along when the destination is a sea zone, so they drop out of the order; when the destination
 * is land, the ships stay put and every unit aboard the picked transports goes ashore (an amphibious landing).
 */
export function moversFor(s: GameState, units: Unit[], to: string): Unit[] {
  const ids = new Set(units.map((u) => u.id));
  const cargo = (u: Unit) => !!u.loadedOn && def(u.type).dom === "land";
  if (isSea(to)) return units.filter((u) => !(cargo(u) && ids.has(u.loadedOn!)));
  // Landing: tapping land with transports picked unloads everything aboard them; ships themselves stay at sea.
  const aboard = s.units.filter((x) => cargo(x) && ids.has(x.loadedOn!) && x.owner === units[0]?.owner);
  if (aboard.length || units.some(cargo)) {
    const seen = new Set<string>();
    return [...units.filter((u) => def(u.type).dom !== "sea"), ...aboard].filter((u) => !seen.has(u.id) && !!seen.add(u.id));
  }
  return units;
}

/** Destinations every unit of a selection can take, once riding cargo and ships left behind are set aside. */
export function groupTargets(s: GameState, units: Unit[]): Set<string> {
  if (!units.length) return new Set();
  const ids = new Set(units.map((u) => u.id));
  const pool = [...units, ...s.units.filter((x) => x.loadedOn && ids.has(x.loadedOn) && def(x.type).dom === "land" && x.owner === units[0]!.owner)];
  const all = new Set<string>();
  for (const u of pool) for (const k of moveTargets(s, u).keys()) all.add(k);
  const out = new Set<string>();
  for (const k of all) {
    const m = moversFor(s, units, k);
    if (m.length && m.every((u) => moveTargets(s, u).has(k))) out.add(k);
  }
  return out;
}

/** Could this aircraft safely end its turn at `loc` (carrier slots counted)? */
export function canLand(s: GameState, u: Unit, loc: string): boolean {
  const team = unitTeam(u) as Team;
  if (hostileAt(s, loc, team).length) return false;
  if (!isSea(loc)) return regionTeam(s, loc) === team && !s.takenThisTurn?.includes(loc);
  if (!canUseDeck(u.type)) return false;
  return unitsAt(s, loc).some(
    (c) => unitTeam(c) === team && c.type === "carrier" && (cargoOf(s, c.id).some((x) => x.id === u.id) || freeSlot(s, c, "air", u.type)),
  );
}

/** Free carrier slots for aircraft at a sea zone, counting carriers of the unit's team (units in `ignore` don't occupy slots). */
export function carrierRoom(s: GameState, loc: string, team: Team, ignore: Set<string> = new Set()): number {
  return unitsAt(s, loc)
    .filter((c) => unitTeam(c) === team && c.type === "carrier")
    .reduce((n, c) => n + Math.max(0, carrierCap(s, c) - cargoOf(s, c.id).filter((x) => !ignore.has(x.id)).length), 0);
}
/**
 * Group limit: aircraft ending a move in a friendly sea zone need a free carrier slot each.
 * Returns the reason when `units` (all moving to `to`) would exceed the room, else null. Sea zones holding enemies
 * are exempt (that's an attack; survivors must find a landing by the end of the support move).
 */
export function airSeaBlock(s: GameState, units: Unit[], to: string): string | null {
  if (!isSea(to) || !units.length) return null;
  const air = units.filter((u) => def(u.type).dom === "air");
  if (!air.length) return null;
  const team = unitTeam(air[0]!) as Team;
  if (hostileAt(s, to, team).length) return null;
  if (air.some((u) => !canUseDeck(u.type))) {
    const nm0 = RULES.regions[to]?.name ?? SEA_NAMES[to] ?? to;
    return `Bombers can't land on carriers, so they can't end their move in ${nm0}.`;
  }
  // carriers sailing in the same group bring their deck space along (cargo already aboard sails with them)
  const sailing = units.filter((u) => u.type === "carrier" && u.loc !== to);
  const room = carrierRoom(s, to, team, new Set(air.map((u) => u.id)))
    + sailing.reduce((n, c) => n + Math.max(0, carrierCap(s, c) - cargoOf(s, c.id).filter((x) => !units.includes(x)).length), 0);
  if (air.length <= room) return null;
  // Support moves: fighters may fly ahead to a zone a friendly carrier can still reach; the carrier must then catch them (John, 2026-12-17).
  if (s.phase === "noncombat") {
    const moving = new Set(units.map((x) => x.id));
    const reach = s.units.filter((c) => c.type === "carrier" && unitTeam(c) === team && !c.loadedOn && c.loc !== to && !moving.has(c.id) && reachable(s, c, "noncombat").has(to));
    const catchRoom = reach.reduce((n, c) => n + Math.max(0, carrierCap(s, c) - cargoOf(s, c.id).filter((x) => !moving.has(x.id)).length), 0);
    if (air.length <= room + catchRoom) return null;
  }
  const nm = RULES.regions[to]?.name ?? SEA_NAMES[to] ?? to;
  return room === 0
    ? `No friendly carrier in ${nm} to land on, so aircraft can't end their move there.`
    : `${nm} has room for only ${room} more aircraft on its carriers, but ${air.length} are moving there.`;
}

/** True while the power still holds its own capital city. */
export const holdsCapital = (s: GameState, p: PowerId) => s.owners[CAPITALS[p]] === p;
/** Without its capital a power collects only half its income, rounded down. */
export const capitalIncome = (s: GameState, p: PowerId, gross: number) => holdsCapital(s, p) ? gross : Math.floor(gross / 2);
export const incomeOf = (s: GameState, p: PowerId) => {
  let t = 0;
  for (const [id, r] of Object.entries(RULES.regions)) {
    if (s.owners[id] === p) t += r.income;
  }
  return capitalIncome(s, p, t);
};
export const grossTeamIncome = (s: GameState, team: Team) =>
  POWERS.filter((p) => powerTeam(p) === team).reduce((a, p) => a + incomeOf(s, p), 0);
export const vpOf = (s: GameState, team: Team) => {
  let t = 0;
  for (const [id, r] of Object.entries(RULES.regions)) {
    const o = s.owners[id]!;
    if (o !== "N" && powerTeam(o) === team) t += r.vp;
  }
  return t;
};
export const FACILITY_COST = 15;
/** Industrial facilities by region (falls back to the ruleset's starting hubs for old saves). */
export function facilityMap(s: GameState): Record<string, { damage: number }> {
  return s.facilities ?? Object.fromEntries(Object.entries(RULES.regions).filter(([, r]) => r.hub).map(([id]) => [id, { damage: 0 }]));
}
export const hasFacility = (s: GameState, id: string) => !!facilityMap(s)[id];
export const facilityDamage = (s: GameState, id: string) => facilityMap(s)[id]?.damage ?? 0;
/** Undamaged production capacity of a facility. */
export const facilityMax = (s: GameState, hub: string) =>
  (RULES.regions[hub]?.income ?? 0) + (abilities(s) && s.owners[hub] === "A" ? 2 : 0);
/** Capacity this turn: base minus bomb damage. */
export const hubCapacity = (s: GameState, hub: string) => Math.max(0, facilityMax(s, hub) - facilityDamage(s, hub));
/** Units the active power can deploy this turn: capacity of its held facilities (minus bomb damage). */
export const deployCapacity = (s: GameState, p: PowerId) =>
  s.heldHubs.reduce((a, h) => a + (s.owners[h] === p ? hubCapacity(s, h) : 0), 0);
/** Units still buyable: capacity minus units already waiting in the reserve (unplaced units count against it). */
export const purchaseRoom = (s: GameState, p: PowerId) => Math.max(0, deployCapacity(s, p) - s.reserve[p].length);
/** Why a facility cannot be built here (null = allowed). */
export function facilityBlock(s: GameState, id: string, p: PowerId): string | null {
  const r = RULES.regions[id];
  if (!r) return "Facilities go on land territories";
  if (s.owners[id] !== p) return "You must own the territory";
  if (hasFacility(s, id)) return "Already has a facility";
  if (r.income < 2) return "Territory too poor (needs income 2+)";
  if (hostileAt(s, id, powerTeam(p)).length) return "Enemy units are present";
  if (s.credits[p] < FACILITY_COST) return `Costs ${FACILITY_COST} credits`;
  return null;
}
export const unitCost = (s: GameState, p: PowerId, t: UnitType) =>
  t === "transport" && p === "B" && abilities(s) ? 5 : def(t).cost;
/** US mobilisation bonus this round (Arsenal of Democracy): +1 per round after the first, up to +6. */
export const usMobilisation = (s: GameState) => (abilities(s) ? Math.min(6, Math.max(0, s.round - 1)) : 0);
export const LEND_LEASE_CAP = 4;
export interface LendLeaseRoute { id: "atlantic" | "arctic" | "persian" | "pacific"; name: string; to: "B" | "R"; open: boolean; why: string }
export interface LendLease { bonus: number; routes: LendLeaseRoute[]; ukAid: number; ruAid: number; aid: number }
/** Lend-Lease: which supply routes are open this round, and what the US would ship (nothing is changed). */
export function lendLeaseStatus(s: GameState): LendLease {
  const bonus = usMobilisation(s);
  const axisAt = (zones: string[]) => s.units.some((u) => zones.includes(u.loc) && unitTeam(u) === "Axis");
  const subIn = (zones: string[]) => s.units.some((u) => zones.includes(u.loc) && u.owner === "G" && u.type === "submarine");
  const route = (id: LendLeaseRoute["id"], name: string, to: "B" | "R", bad: string | null): LendLeaseRoute => ({ id, name, to, open: !bad, why: bad ?? "open" });
  const iran = s.owners["iranian_plateau"] ?? "N";
  const routes = [
    route("atlantic", "North Atlantic convoys", "B", subIn(["n_sea", "ne_atl", "approaches"]) ? "German submarines at sea" : null),
    route("arctic", "Arctic convoys", "R", arcticFrozen(s) ? "frozen in winter" : axisAt(["arctic"]) ? "enemy ships in the Barents Sea" : null),
    route("persian", "Persian corridor", "R", iran === "N" || powerTeam(iran as PowerId) !== "Allies" ? "the Allies do not hold Iran" : s.owners["caucasian_spine"] !== "R" ? "the Caucasus is lost" : null),
    route("pacific", "Pacific route", "R", s.owners["kamchatka"] !== "R" ? "the Russian Far East is lost" : axisAt(["okhotsk", "n_pac"]) ? "enemy ships in the Okhotsk Sea or North Pacific" : null),
  ];
  const ukOpen = routes.filter((r) => r.to === "B" && r.open).length;
  const ruOpen = routes.filter((r) => r.to === "R" && r.open).length;
  const want = ukOpen + ruOpen;
  const aid = Math.min(want, LEND_LEASE_CAP, bonus);
  const ukAid = Math.min(ukOpen, aid);
  return { bonus, routes, ukAid, ruAid: aid - ukAid, aid };
}
export const researchCost = (s: GameState, p: PowerId) => (p === "A" && abilities(s) ? 4 : 5);

/** Locations with an unresolved fight this turn. */
export function pendingBattles(s: GameState): string[] {
  const team = powerTeam(s.active);
  const locs = new Set<string>();
  for (const u of s.units) {
    if (u.loadedOn && u.landPlan && u.owner === s.active) { locs.add(u.loc); continue; } // a declared landing makes its sea zone a battle
    if (u.loadedOn || u.raiding || unitTeam(u) !== team) continue;
    // only units that moved in (or landed) start a fight; stand-offs from the setup stay quiet
    if (u.from === u.loc && !u.unloaded) continue;
    locs.add(u.loc);
  }
  return [...locs].filter((l) => hostileAt(s, l, team).length > 0 && !s.battles[l]?.done);
}
export const strongestDefense = (s: GameState, loc: string) => hostileAt(s, loc, powerTeam(s.active));

/** Plain-language reason a unit cannot go to `to` right now (null when it can). Used so refusals always explain themselves. */
export function whyCantMove(s: GameState, u: Unit, to: string, group?: Unit[]): string | null {
  const grp = airSeaBlock(s, group?.length ? group : [u], to);
  if (grp && def(u.type).dom === "air" && s.phase === "noncombat") return grp;
  const nm = (id: string) => RULES.regions[id]?.name ?? SEA_NAMES[id] ?? id;
  const team = unitTeam(u) as Team;
  const d = def(u.type);
  if (u.owner !== s.active) return "That unit isn't yours to move this turn.";
  if (u.offloaded) return "This transport has already unloaded troops this turn, so it can't move again.";
  if (moveTargets(s, u).has(to)) return null;
  if (u.type === "aa_gun") return "An Anti Air Gun never moves: it guards the territory where it is bought. A Mobile Anti Air Gun can travel and go with an assault.";
  if (d.dom === "air" && s.phase === "noncombat" && s.takenThisTurn?.includes(to)) return `${nm(to)} was captured this turn, so aircraft can't land there until next turn.`;
  if (to === u.loc) return `Those units are already in ${nm(to)}. Pick a different territory, or tap it again to deselect.`;
  const r = reachable(s, u);
  if (s.phase === "combat_move" && isShellShip(u) && isSea(to) && r.has(to) && !hostileAt(s, to, team).length && coastRegions(to).some((l) => regionTeam(s, l) !== team))
    return `To shell a coast, pick the enemy territory itself: your ${u.type} sails to the nearest sea zone that can bombard it, and fires only when a landing goes in there.`;
  if (r.has(to)) return attackMoveBlock(s, u, to);
  if (s.phase !== "combat_move" && s.phase !== "noncombat") return "Units move only during the attack-move and support-move phases.";
  if (d.dom === "land" && isSea(to)) {
    if (!regionCoast(u.loc).includes(to)) return `${nm(u.loc)} doesn't border ${nm(to)}, so troops can't board there.`;
    if (u.moves < 1) return "That unit has no movement left to board.";
    if (hostileAt(s, u.loc, team).length || regionTeam(s, u.loc) !== team) return "Troops can only board from territory you hold with no enemy units in it.";
    if (!unitsAt(s, to).some((x) => unitTeam(x) === team && x.type === "transport")) return `There is no friendly transport in ${nm(to)} to board.`;
    if (hostileAt(s, to, team).length && s.phase !== "combat_move") return `An enemy ship is in ${nm(to)}. Troops can board there only during the attack-move phase, which starts the sea battle.`;
    const tt = unitsAt(s, to).filter((x) => unitTeam(x) === team && x.type === "transport" && !x.offloaded && freeSlot(s, x, "land"));
    const f = tt.find((x) => !canBoardFrom(x, u.loc));
    if (!tt.length && unitsAt(s, to).some((x) => unitTeam(x) === team && x.type === "transport" && x.offloaded)) return "Every transport there has already unloaded this turn, and a transport that has unloaded can't take on new troops.";
    if (tt.length && f) return `This transport already took troops from ${f.loadedFrom!.map(nm).join(" and ")} and has no movement left to call at another shore (each extra territory costs 1 movement).`;
    return `Every transport in ${nm(to)} is full.`;
  }
  if (d.dom === "land" && u.loadedOn) {
    if (u.landPlan) return `This landing in ${nm(u.landPlan)} is already declared; it goes ahead only if the sea battle in ${nm(u.loc)} is won. Cancel the order to change it.`;
    if (hostileAt(s, u.loc, team).length) return `Enemy ships are in ${nm(u.loc)}. Declare the landing in the attack-move phase: it goes ahead only if you win that sea battle.`;
    if (!regionCoast(to).includes(u.loc)) return `${nm(to)} doesn't border ${nm(u.loc)}, so the troops can't land there.`;
    const fy = s.units.find((x) => x.id === u.loadedOn);
    if (fy?.landedAt && fy.landedAt !== to) return `A transport unloads into only one territory per turn: this one already landed troops in ${nm(fy.landedAt)}.`;
    return `Troops can land only on territory you hold during the support move; to land on enemy or neutral ground do it in the attack-move phase.`;
  }
  if (u.type === "transport" && isSea(to) && hostileAt(s, to, team).length) return `${nm(to)} holds enemy ships; a transport can't sail into them outside the attack-move phase.`;
  if (u.moves < 1) return "That unit has no movement left this phase.";
  if (d.dom === "land" && !isSea(to) && !isSea(u.loc)) {
    const block = RULES.impassable.find((x) => (x.link[0] === u.loc && x.link[1] === to) || (x.link[1] === u.loc && x.link[0] === to));
    if (block && s.toggles.impassable_borders) return `Blocked by the ${block.name}: ${block.why}`;
    if (isClosed(to)) return `${nm(to)} is sealed terrain; no army can stop there.`;
    if (!landNeighborsAll(u.loc).includes(to)) return `No border between ${nm(u.loc)} and ${nm(to)}.`;
    const toTeam = regionTeam(s, to);
    if (s.phase === "noncombat" && toTeam !== team) {
      if (toTeam === "N") return `${nm(to)} is neutral. Entering neutral territory is an attack: do it in the attack-move phase${s.toggles.neutral_penalty ? " (the neutral attack penalty applies)" : ""}.`;
      return `${nm(to)} is enemy territory. Entering it is an attack: do it in the attack-move phase.`;
    }
  }
  if (d.dom === "air") {
    const kind = u.type.replace(/_/g, " ");
    const dist = airDistance(s, u, to);
    if (dist !== null && dist > u.moves) return `${nm(to)} is ${dist} moves away for this ${kind}, which has ${u.moves} left this phase.`;
    if (dist !== null && s.phase === "noncombat") { // within range, but no landing there
      if (isClosed(to)) return `${nm(to)} is sealed terrain: aircraft can fly over it but not land there.`;
      if (hostileAt(s, to, team).length) return `Enemy units hold ${nm(to)}, so the ${kind} can't land there.`;
      if (!isSea(to) && regionTeam(s, to) !== team) return `${nm(to)} is ${regionTeam(s, to) === "N" ? "neutral" : "enemy"} territory, so the ${kind} can't land there in the support move.`;
      if (isSea(to)) return `No friendly carrier with deck space is in ${nm(to)} or can sail there, so the ${kind} can't land there.`;
    }
  }
  if (d.dom === "sea" && isSea(to) && !u.loadedOn) {
    const kind = u.type.replace(/_/g, " ");
    if (ICE_ZONES.has(to) && arcticFrozen(s)) return `${nm(to)} is frozen until spring: ships can sail out of the Arctic but not into it.`;
    if (s.phase !== "combat_move" && hostileAt(s, to, team).length) return `Enemy ships hold ${nm(to)}; warships can enter it only in the attack-move phase.`;
    // a closed canal that would have put it in range
    const canal = RULES.canals.find((c) => !canalOpenFor(s, c, team) && (seaDistances(s, u.loc, team, c.id).get(to) ?? Infinity) <= u.moves);
    if (canal) return `The way to ${nm(to)} goes through the ${canal.name}, which is ${s.toggles[canal.toggle] === false ? "off in this game" : `open only to the side holding ${nm(canal.requires_owner_of)}`}.`;
    const from = seaDistances(s, u.loc, team), dist = from.get(to);
    if (dist !== undefined && dist > u.moves) return `${nm(to)} is ${dist} moves away for this ${kind}, which has ${u.moves} left this phase.`;
    if (dist !== undefined) {
      // in range, so enemy ships on the way stop it: name the zones that sit on a route within range
      const block = [...from.keys()].filter((z) => z !== u.loc && z !== to && hostileAt(s, z, team).length && from.get(z)! + (seaDistances(s, z, team).get(to) ?? Infinity) <= u.moves);
      if (block.length) return `The way to ${nm(to)} is blocked by enemy ships in ${block.map(nm).join(" and ")}: ships can't sail through a zone that holds enemy ships.`;
    }
  }
  return `${nm(to)} is out of reach for that unit this phase (distance, closed borders, or blocked terrain).`;
}

/** Fewest sea moves from `from` to every sea zone for a ship of `team`, ignoring movement left and enemy ships (the
 * same edges as the sea search in `reachable`: ice and canals apply; `openCanal` counts that canal as open). Only used
 * to word refusals. */
function seaDistances(s: GameState, from: string, team: Team, openCanal?: string): Map<string, number> {
  const seen = new Map<string, number>([[from, 0]]);
  const queue = [from];
  while (queue.length) {
    const loc = queue.shift()!, c = seen.get(loc)!;
    const ns = seaEdges(s, loc, team);
    const extra = openCanal ? RULES.canals.find((k) => k.id === openCanal) : undefined;
    if (extra) { const [a, b] = extra.link; if (loc === a) ns.push(b); else if (loc === b) ns.push(a); }
    for (const n of ns) if (!seen.has(n)) { seen.set(n, c + 1); queue.push(n); }
  }
  return seen;
}

/** Fewest moves for aircraft `u` to fly to `to`, ignoring its movement left and where it could land (the same steps as
 * the air search in `reachable`, overflying sealed terrain). Only used to word refusals; null when there is no route. */
function airDistance(s: GameState, u: Unit, to: string): number | null {
  const team = unitTeam(u) as Team;
  const seen = new Map<string, number>([[u.loc, 0]]);
  const queue: string[] = [u.loc];
  while (queue.length) {
    const loc = queue.shift()!, c = seen.get(loc)!;
    if (loc === to) return c;
    const ns = isSea(loc) ? [...seaEdges(s, loc, team, true), ...coastRegions(loc)] : [...landNeighborsAll(loc), ...regionCoast(loc)];
    for (const n of ns) if (!seen.has(n)) { seen.set(n, c + 1); queue.push(n); }
  }
  return null;
}

/** Held facilities with capacity left that border sea zone `sea` (where a purchased ship could be placed). */
export function hubsBesideSea(s: GameState, sea: string): string[] {
  return s.heldHubs.filter((h) => s.owners[h] === s.active && regionCoast(h).includes(sea) && (s.deployed[h] ?? 0) < hubCapacity(s, h));
}

export interface DeploySeaOption { id: string; name: string; ok: boolean; reason: string | null }
export interface DeployOption {
  hub: string; name: string; left: number; of: number;
  ok: boolean; reason: string | null;
  /** Ships only: the sea zones beside the facility. Empty for land units. */
  seas: DeploySeaOption[];
}
/**
 * Every facility the active power owns, as a possible place to put a purchased `unit`, with the reason it is
 * unavailable when it is. Mirrors the checks in the deploy action (held since turn start, capacity, a sea zone
 * beside the facility, no enemy ships) so UIs can list choices instead of making the player hunt on the map.
 */
export function deployOptions(s: GameState, unit: UnitType): DeployOption[] {
  const p = s.active, team = powerTeam(p), ship = def(unit).dom === "sea";
  const nm = (id: string) => RULES.regions[id]?.name ?? SEA_NAMES[id] ?? id;
  const out: DeployOption[] = [];
  for (const hub of Object.keys(facilityMap(s))) {
    if (s.owners[hub] !== p) continue;
    const of = hubCapacity(s, hub), left = Math.max(0, of - (s.deployed[hub] ?? 0));
    const air = def(unit).dom === "air";
    const seas: DeploySeaOption[] = ship ? regionCoast(hub).map((id) => {
      const blocked = hostileAt(s, id, team).length > 0;
      return { id, name: nm(id), ok: !blocked, reason: blocked ? "Enemy ships" : null };
    }) : air && canUseDeck(unit) ? regionCoast(hub).filter((id) => unitsAt(s, id).some((c) => c.type === "carrier" && unitTeam(c) === team)).map((id) => {
      // aircraft: only zones with one of our carriers; deck space counts carriers placed this turn
      const blocked = hostileAt(s, id, team).length > 0, room = carrierRoom(s, id, team);
      const why = blocked ? "Enemy ships" : room === 0 ? "Carrier deck full" : null;
      return { id, name: nm(id), ok: !why, reason: why };
    }) : [];
    let reason: string | null = null;
    if (!s.heldHubs.includes(hub)) reason = "Taken this turn, usable next turn";
    else if (of === 0) reason = "Too damaged to produce";
    else if (left === 0) reason = "At capacity this turn";
    else if (ship && !seas.length) reason = "Landlocked, ships need a coast";
    else if (ship && !seas.some((z) => z.ok)) reason = "Enemy ships block every sea zone beside it";
    out.push({ hub, name: nm(hub), left, of, ok: !reason, reason, seas });
  }
  return out.sort((a, b) => Number(b.ok) - Number(a.ok) || a.name.localeCompare(b.name));
}

/** Fighters ending the support move at sea with no carrier deck yet (they were sent ahead of a carrier). Each must be caught by a carrier before Finish, or it is lost. */
export function uncaughtAir(s: GameState, owner: PowerId = s.active): { unit: Unit; carriers: Unit[] }[] {
  if (s.phase !== "noncombat") return [];
  const team = powerTeam(owner);
  const out: { unit: Unit; carriers: Unit[] }[] = [];
  const room = new Map<string, number>();
  const cvs = s.units.filter((c) => c.type === "carrier" && unitTeam(c) === team);
  for (const c of cvs) room.set(c.id, Math.max(0, carrierCap(s, c) - cargoOf(s, c.id).length));
  for (const u of s.units) {
    if (u.owner !== owner || def(u.type).dom !== "air" || !isSea(u.loc) || u.loadedOn) continue;
    const here = cvs.filter((c) => c.loc === u.loc && (room.get(c.id) ?? 0) > 0);
    if (here.length) { const c = here[0]!; room.set(c.id, room.get(c.id)! - 1); continue; } // a carrier is already there; it will take them on
    out.push({ unit: u, carriers: cvs.filter((c) => !c.loadedOn && (room.get(c.id) ?? 0) > 0 && reachable(s, c, "noncombat").has(u.loc)) });
  }
  return out;
}
