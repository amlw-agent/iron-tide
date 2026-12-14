// Plays one bot-vs-bot game and boils it down to the rows the dataset keeps.
import { RULES, apply, botAction, newGame, isSea, vpOf, grossTeamIncome, powerTeam, pendingBattles, DEFAULT_STYLE, POWERS } from "@game/engine";
import type { Action, BotStyle, GameState, PowerId, Team, Toggles, UnitSnap } from "@game/engine";
import { botAction as baselineAction } from "./baseline-bot";

export type BotKind = "current" | "baseline";
export interface GameSpec {
  seed: number;
  toggles: Partial<Toggles>;
  styles: Record<Team, BotStyle>;
  bots: Record<Team, BotKind>;
}
export interface BattleRow {
  round: number; attacker: PowerId; loc: string; kind: "land" | "sea" | "amphibious"; outcome: string; rounds: number;
  attValue: number; defValue: number; attLost: number; defLost: number; bombardShots: number; bombardKills: number; airInvolved: number;
}
export interface TurnRow { round: number; power: PowerId; axisVp: number; alliesVp: number; axisIncome: number; alliesIncome: number; units: number; value: number }
export interface GameRow {
  seed: number; winner: string; reason: string; rounds: number;
  axisVp: number; alliesVp: number; axisIncome: number; alliesIncome: number;
  firstCapitalPower: string | null; firstCapitalRound: number | null;
  luckAxis: number; luckAllies: number;
  styles: Record<Team, BotStyle>; bots: Record<Team, BotKind>;
  battles: BattleRow[]; turns: TurnRow[];
  bought: Record<string, number>; // "power:unit"
  events: Record<string, number>; // raids, loads, landings, ...
  capitalsLost: Partial<Record<PowerId, number>>; // round first lost
  error: string | null;
}

export const CAPITALS: Record<PowerId, string> = { J: "rising_isles", B: "brit_isles", G: "rhineland", A: "atl_seaboard", R: "muscovy" };

/** Seeded choice of how each side plays, so a batch covers cautious, bold, naval-minded and land-minded opponents. */
export function styleFor(seed: number, side: number): BotStyle {
  let x = (Math.imul(seed ^ (side * 0x9e3779b9), 2654435761) >>> 0) || 1;
  const pick = <T>(a: T[]): T => { x ^= x << 13; x >>>= 0; x ^= x >>> 17; x ^= x << 5; x >>>= 0; return a[x % a.length]!; };
  return { aggression: pick([0.95, 1.05, 1.2]), naval: pick([0.7, 1, 1.3]), air: pick([0.7, 1, 1.3]), armor: pick([0.8, 1, 1.25]) };
}
export { DEFAULT_STYLE };

const value = (us: UnitSnap[]) => us.reduce((n, u) => n + RULES.units[u.type].cost, 0);

export function playGame(spec: GameSpec): GameRow {
  let s: GameState = newGame(spec.seed, spec.toggles);
  const row: GameRow = {
    seed: spec.seed, winner: "none", reason: "", rounds: 0, axisVp: 0, alliesVp: 0, axisIncome: 0, alliesIncome: 0,
    firstCapitalPower: null, firstCapitalRound: null, luckAxis: 0, luckAllies: 0, styles: spec.styles, bots: spec.bots,
    battles: [], turns: [], bought: {}, events: {}, capitalsLost: {}, error: null,
  };
  const count = (k: string, n = 1) => { row.events[k] = (row.events[k] ?? 0) + n; };
  let steps = 0;
  // what each power did with the turn in hand, to spot a seat with nothing to do
  const turn = { attacks: 0, captures: 0, bought: 0 };
  const turnEnd = (p: PowerId, st: GameState) => {
    count(`eng:${p}:turns`);
    if (turn.attacks || turn.captures) count(`eng:${p}:fought`);
    else if (!turn.bought) count(`eng:${p}:idle`);
    count(`eng:${p}:attacks`, turn.attacks); count(`eng:${p}:captures`, turn.captures); count(`eng:${p}:bought`, turn.bought);
    turn.attacks = 0; turn.captures = 0; turn.bought = 0;
    const mine = st.units.filter((u) => u.owner === p);
    row.turns.push({ round: s.round, power: p, axisVp: vpOf(st, "Axis"), alliesVp: vpOf(st, "Allies"), axisIncome: grossTeamIncome(st, "Axis"), alliesIncome: grossTeamIncome(st, "Allies"), units: mine.length, value: mine.reduce((n, u) => n + RULES.units[u.type].cost, 0) });
  };
  while (!s.winner && steps++ < 20000) {
    const p = s.active, t = powerTeam(p);
    let a: Action = spec.bots[t] === "baseline" ? baselineAction(s) : botAction(s, spec.styles[t]);
    // the log, diary and history only matter to a screen; dropping them keeps each step cheap
    s.log = []; s.diary = []; s.history = [];
    let next: GameState;
    try { next = apply(s, a); }
    catch (e) {
      count("rejected_actions");
      a = { type: "endPhase" };
      try { next = apply(s, a); }
      catch {
        const l = pendingBattles(s)[0];
        if (!l) { row.error = (e as Error).message; break; }
        a = { type: "fight", loc: l, mode: "all" };
        next = apply(s, a);
      }
    }
    if (a.type === "move") {
      const u = next.units.find((x) => x.id === (a as { unitIds: string[] }).unitIds[0]);
      const was = s.units.find((x) => x.id === (a as { unitIds: string[] }).unitIds[0]);
      if (u?.loadedOn && was && !was.loadedOn && RULES.units[u.type].dom === "land") count("loads", a.unitIds.length);
      if (was?.loadedOn && u && !u.loadedOn && RULES.units[u.type].dom === "land") count(powerTeam(p) === "Axis" ? "unloads_axis" : "unloads_allies", a.unitIds.length);
    }
    if (a.type === "raid" || (a.type === "move" && a.raid)) count("raids");
    if (a.type === "retreat") count("retreats");
    else if (a.type === "buy") { row.bought[`${p}:${a.unit}`] = (row.bought[`${p}:${a.unit}`] ?? 0) + a.n; turn.bought += a.n; }
    else if (a.type === "buildFacility") count("facilities_built");
    else if (a.type === "research") count("research_attempts", a.attempts);
    if ((a.type === "fight" || a.type === "retreat") && next.lastReport && next.lastReport.outcome !== "ongoing") {
      const r = next.lastReport;
      const start = r.start, last = r.history?.[r.history.length - 1];
      if (start && last) {
        const bomb = r.history![0]!.pre.find((e) => e.kind === "bombard");
        turn.attacks++;
        for (const d of new Set(start.def.map((u) => u.owner))) if (d !== "N") count(`eng:${d}:defended`);
        row.battles.push({
          round: s.round, attacker: r.attacker, loc: r.loc, kind: isSea(r.loc) ? "sea" : r.amphib ? "amphibious" : "land", outcome: r.outcome, rounds: r.rounds,
          attValue: value(start.att), defValue: value(start.def), attLost: value(start.att) - value(last.attLeft), defLost: value(start.def) - value(last.defLeft),
          bombardShots: bomb?.rolls.length ?? 0, bombardKills: bomb?.casualties.filter((c) => c.fate === "destroyed").length ?? 0,
          airInvolved: [...start.att, ...start.def].filter((u) => RULES.units[u.type].dom === "air").length,
        });
      }
    }
    for (const id in next.owners) if (next.owners[id] !== s.owners[id]) turn.captures++;
    // a capital changing hands
    for (const c of POWERS) {
      if (row.capitalsLost[c] !== undefined) continue;
      const o = next.owners[CAPITALS[c]]!;
      if (o !== "N" && powerTeam(o) !== powerTeam(c)) {
        row.capitalsLost[c] = s.round;
        if (!row.firstCapitalPower) { row.firstCapitalPower = c; row.firstCapitalRound = s.round; }
      }
    }
    if (next.active !== p || next.winner) turnEnd(p, next);
    s = next;
  }
  row.winner = s.winner ?? "none";
  row.reason = !s.winner ? (row.error ? "error" : "step cap") : s.winReason?.startsWith("holds") ? "victory points" : s.winReason?.startsWith("turn limit") ? "turn limit" : "hubs eliminated";
  row.rounds = Math.min(s.round, s.toggles.turn_limit);
  row.axisVp = vpOf(s, "Axis"); row.alliesVp = vpOf(s, "Allies");
  row.axisIncome = grossTeamIncome(s, "Axis"); row.alliesIncome = grossTeamIncome(s, "Allies");
  for (const c of POWERS) {
    const l = s.luck?.[c];
    if (!l) continue;
    const d = l.hits - l.expTenths / 10;
    if (powerTeam(c) === "Axis") row.luckAxis += d; else row.luckAllies += d;
  }
  return row;
}
