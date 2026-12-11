// Turns the engine's play-by-play (CombatEvent[]) into a "replay" the 3D scene can depict.
// The engine stays the source of truth: nothing here decides an outcome, it only pairs
// each winning roll with the unit that engine actually removed or damaged.
import { RULES, battleSides, apply, setCombatObserver, type Action, type CombatEvent, type GameState, type Owner, type UnitType } from "@game/engine";

export type Side = "atk" | "def";
export interface RUnit { id: string; type: UnitType; owner: Owner; side: Side; dmg: number }
export interface Beat {
  round: number; kind: "aa" | "bombard" | "strike" | "main";
  shooterId: string; shooterType: UnitType; shooterSide: Side;
  need: number; roll: number; hit: boolean;
  targetId: string; targetType: UnitType; targetSide: Side;
  destroyed: boolean; // the engine removed the target
}
export interface RoundReplay { round: number; beats: Beat[] }
export interface Replay {
  key: string; loc: string; name: string; sea: boolean; terrain: string; amphib: boolean;
  attackerOwner: Owner; defenderOwner: Owner;
  units: RUnit[]; rounds: RoundReplay[]; seed: number;
}

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };
function rng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

/** Apply an engine action; if it is a battle, also return a replay of what happened. */
export function applyWithReplay(game: GameState, a: Action): { game: GameState; replay: Replay | null } {
  if (a.type !== "fight") return { game: apply(game, a), replay: null };
  const { atk, dfn } = battleSides(game, a.loc);
  const units: RUnit[] = [
    ...atk.map((u) => ({ id: u.id, type: u.type, owner: u.owner, side: "atk" as Side, dmg: u.dmg })),
    ...dfn.map((u) => ({ id: u.id, type: u.type, owner: u.owner, side: "def" as Side, dmg: u.dmg })),
  ];
  const amphib = !!game.battles[a.loc]?.amphibFrom;
  // bombarding ships sit in another zone; list them so the scene can show them offshore
  const events: CombatEvent[] = [];
  setCombatObserver((e) => events.push(e));
  let next: GameState;
  try { next = apply(game, a); } finally { setCombatObserver(null); }
  const bombardIds = new Set(events.filter((e) => e.t === "shot" && e.kind === "bombard").map((e) => (e as any).unitId as string));
  for (const u of game.units) if (bombardIds.has(u.id) && !units.some((x) => x.id === u.id)) units.push({ id: u.id, type: u.type, owner: u.owner, side: "atk", dmg: u.dmg });
  const reg = RULES.regions[a.loc];
  const replay = buildReplay(`${a.loc}:${game.round}:${game.rng}`, a.loc, reg?.name ?? a.loc, RULES.seaZones.includes(a.loc), reg?.terrain ?? "sea", amphib, units, events);
  if (!replay.rounds.length) return { game: next, replay: null };
  return { game: next, replay };
}

export function buildReplay(key: string, loc: string, name: string, sea: boolean, terrain: string, amphib: boolean, units: RUnit[], events: CombatEvent[]): Replay {
  const seed = hash(key), rand = rng(seed);
  const byId = new Map(units.map((u) => [u.id, u]));
  const alive = new Map(units.map((u) => [u.id, true]));
  const rounds: RoundReplay[] = [];
  let cur: RoundReplay | null = null;
  let pending: Beat[] = [];
  let roundAlive: RUnit[] = [];
  const open = (n: number) => { cur = { round: n, beats: [] }; rounds.push(cur); pending = []; roundAlive = units.filter((u) => alive.get(u.id)); };
  const flush = () => {
    // rolls the engine scored but had nothing left to remove: show them landing on a living enemy anyway
    for (const b of pending) { const t = roundAlive.filter((u) => u.side !== b.shooterSide && alive.get(u.id))[0]; if (t) { b.targetId = t.id; b.targetType = t.type; b.targetSide = t.side; } }
    pending = [];
  };
  for (const e of events) {
    if (e.t === "round") { flush(); open(e.round); continue; }
    if (!cur) open(0); // pre-round volleys (anti-air, shore bombardment)
    const c = cur as RoundReplay | null; if (!c) continue;
    if (e.t === "shot") {
      const shooter = byId.get(e.unitId);
      const side: Side = e.side;
      const foes = roundAlive.filter((u) => u.side !== side && alive.get(u.id) && true);
      const pool = e.kind === "aa" ? foes.filter((u) => ["fighter", "bomber"].includes(u.type)) : foes;
      const pick = (pool.length ? pool : foes)[Math.floor(rand() * (pool.length || foes.length))];
      const b: Beat = {
        round: c.round, kind: e.kind, shooterId: e.unitId, shooterType: (shooter?.type ?? e.unitType) as UnitType, shooterSide: side,
        need: e.need, roll: e.roll, hit: e.hit,
        targetId: pick?.id ?? "", targetType: pick?.type ?? "infantry", targetSide: side === "atk" ? "def" : "atk", destroyed: false,
      };
      c.beats.push(b);
      if (e.hit) pending.push(b);
    } else {
      let idx = pending.findIndex((b) => b.shooterSide !== e.targetSide && b.shooterType === "submarine");
      if (idx < 0) idx = pending.findIndex((b) => b.shooterSide !== e.targetSide);
      const b = idx >= 0 ? pending.splice(idx, 1)[0]! : undefined;
      if (b) { b.targetId = e.targetId; b.targetType = e.targetType as UnitType; b.targetSide = e.targetSide; b.destroyed = e.destroyed; }
      if (e.destroyed) alive.set(e.targetId, false);
    }
  }
  flush();
  return {
    key, loc, name, sea, terrain, amphib, units, rounds, seed,
    attackerOwner: units.find((u) => u.side === "atk")?.owner ?? "N",
    defenderOwner: units.find((u) => u.side === "def")?.owner ?? "N",
  };
}
