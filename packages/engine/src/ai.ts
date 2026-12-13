import { RULES, landNeighbors, regionCoast, isSea, coastRegions, seaNeighbors } from "./data";
import { landNeighbors as landNbrs } from "./data";
import { apply } from "./engine";
import { def, powerTeam, hostileAt, reachable, unitsAt, pendingBattles, hubCapacity, hasFacility, facilityMap, facilityBlock, facilityDamage, FACILITY_COST, unitCost, regionTeam, researchCost, cargoOf, freeSlot, walkNeighbors, canLand, facilityMax, canRaid, attackMoveBlock, deployCapacity } from "./query";
import type { Action, GameState, PowerId, Unit, UnitType } from "./types";

function enemyDist(s: GameState): Map<string, number> {
  const t = powerTeam(s.active);
  const dist = new Map<string, number>();
  const q: string[] = [];
  for (const id of Object.keys(RULES.regions)) {
    if (regionTeam(s, id) !== t) { dist.set(id, 0); q.push(id); }
  }
  while (q.length) {
    const c = q.shift()!;
    for (const n of walkNeighbors(s, c)) if (!dist.has(n)) { dist.set(n, dist.get(c)! + 1); q.push(n); }
  }
  return dist;
}
const strength = (us: Unit[], atk: boolean) => us.reduce((a, u) => a + (atk ? def(u.type).atk : def(u.type).def_) * (def(u.type).hp) / 10, 0);

function targetValue(s: GameState, r: string) {
  const g = RULES.regions[r]!;
  return g.income + g.vp * 4 + (hasFacility(s, r) ? 6 : 0);
}
/** Ferry land units with transports: load, sail, land. */
function amphibStep(s: GameState): Action | null {
  const p = s.active, t = powerTeam(p);
  const trs = s.units.filter((u) => u.owner === p && u.type === "transport" && !u.offloaded);
  const good = (r: string, cargo: Unit[]) => {
    if (regionTeam(s, r) === t && !hostileAt(s, r, t).length) return false;
    const d = strength(hostileAt(s, r, t), false);
    const a = strength(cargo, true) + 0.4;
    return a > d * (s.owners[r] === "N" ? 2 : 1.5) && targetValue(s, r) > 0;
  };
  for (const tr of trs) {
    const cargo = cargoOf(s, tr.id).filter((u) => def(u.type).dom === "land");
    if (cargo.length) {
      const here = hostileAt(s, tr.loc, t).length === 0;
      if (here) {
        // bring a battleship or cruiser along to shell the beach first
        const escort = s.units.find((u) => u.owner === p && (u.type === "battleship" || u.type === "cruiser") && !u.loadedOn && u.loc !== tr.loc && u.moves > 0 && !u.navalFought && reachable(s, u).has(tr.loc));
        if (escort && coastRegions(tr.loc).some((r) => good(r, cargo))) return { type: "move", unitIds: [escort.id], to: tr.loc };
        const tgt = coastRegions(tr.loc).filter((r) => good(r, cargo)).sort((a, b) => targetValue(s, b) - targetValue(s, a))[0];
        if (tgt) return { type: "move", unitIds: cargo.map((u) => u.id), to: tgt };
      }
      if (tr.moves > 0) {
        const opts = [...reachable(s, tr)].filter(([z]) => isSea(z) && !hostileAt(s, z, t).length && coastRegions(z).some((r) => good(r, cargo)));
        opts.sort((a, b) => a[1].cost - b[1].cost);
        if (opts[0]) return { type: "move", unitIds: [tr.id], to: opts[0][0] };
      }
    } else if (freeSlot(s, tr, "land") && hostileAt(s, tr.loc, t).length === 0) {
      // A transport loads from one territory per turn: take the coast with the most troops to spare.
      let pool: Unit[] = [];
      for (const r of coastRegions(tr.loc)) {
        if (s.owners[r] !== p || (tr.loadedFrom && tr.loadedFrom !== r)) continue;
        const here = unitsAt(s, r).filter((u) => u.owner === p && u.moves > 0 && ["infantry", "artillery", "tank"].includes(u.type));
        const keep = hasFacility(s, r) ? 2 : 0;
        const avail = here.slice(0, Math.max(0, here.length - keep)).filter((u) => reachable(s, u).has(tr.loc));
        if (avail.length > pool.length) pool = avail;
      }
      if (pool.length >= 2) return { type: "move", unitIds: pool.slice(0, 2).map((u) => u.id), to: tr.loc };
    }
  }
  return null;
}
/** Send one idle bomber to wreck the best reachable enemy facility (needs fuel to come home). */
function raidStep(s: GameState): Action | null {
  const p = s.active, t = powerTeam(p);
  let best: { u: Unit; loc: string; score: number } | null = null;
  for (const u of s.units) {
    if (u.owner !== p || u.type !== "bomber" || u.loadedOn || u.raiding || isSea(u.loc) || u.moves <= 0) continue;
    for (const [loc, r] of reachable(s, u)) {
      if (r.cost * 2 + ((u.m0 ?? u.moves) - u.moves) > u.moves) continue; // must be able to fly home
      if (!canRaid(s, [u], loc) || attackMoveBlock(s, u, loc)) continue;
      const room = facilityMax(s, loc) * 2 - facilityDamage(s, loc);
      if (room <= 0) continue;
      const guns = hostileAt(s, loc, t).filter((x) => x.type === "aa_gun").length;
      if (guns) continue; // AA downs a raider on 1-4: not worth it
      const score = facilityMax(s, loc) * 2 + Math.min(room, 3.5) - r.cost * 0.5;
      if (score > 0 && (!best || score > best.score)) best = { u, loc, score };
    }
  }
  return best ? { type: "move", unitIds: [best.u.id], to: best.loc, raid: true } : null;
}
function seaDistHome(s: GameState): Map<string, number> {
  const d = new Map<string, number>(); const q: string[] = [];
  for (const [id, r] of Object.entries(RULES.regions)) if (hasFacility(s, id) && s.owners[id] === s.active) for (const z of r.coast) if (!d.has(z)) { d.set(z, 0); q.push(z); }
  while (q.length) { const c = q.shift()!; for (const n of seaNeighbors(c)) if (!d.has(n)) { d.set(n, d.get(c)! + 1); q.push(n); } }
  return d;
}

/** Returns the next action for the active power, greedy and simple. */
export function botAction(s: GameState): Action {
  const p = s.active, t = powerTeam(p);
  switch (s.phase) {
    case "research":
      return { type: "research", attempts: s.toggles.research && s.credits[p] > 30 ? 1 : 0 };
    case "purchase": {
      const hurt = s.heldHubs.find((h) => facilityDamage(s, h) > 0 && s.credits[p] > 0);
      if (hurt) return { type: "repair", at: hurt, points: Math.min(facilityDamage(s, hurt), s.credits[p]) };
      const cap = deployCapacity(s, p);
      const queued = s.reserve[p].length;
      const menu: UnitType[] = ["infantry", "tank", "infantry", "artillery", "tank", "fighter", "infantry", "tank"];
      const trCount = s.units.filter((u) => u.owner === p && u.type === "transport").length + s.reserve[p].filter((x) => x === "transport").length;
      const pick: UnitType = p !== "R" && trCount < 2 && queued % 4 === 3 ? "transport" : menu[queued % menu.length]!;
      if (queued < cap && unitCost(s, p, pick) <= s.credits[p]) return { type: "buy", unit: pick, n: 1 };
      if (queued < cap && s.credits[p] >= 3) return { type: "buy", unit: "infantry", n: 1 };
      // production-capped and flush with credits: open another facility in the richest safe territory
      if (queued >= cap && s.credits[p] >= FACILITY_COST + 8 && Object.keys(facilityMap(s)).filter((id) => s.owners[id] === p).length < 4) {
        const spot = Object.entries(RULES.regions).filter(([id]) => !facilityBlock(s, id, p)).sort((x, y) => y[1].income - x[1].income)[0];
        if (spot && spot[1].income >= 3) return { type: "buildFacility", at: spot[0] };
      }
      return { type: "endPhase" };
    }
    case "combat_move": {
      const am = amphibStep(s);
      if (am) return am;
      const raid = raidStep(s);
      if (raid) return raid;
      const mine = s.units.filter((u) => u.owner === p && !u.loadedOn && def(u.type).dom !== "sea" && u.moves > 0 && !u.raiding);
      const targets = new Map<string, Unit[]>();
      for (const u of mine) {
        for (const [loc, r] of reachable(s, u)) {
          if (isSea(loc)) continue;
          if (def(u.type).dom === "air" && r.cost * 2 + ((u.m0 ?? u.moves) - u.moves) > u.moves) continue; // must be able to fly home (counting hops already flown)
          if (regionTeam(s, loc) === t && !hostileAt(s, loc, t).length) continue;
          (targets.get(loc) ?? targets.set(loc, []).get(loc)!).push(u);
        }
      }
      let best: { loc: string; units: Unit[]; score: number } | null = null;
      for (const [loc, us] of targets) {
        const defenders = hostileAt(s, loc, t);
        const neutral = s.owners[loc] === "N";
        const pool = us.filter((u) => !(u.type === "aa_gun"));
        // keep a home guard on hubs
        const usable = pool.filter((u) => {
          if (def(u.type).dom !== "land" || s.owners[u.loc] === "N") return true;
          const r = RULES.regions[u.loc]!;
          if (!(r.vp > 0 || hasFacility(s, u.loc))) return true;
          // keep a garrison on victory-point and industrial territories, bigger when an enemy stack sits next door
          const threat = landNbrs(u.loc).reduce((a, n) => a + (regionTeam(s, n) !== t ? hostileAt(s, n, t).length : 0), 0);
          const guard = threat >= 6 ? 4 : threat >= 3 ? 3 : 2;
          const here = unitsAt(s, u.loc).filter((x) => x.owner === p && def(x.type).dom === "land").length;
          return here > guard;
        });
        const a = strength(usable, true), d = strength(defenders, false);
        const need = defenders.length === 0 ? 0 : d * (neutral ? 2.2 : 1.8);
        if (!usable.length || a <= need) continue;
        const value = (RULES.regions[loc]!.income + RULES.regions[loc]!.vp * 4 + (hasFacility(s, loc) ? 6 : 0)) / (1 + d);
        if (!best || value > best.score) best = { loc, units: usable, score: value };
      }
      if (!best) return { type: "endPhase" };
      // choose enough units: all that can reach, stacked from where they are
      const byDest = best.units.filter((u) => reachable(s, u).has(best!.loc));
      const ids = byDest.slice(0, 12).map((u) => u.id);
      void ids;
      const first = byDest[0]!;
      const group = byDest.filter((u) => u.loc === first.loc);
      // mark neutral/hostile target tried by moving units; when they move they use moves so loop terminates
      return { type: "move", unitIds: group.map((u) => u.id), to: best.loc };
    }
    case "combat": {
      const l = pendingBattles(s)[0];
      if (l) return { type: "fight", loc: l, mode: "all" };
      const b = s.units.find((u) => u.owner === p && u.type === "bomber" && u.moves >= 0 && !isSea(u.loc) && hasFacility(s, u.loc) && regionTeam(s, u.loc) !== t && s.owners[u.loc] !== "N" && !u.raiding);
      if (b) return { type: "raid", unitId: b.id };
      return { type: "endPhase" };
    }
    case "noncombat": {
      const dist = enemyDist(s);
      const home = seaDistHome(s);
      for (const tr of s.units) {
        if (tr.owner !== p || tr.type !== "transport" || tr.moves <= 0 || cargoOf(s, tr.id).length) continue;
        const here = home.get(tr.loc) ?? 99;
        const opts = [...reachable(s, tr)].filter(([z]) => (home.get(z) ?? 99) < here).sort((a, b) => (home.get(a[0])! - home.get(b[0])!));
        if (opts[0]) return { type: "move", unitIds: [tr.id], to: opts[0][0] };
      }
      // aircraft home first
      for (const u of s.units) {
        if (u.owner !== p || def(u.type).dom !== "air") continue;
        const ok = (isSea(u.loc) ? !!u.loadedOn : canLand(s, u, u.loc));
        if (ok) continue;
        const opts = [...reachable(s, u)].filter(([l]) => !isSea(l)).sort((a, b) => a[1].cost - b[1].cost);
        if (opts[0]) return { type: "move", unitIds: [u.id], to: opts[0][0] };
      }
      for (const u of s.units) {
        if (u.owner !== p || def(u.type).dom !== "land" || u.loadedOn || u.moves <= 0 || u.type === "aa_gun") continue;
        const here = dist.get(u.loc) ?? 99;
        if (here <= 1) continue;
        const opts = [...reachable(s, u)].filter(([l]) => !isSea(l) && (dist.get(l) ?? 99) < here).sort((a, b) => (dist.get(a[0])! - dist.get(b[0])!));
        if (opts[0]) {
          const group = s.units.filter((x) => x.loc === u.loc && x.owner === p && x.type === u.type && x.moves > 0 && !x.loadedOn && reachable(s, x).has(opts[0]![0]));
          return { type: "move", unitIds: group.map((x) => x.id), to: opts[0][0] };
        }
      }
      return { type: "endPhase" };
    }
    case "deploy": {
      const next = s.reserve[p][0];
      if (!next) return { type: "endPhase" };
      const d = def(next);
      for (const h of s.heldHubs) {
        if ((s.deployed[h] ?? 0) >= hubCapacity(s, h)) continue;
        if (d.dom === "sea") {
          const sz = regionCoast(h).find((z) => !hostileAt(s, z, t).length);
          if (sz) return { type: "deploy", unit: next, at: h, sea: sz };
        } else return { type: "deploy", unit: next, at: h };
      }
      return { type: "endPhase" };
    }
  }
}

/** Plays the active power's whole turn. Returns the new state. */
export function botTurn(s: GameState, maxSteps = 400): GameState {
  const who: PowerId = s.active;
  let steps = 0;
  while (!s.winner && s.active === who && steps++ < maxSteps) {
    const a = botAction(s);
    try { s = apply(s, a); } catch { s = apply(s, { type: "endPhase" }); }
  }
  void researchCost;
  return s;
}
