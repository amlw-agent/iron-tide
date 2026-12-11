import { RULES, landNeighbors } from "./data";
import { roll } from "./rng";
import { def, has, abilities, hostileAt, powerTeam, unitTeam, unitById, cargoOf } from "./query";
import type { GameState, PowerId, Team, Unit } from "./types";

/** Optional observer: receives a play-by-play of every roll so a UI can depict it. Never affects outcomes. */
export type CombatEvent =
  | { t: "round"; loc: string; round: number }
  | { t: "shot"; kind: "aa" | "bombard" | "strike" | "main"; side: "atk" | "def"; unitId: string; unitType: string; need: number; roll: number; hit: boolean }
  | { t: "impact"; targetSide: "atk" | "def"; targetId: string; targetType: string; destroyed: boolean };
let observer: ((e: CombatEvent) => void) | null = null;
export function setCombatObserver(fn: ((e: CombatEvent) => void) | null) { observer = fn; }
const emit = (e: CombatEvent) => { if (observer) observer(e); };

export function removeUnit(s: GameState, id: string) {
  const dead = new Set<string>([id]);
  for (const u of s.units) if (u.loadedOn && dead.has(u.loadedOn)) dead.add(u.id);
  s.units = s.units.filter((u) => !dead.has(u.id));
}

const isShipFight = (loc: string) => RULES.seaZones.includes(loc);
export const isArmed = (u: Unit) => def(u.type).atk > 0 || u.type === "aa_gun";

function statFor(s: GameState, u: Unit, attacking: boolean, ctx: { loc: string; round: number; enemies: Unit[]; pairBoost: boolean }): number {
  const d = def(u.type);
  const owner = u.owner as PowerId;
  let v = attacking ? d.atk : d.def_;
  if (attacking) {
    if (u.type === "tank" && has(s, owner, "heavy_tanks")) v += 1;
    if (u.type === "tank" && abilities(s) && owner === "G" && ctx.round === 0 && s.owners[u.from] === "G") v = Math.max(v, 7);
    if (d.dom === "air" && abilities(s) && owner === "J" && isShipFight(ctx.loc)) v += 1;
    if (ctx.pairBoost) v += 2;
  } else if (u.type === "infantry" && has(s, owner, "fortified_hubs") && RULES.regions[ctx.loc]?.hub) v += 1;
  if (u.type === "destroyer" && has(s, owner, "sonar") && ctx.enemies.some((e) => e.type === "submarine")) v += 1;
  return Math.min(v, 10);
}

const order = (a: Unit, b: Unit) => {
  const ua = isArmed(a) ? 0 : 1, ub = isArmed(b) ? 0 : 1;
  if (ua !== ub) return ua - ub;
  const da = a.dmg > 0 ? 0 : 1, db = b.dmg > 0 ? 0 : 1;
  if (da !== db) return da - db;
  return def(a.type).cost - def(b.type).cost;
};

function applyHits(s: GameState, side: Unit[], hits: number, noAir = false, sideName: "atk" | "def" = "def"): number {
  let applied = 0;
  for (let i = 0; i < hits; i++) {
    const pool = side.filter((u) => s.units.includes(u) && (!noAir || def(u.type).dom !== "air")).sort(order);
    const t = pool[0];
    if (!t) break;
    applied++;
    const dead = t.dmg + 1 >= def(t.type).hp;
    emit({ t: "impact", targetSide: sideName, targetId: t.id, targetType: t.type, destroyed: dead });
    if (dead) { removeUnit(s, t.id); } else t.dmg += 1;
  }
  return applied;
}

export function battleSides(s: GameState, loc: string) {
  const team = powerTeam(s.active);
  const atk = s.units.filter((u) => u.loc === loc && !u.loadedOn && !u.raiding && unitTeam(u) === team);
  const dfn = hostileAt(s, loc, team);
  return { atk, dfn };
}

/** Roll one full round. Returns log lines. */
export function fightRound(s: GameState, loc: string): string[] {
  const lines: string[] = [];
  const info = (s.battles[loc] ??= { round: 0, done: false });
  const first = info.round === 0;
  const sea = isShipFight(loc);
  let { atk, dfn } = battleSides(s, loc);
  const team = powerTeam(s.active);

  if (first && !sea) {
    // anti-air volley (one per region)
    if (dfn.some((u) => u.type === "aa_gun")) {
      const dOwner = dfn.find((u) => u.type === "aa_gun")!.owner;
      const thr = dOwner !== "N" && has(s, dOwner, "radar") ? 5 : 4;
      const air = atk.filter((u) => def(u.type).dom === "air");
      let killed = 0;
      const aaUnit = dfn.find((u) => u.type === "aa_gun")!;
      for (const a of air) {
        const r = roll(s);
        emit({ t: "shot", kind: "aa", side: "def", unitId: aaUnit.id, unitType: "aa_gun", need: thr, roll: r, hit: r <= thr });
        if (r <= thr) { emit({ t: "impact", targetSide: "atk", targetId: a.id, targetType: a.type, destroyed: true }); removeUnit(s, a.id); killed++; }
      }
      if (air.length) lines.push(`Anti-air fires at ${air.length} aircraft: ${killed} shot down`);
    }
    if (info.amphibFrom) {
      const ships = s.units.filter((u) => u.loc === info.amphibFrom && !u.loadedOn && unitTeam(u) === team && (u.type === "cruiser" || u.type === "battleship"));
      let hits = 0;
      for (const sh of ships) {
        const shots = u2shots(sh);
        for (let k = 0; k < shots; k++) { const r = roll(s); const h = r <= def(sh.type).atk; emit({ t: "shot", kind: "bombard", side: "atk", unitId: sh.id, unitType: sh.type, need: def(sh.type).atk, roll: r, hit: h }); if (h) hits++; }
      }
      if (ships.length) {
        const n = applyHits(s, dfn, hits, false, "def");
        lines.push(`Bombardment: ${hits} hits, ${n} defenders lost`);
      }
    }
    ({ atk, dfn } = battleSides(s, loc));
  }

  const ctxFor = (round: number, enemies: Unit[]) => ({ loc, round, enemies, pairBoost: false });
  const rollSide = (side: Unit[], enemies: Unit[], attacking: boolean, filter: (u: Unit) => boolean, kind: "strike" | "main" = "main") => {
    let subHits = 0, hits = 0;
    const art = side.filter((u) => u.type === "artillery").length;
    let boost = attacking ? art : 0;
    for (const u of side.filter(filter)) {
      const c = { ...ctxFor(info.round, enemies), pairBoost: false };
      if (attacking && u.type === "infantry" && boost > 0) { c.pairBoost = true; boost--; }
      const need = statFor(s, u, attacking, c);
      if (need > 0) {
        const r = roll(s), h = r <= need;
        emit({ t: "shot", kind, side: attacking ? "atk" : "def", unitId: u.id, unitType: u.type, need, roll: r, hit: h });
        if (h) { if (u.type === "submarine") subHits++; else hits++; }
      }
    }
    return { hits, subHits };
  };

  const enemyDestroyer = (side: Unit[]) => side.some((u) => u.type === "destroyer");
  const firstStrike = (u: Unit, enemies: Unit[]) => u.type === "submarine" && !enemyDestroyer(enemies);

  // submarine first strike: rolled together, applied before everyone else rolls
  let killedD = 0, killedA = 0;
  emit({ t: "round", loc, round: info.round + 1 });
  if (sea) {
    const aFS = rollSide(atk, dfn, true, (u) => firstStrike(u, dfn), "strike");
    const dFS = rollSide(dfn, atk, false, (u) => firstStrike(u, atk), "strike");
    killedD += applyHits(s, dfn, aFS.subHits + aFS.hits, true, "def");
    killedA += applyHits(s, atk, dFS.subHits + dFS.hits, true, "atk");
    ({ atk, dfn } = battleSides(s, loc));
  }
  const aG = rollSide(atk, dfn, true, (u) => !sea || !firstStrike(u, dfn));
  const dG = rollSide(dfn, atk, false, (u) => !sea || !firstStrike(u, atk));
  killedD += applyHits(s, dfn, aG.subHits, true, "def") + applyHits(s, dfn, aG.hits, false, "def");
  killedA += applyHits(s, atk, dG.subHits, true, "atk") + applyHits(s, atk, dG.hits, false, "atk");
  lines.push(`Round ${info.round + 1}: attacker scores ${killedD} hit${killedD === 1 ? "" : "s"}, defender scores ${killedA}`);
  info.round += 1;
  return lines;
}
function u2shots(u: Unit) { return u.type === "battleship" ? 2 : 1; }

/** After a round: is the battle over? */
export function battleStatus(s: GameState, loc: string): "ongoing" | "attacker_won" | "defender_won" {
  const { atk, dfn } = battleSides(s, loc);
  if (!dfn.length) return atk.length ? "attacker_won" : "defender_won";
  if (!atk.length) return "defender_won";
  return "ongoing";
}

export function neutralNeighborsBoost(s: GameState, region: string) {
  for (const n of landNeighbors(region)) {
    if (s.owners[n] === "N" && n !== region) {
      s.units.push({ id: `u${s.nextId++}`, type: "infantry", owner: "N", loc: n, dmg: 0, moves: 0, from: n });
    }
  }
}
export { unitById, cargoOf };
void ({} as Team);
