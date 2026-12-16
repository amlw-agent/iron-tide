// The whole-war ledger behind the player profile and the final war report: what each power spent on the war, which
// units it lost, and how its battles went against every other nation. Pure bookkeeping over the engine's own
// casualty lists, so web and iOS print the same figures.
import { def } from "./query";
import { POWERS, RULES, SEA_NAMES } from "./data";
import { battleLoss } from "./losses";
import { battleLuck } from "./luck";
import type { BattleInfo, GameState, Owner, PowerId, RoundDetail, UnitType } from "./types";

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

// ---- battle recaps ----
/** What one finished battle came to. Values are purchase credits; luck is hits minus expected hits (one decimal kept as tenths). */
export interface BattleRecord {
  loc: string; round: number; att: PowerId; def: Owner; result: "won" | "lost" | "draw";
  /** Rounds of fighting. */ rounds: number;
  attValue: number; defValue: number;   // value each side brought
  attLost: number; defLost: number;     // value each side lost
  attLuck: number; defLuck: number;     // tenths of a hit
  dice: number;                         // dice rolled by both sides
}
const valueOf = (us: { type: UnitType }[]) => us.reduce((n, u) => n + def(u.type).cost, 0);

/** Keep a compact record of a finished battle (called once, with the ledger count). */
export function recordBattleRecord(s: GameState, loc: string, info: BattleInfo, result: "won" | "lost" | "draw") {
  const h = info.history ?? [];
  const l = battleLoss(h), k = battleLuck(h);
  (s.warBattles ??= []).push({
    loc, round: s.round, att: s.active, def: info.start?.def[0]?.owner ?? "N", result, rounds: h.length,
    attValue: valueOf(info.start?.att ?? []), defValue: valueOf(info.start?.def ?? []), attLost: l.att.cost, defLost: l.def.cost,
    attLuck: Math.round(k.att.luck * 10), defLuck: Math.round(k.def.luck * 10), dice: k.att.dice + k.def.dice,
  });
}

export interface ContestedRegion { loc: string; battles: number; rounds: number; dice: number; unitsValue: number; valueLost: number; byAttacker: Partial<Record<PowerId, number>>; firstRound: number; lastRound: number }
export interface WarRecaps {
  battles: number;
  /** Most value on the field, both sides together. */
  biggest?: BattleRecord & { total: number };
  /** Best and worst dice of any one side in any one battle (overall, not only the viewer's side). */
  luckiest?: { rec: BattleRecord; side: "att" | "def"; power: Owner; luck: number };
  unluckiest?: { rec: BattleRecord; side: "att" | "def"; power: Owner; luck: number };
  /** Biggest gap between the value the two sides lost. */
  lopsided?: BattleRecord & { gap: number; winnerSide: "att" | "def" };
  /** Territories with the most battles (at least two), busiest first. */
  contested: ContestedRegion[];
}

export function warRecaps(s: GameState): WarRecaps {
  const recs = s.warBattles ?? [];
  const out: WarRecaps = { battles: recs.length, contested: [] };
  let bt = -1, lk: WarRecaps["luckiest"], ul: WarRecaps["unluckiest"], gap = 0;
  for (const r of recs) {
    const total = r.attValue + r.defValue;
    if (total > bt) { bt = total; out.biggest = { ...r, total }; }
    for (const side of ["att", "def"] as const) {
      if (r.dice <= 0) continue;
      const luck = (side === "att" ? r.attLuck : r.defLuck) / 10, power = side === "att" ? r.att : r.def;
      if (power === "N" ) continue;
      if (!lk || luck > lk.luck) lk = { rec: r, side, power, luck };
      if (!ul || luck < ul.luck) ul = { rec: r, side, power, luck };
    }
    const g = Math.abs(r.attLost - r.defLost);
    if (g > gap || (g === gap && g > 0 && out.lopsided && total > out.lopsided.attValue + out.lopsided.defValue)) {
      gap = g; out.lopsided = { ...r, gap: g, winnerSide: r.defLost > r.attLost ? "att" : "def" };
    }
  }
  if (lk && lk.luck > 0) out.luckiest = lk;
  if (ul && ul.luck < 0) out.unluckiest = ul;
  const by = new Map<string, ContestedRegion>();
  for (const r of recs) {
    const c = by.get(r.loc) ?? { loc: r.loc, battles: 0, rounds: 0, dice: 0, unitsValue: 0, valueLost: 0, byAttacker: {}, firstRound: r.round, lastRound: r.round };
    c.battles++; c.rounds += r.rounds; c.dice += r.dice; c.unitsValue += r.attValue + r.defValue; c.valueLost += r.attLost + r.defLost;
    c.byAttacker[r.att] = (c.byAttacker[r.att] ?? 0) + 1; c.firstRound = Math.min(c.firstRound, r.round); c.lastRound = Math.max(c.lastRound, r.round);
    by.set(r.loc, c);
  }
  out.contested = [...by.values()].filter((c) => c.battles >= 2).sort((a, b) => b.battles - a.battles || b.valueLost - a.valueLost).slice(0, 5);
  return out;
}

// ---- recap display: one set of words and figures for the web report, the PDF and iOS ----
export interface RecapCard { id: "biggest" | "luckiest" | "unluckiest" | "lopsided"; title: string; place: string; round: number; headline: string; detail: string; tone: "" | "good" | "bad" }
export interface RecapRegion { place: string; battles: number; rounds: number; dice: number; valueLost: number; unitsValue: number; span: string; attackers: string }
export interface RecapView { cards: RecapCard[]; regions: RecapRegion[]; battles: number }
const place = (loc: string) => RULES.regions[loc]?.name ?? SEA_NAMES[loc] ?? loc;
const who = (o: Owner) => (o === "N" ? "Neutral nations" : RULES.factions[o].name);
const lk = (n: number) => `${n > 0 ? "+" : n < 0 ? "−" : ""}${Math.abs(n).toFixed(1)}`;

export function recapView(s: GameState): RecapView {
  const r = warRecaps(s), cards: RecapCard[] = [];
  const vsLine = (b: BattleRecord) => `${who(b.att)} attacked ${who(b.def)}`;
  if (r.biggest) { const b = r.biggest; cards.push({ id: "biggest", title: "Biggest battle", place: place(b.loc), round: b.round, tone: "", headline: `${b.total} credits of units on the field`, detail: `${vsLine(b)} · ${b.attValue} vs ${b.defValue} · lost ${b.attLost} and ${b.defLost} · ${b.rounds} round${b.rounds === 1 ? "" : "s"}` }); }
  if (r.luckiest) { const l = r.luckiest, b = l.rec, mine = l.side === "att" ? b.attLuck : b.defLuck, theirs = l.side === "att" ? b.defLuck : b.attLuck; cards.push({ id: "luckiest", title: "Luckiest battle", place: place(b.loc), round: b.round, tone: "good", headline: `${who(l.power)} ${lk(l.luck)} luck`, detail: `${vsLine(b)} · ${who(l.power)} hit ${lk(mine / 10)} above the odds, the other side ${lk(theirs / 10)}` }); }
  if (r.unluckiest) { const l = r.unluckiest, b = l.rec; cards.push({ id: "unluckiest", title: "Unluckiest battle", place: place(b.loc), round: b.round, tone: "bad", headline: `${who(l.power)} ${lk(l.luck)} luck`, detail: `${vsLine(b)} · ${who(l.power)} fell short of the odds by ${Math.abs(l.luck).toFixed(1)} hits` }); }
  if (r.lopsided) { const b = r.lopsided, win = b.winnerSide === "att" ? b.att : b.def, lose = b.winnerSide === "att" ? b.def : b.att; cards.push({ id: "lopsided", title: "Most lopsided battle", place: place(b.loc), round: b.round, tone: "", headline: `${who(win)} out-traded ${who(lose)} by ${b.gap} credits`, detail: `Lost ${b.winnerSide === "att" ? b.attLost : b.defLost} against ${b.winnerSide === "att" ? b.defLost : b.attLost} · ${vsLine(b)}` }); }
  const regions = r.contested.map((c) => ({
    place: place(c.loc), battles: c.battles, rounds: c.rounds, dice: c.dice, valueLost: c.valueLost, unitsValue: c.unitsValue,
    span: c.firstRound === c.lastRound ? `round ${c.firstRound}` : `rounds ${c.firstRound}–${c.lastRound}`,
    attackers: (Object.entries(c.byAttacker) as [PowerId, number][]).sort((a, b) => b[1] - a[1]).map(([p, n]) => `${RULES.factions[p].name} ${n}`).join(", "),
  }));
  return { cards, regions, battles: r.battles };
}
