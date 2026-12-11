import { RULES, landNeighbors, regionCoast, isSea } from "./data";
import { apply } from "./engine";
import { def, powerTeam, hostileAt, reachable, unitsAt, pendingBattles, hubCapacity, unitCost, regionTeam, researchCost } from "./query";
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
    for (const n of landNeighbors(c)) if (!dist.has(n)) { dist.set(n, dist.get(c)! + 1); q.push(n); }
  }
  return dist;
}
const strength = (us: Unit[], atk: boolean) => us.reduce((a, u) => a + (atk ? def(u.type).atk : def(u.type).def_) * (def(u.type).hp) / 10, 0);

/** Returns the next action for the active power, greedy and simple. */
export function botAction(s: GameState): Action {
  const p = s.active, t = powerTeam(p);
  switch (s.phase) {
    case "research":
      return { type: "research", attempts: s.toggles.research && s.credits[p] > 30 ? 1 : 0 };
    case "purchase": {
      const cap = s.heldHubs.reduce((a, h) => a + hubCapacity(s, h), 0) + 0;
      const queued = s.reserve[p].length;
      const menu: UnitType[] = ["infantry", "tank", "infantry", "artillery", "tank", "fighter", "infantry", "tank"];
      const pick = menu[queued % menu.length]!;
      if (queued < cap && unitCost(s, p, pick) <= s.credits[p]) return { type: "buy", unit: pick, n: 1 };
      if (queued < cap && s.credits[p] >= 3) return { type: "buy", unit: "infantry", n: 1 };
      return { type: "endPhase" };
    }
    case "combat_move": {
      const mine = s.units.filter((u) => u.owner === p && !u.loadedOn && def(u.type).dom !== "sea" && u.moves > 0);
      const targets = new Map<string, Unit[]>();
      for (const u of mine) {
        for (const [loc] of reachable(s, u)) {
          if (isSea(loc)) continue;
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
        const usable = pool.filter((u) => !(RULES.regions[u.loc]?.hub && u.type === "infantry" && unitsAt(s, u.loc).filter((x) => x.type === "infantry" && x.owner === p).length <= 1));
        const a = strength(usable, true), d = strength(defenders, false);
        const need = defenders.length === 0 ? 0 : d * (neutral ? 2.2 : 1.5);
        if (!usable.length || a <= need) continue;
        const value = (RULES.regions[loc]!.income + RULES.regions[loc]!.vp * 4 + (RULES.regions[loc]!.hub ? 6 : 0)) / (1 + d);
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
      const b = s.units.find((u) => u.owner === p && u.type === "bomber" && u.moves >= 0 && !isSea(u.loc) && RULES.regions[u.loc]!.hub && regionTeam(s, u.loc) !== t && s.owners[u.loc] !== "N" && !u.raiding);
      if (b) return { type: "raid", unitId: b.id };
      return { type: "endPhase" };
    }
    case "noncombat": {
      const dist = enemyDist(s);
      // aircraft home first
      for (const u of s.units) {
        if (u.owner !== p || def(u.type).dom !== "air") continue;
        const ok = (isSea(u.loc) ? !!u.loadedOn : regionTeam(s, u.loc) === t && !hostileAt(s, u.loc, t).length);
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
          const group = s.units.filter((x) => x.loc === u.loc && x.owner === p && x.type === u.type && x.moves > 0 && !x.loadedOn);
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
