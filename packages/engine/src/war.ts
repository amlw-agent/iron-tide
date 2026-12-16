// The whole-war ledger behind the player profile and the final war report: what each power spent on the war, which
// units it lost, and how its battles went against every other nation. Pure bookkeeping over the engine's own
// casualty lists, so web and iOS print the same figures.
import { def } from "./query";
import { POWERS } from "./data";
import type { GameState, Owner, PowerId, RoundDetail, UnitType } from "./types";

export interface VsTally {
  battles: number; won: number; lost: number; drawn: number;
  /** Units of this opponent this power destroyed / units of this power the opponent destroyed, and their purchase value. */
  killed: number; killedValue: number; lostUnits: number; lostValue: number;
}
export interface WarTally {
  /** Credits spent: on units (net of refunds), research and facilities (building and repair). */
  units: number; research: number; facilities: number;
  lost: Partial<Record<UnitType, number>>; lostValue: number;
  vs: Partial<Record<Owner, VsTally>>;
}
export type WarLedger = Partial<Record<PowerId, WarTally>>;

const blank = (): WarTally => ({ units: 0, research: 0, facilities: 0, lost: {}, lostValue: 0, vs: {} });
const blankVs = (): VsTally => ({ battles: 0, won: 0, lost: 0, drawn: 0, killed: 0, killedValue: 0, lostUnits: 0, lostValue: 0 });
const tally = (s: GameState, p: PowerId): WarTally => ((s.war ??= {})[p] ??= blank());
const vs = (s: GameState, p: PowerId, o: Owner): VsTally => ((tally(s, p).vs[o] ??= blankVs()));

export function recordSpend(s: GameState, p: PowerId, kind: "units" | "research" | "facilities", credits: number) { tally(s, p)[kind] += credits; }

/** One round's casualties: every destroyed unit is charged to its owner and credited to the opposing power. */
export function recordWarRound(s: GameState, att: PowerId, dfn: Owner, d: RoundDetail) {
  const cas = [...d.pre.flatMap((e) => e.casualties), ...d.attCas, ...d.defCas];
  for (const c of cas) {
    if (c.fate !== "destroyed" || c.owner === "N") continue;
    const cost = def(c.type).cost;
    const victim = c.owner as PowerId;
    const killer: Owner = victim === att ? dfn : att;
    const t = tally(s, victim);
    t.lost[c.type] = (t.lost[c.type] ?? 0) + 1; t.lostValue += cost;
    const v = vs(s, victim, killer); v.lostUnits++; v.lostValue += cost;
    if (killer !== "N") { const k = vs(s, killer, victim); k.killed++; k.killedValue += cost; }
  }
}

/** A battle ended. `result` is from the attacker's side; a retreat counts as a lost attack. */
export function recordWarBattle(s: GameState, att: PowerId, dfn: Owner, result: "won" | "lost" | "draw") {
  const a = vs(s, att, dfn);
  a.battles++; if (result === "won") a.won++; else if (result === "lost") a.lost++; else a.drawn++;
  if (dfn !== "N") {
    const d = vs(s, dfn, att);
    d.battles++; if (result === "won") d.lost++; else if (result === "lost") d.won++; else d.drawn++;
  }
}

export interface WarTotals {
  spent: { units: number; research: number; facilities: number; total: number };
  lost: Partial<Record<UnitType, number>>; lostUnits: number; lostValue: number;
  battles: number; won: number; lostBattles: number; drawn: number;
  /** One row per opposing power (or neutral nation), most battles first. */
  vs: (VsTally & { opponent: Owner })[];
}
/** Roll the ledger up for a set of powers (one power, or a whole alliance). `opponents` limits the vs rows. */
export function warTotals(s: GameState, powers: PowerId[], opponents?: Owner[]): WarTotals {
  const spent = { units: 0, research: 0, facilities: 0, total: 0 };
  const lost: Partial<Record<UnitType, number>> = {};
  let lostValue = 0, battles = 0, won = 0, lostBattles = 0, drawn = 0;
  const rows = new Map<Owner, VsTally>();
  for (const p of powers) {
    const t = s.war?.[p]; if (!t) continue;
    spent.units += t.units; spent.research += t.research; spent.facilities += t.facilities;
    lostValue += t.lostValue;
    for (const [k, n] of Object.entries(t.lost)) lost[k as UnitType] = (lost[k as UnitType] ?? 0) + n!;
    for (const [o, v] of Object.entries(t.vs) as [Owner, VsTally][]) {
      if (powers.includes(o as PowerId)) continue; // fights between your own side's powers do not exist, but never count them
      if (opponents && !opponents.includes(o)) continue;
      const r = rows.get(o) ?? blankVs();
      for (const k of Object.keys(r) as (keyof VsTally)[]) r[k] += v[k];
      rows.set(o, r);
      battles += v.battles; won += v.won; lostBattles += v.lost; drawn += v.drawn;
    }
  }
  spent.total = spent.units + spent.research + spent.facilities;
  const order = [...POWERS, "N"] as Owner[];
  const vsRows = [...rows.entries()].sort((a, b) => b[1].battles - a[1].battles || order.indexOf(a[0]) - order.indexOf(b[0])).map(([opponent, v]) => ({ opponent, ...v }));
  return { spent, lost, lostUnits: Object.values(lost).reduce((n, x) => n + (x ?? 0), 0), lostValue, battles, won, lostBattles, drawn, vs: vsRows };
}
