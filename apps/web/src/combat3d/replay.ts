// Turns the engine's per-round battle detail (RoundDetail) into a "replay" the 3D scene can depict.
// The engine stays the source of truth: nothing here decides an outcome, it only pairs
// each die with the unit the engine says it struck (or went wide of).
import seaNames from "../data/seaanchors.json";
import { battleBearing } from "./bearing";
import { RULES, def as unitDef, type BattleReport, type GameState, type PowerId, type Casualty, type DieRoll, type Owner, type RoundDetail, type UnitSnap, type UnitType } from "@game/engine";

export type Side = "atk" | "def";
export interface RUnit { id: string; type: UnitType; owner: Owner; side: Side; dmg: number; atk?: number; def?: number }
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
  /** Real compass bearing the attackers come from, and whether that is east of the battlefield (the scene is then mirrored). */
  bearing: number; atkEast: boolean;
  attackerOwner: Owner; defenderOwner: Owner;
  units: RUnit[]; rounds: RoundReplay[]; seed: number;
}

const hash = (s: string) => { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619); return h >>> 0; };

/** Pair each hit with whether it finished its target, using the engine's casualty list. */
function beatsFor(rolls: DieRoll[], cas: Casualty[], side: Side, kind: Beat["kind"], round: number): Beat[] {
  const fates = new Map<string, ("destroyed" | "damaged")[]>();
  for (const c of cas) { const a = fates.get(c.unitId) ?? []; a.push(c.fate); fates.set(c.unitId, a); }
  // a unit that took two hits is first damaged, then destroyed
  for (const a of fates.values()) a.sort((x, y) => (x === y ? 0 : x === "damaged" ? -1 : 1));
  const seen = new Map<string, number>();
  const out: Beat[] = [];
  for (const r of rolls) {
    if (!(r.need > 0)) continue;
    let destroyed = false;
    if (r.hit && r.targetId) { const k = seen.get(r.targetId) ?? 0; seen.set(r.targetId, k + 1); destroyed = fates.get(r.targetId)?.[k] === "destroyed"; }
    out.push({ round, kind, shooterId: r.unitId, shooterType: r.type, shooterSide: side, need: r.need, roll: r.roll, hit: r.hit, targetId: r.targetId ?? "", targetType: "infantry", targetSide: side === "atk" ? "def" : "atk", destroyed });
  }
  return out;
}

/** Build a replay of rounds `from..end` (0-based index into report.history) of a resolved battle. */
export function replayFromReport(report: BattleReport, from = 0, owners?: { atk?: Owner; def?: Owner }): Replay | null {
  const hist = report.history ?? []; const start = report.start;
  if (!start || from >= hist.length) return null;
  const att: UnitSnap[] = from > 0 ? hist[from - 1]!.attLeft : start.att, dfn: UnitSnap[] = from > 0 ? hist[from - 1]!.defLeft : start.def;
  const stats = (t: UnitType) => { const d = unitDef(t); return { atk: d.atk, def: d.def_ }; };
  const units: RUnit[] = [...att.map((u) => ({ ...u, ...stats(u.type), side: "atk" as Side })), ...dfn.map((u) => ({ ...u, ...stats(u.type), side: "def" as Side }))];
  const known = new Set(units.map((u) => u.id));
  // shore-bombardment ships are not in the battle's own unit list; add them from their rolls
  const rounds: RoundReplay[] = [];
  const addShooters = (rolls: DieRoll[], side: Side) => { for (const r of rolls) if (!known.has(r.unitId)) { known.add(r.unitId); units.push({ id: r.unitId, type: r.type, owner: r.owner, side, dmg: 0, ...stats(r.type) }); } };
  for (const d of hist.slice(from) as RoundDetail[]) {
    const pre: Beat[] = [];
    for (const pe of d.pre) {
      const side: Side = pe.side === "attacker" ? "atk" : "def"; addShooters(pe.rolls, side);
      pre.push(...beatsFor(pe.rolls, pe.casualties, side, pe.kind === "aa" ? "aa" : pe.kind === "bombard" ? "bombard" : "strike", 0));
    }
    const main = [...beatsFor(d.attRolls, d.defCas, "atk", "main", d.n), ...beatsFor(d.defRolls, d.attCas, "def", "main", d.n)];
    if (pre.length) rounds.push({ round: 0, beats: pre });
    rounds.push({ round: d.n, beats: main });
  }
  const type = new Map(units.map((u) => [u.id, u]));
  for (const rd of rounds) for (const b of rd.beats) { const t = type.get(b.targetId); if (t) { b.targetType = t.type; b.targetSide = t.side; } if (!b.targetId) { const foe = units.find((u) => u.side !== b.shooterSide); if (foe) { b.targetId = foe.id; b.targetType = foe.type; b.targetSide = foe.side; } } }
  const reg = RULES.regions[report.loc];
  return {
    key: `${report.loc}:${from}:${hist.length}:${report.rounds}`, loc: report.loc, name: reg?.name ?? (seaNames as unknown as Record<string, [number, number, string]>)[report.loc]?.[2] ?? report.loc.replace(/_/g, " "), sea: RULES.seaZones.includes(report.loc),
    terrain: reg?.terrain ?? "sea", amphib: !!report.amphib, ...((b) => ({ bearing: b.deg, atkEast: b.atkEast }))(battleBearing(report.loc, report.attacker, !!report.amphib)), units, rounds, seed: hash(`${report.loc}:${from}`),
    attackerOwner: owners?.atk ?? att[0]?.owner ?? report.attacker, defenderOwner: owners?.def ?? dfn[0]?.owner ?? "N",
  };
}

const OUTCOME: Record<string, string> = { attacker_won: "Victory", defender_won: "Attack repelled", retreated: "Retreat", draw: "Mutual destruction", stalemate: "Stalemate", ongoing: "" };
export interface BattleScene { replay: Replay; outcome: string }
export const battleKey = (game: GameState, r: BattleReport) => `${r.loc}|${r.round ?? game.round}|${r.attacker}`;
/** Seed `played` from a loaded game so its last battle is not shown again. */
export function markPlayed(game: GameState, played: Map<string, number>) {
  const r = game.lastReport; if (r?.history) played.set(battleKey(game, r), r.history.length);
}
/**
 * The ONE rule for "does this game state owe the player a 3D battle scene": used by the web host and the iOS bridge alike,
 * so the two clients cannot drift. The last report outlives its turn, so only the power that fought it may queue it;
 * `played` counts the rounds already shown per battle.
 */
export function freshBattleScene(game: GameState, controllers: Record<PowerId, "human" | "bot" | "remote">, played: Map<string, number>, watching: boolean): BattleScene | null {
  const r = game.lastReport;
  if (!r?.history?.length || r.attacker !== game.active) return null;
  // the report outlives its turn: the same power comes round again next round with the old report still attached
  if (r.round !== undefined && r.round !== game.round) return null;
  const key = battleKey(game, r), done = played.get(key) ?? 0;
  if (r.history.length <= done) return null;
  played.set(key, r.history.length);
  const replay = replayFromReport(r, done);
  if (!replay || !replay.rounds.length) return null;
  const seen = controllers[game.active] === "human" || (replay.defenderOwner !== "N" && controllers[replay.defenderOwner as PowerId] === "human");
  if (!seen || !watching) return null;
  return { replay, outcome: r.history.length === done + replay.rounds.filter((x) => x.round > 0).length ? OUTCOME[r.outcome] ?? "" : "" };
}
