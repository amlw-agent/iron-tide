// War profit: for each power, the sum over all its battles of (enemy value destroyed - own value lost), plus any
// credits it seized by capturing an industrial facility. Neutral defenders are not a power and are not tracked.
import { roundLoss } from "./losses";
import type { GameState, PowerId, ProfitTally, RoundDetail } from "./types";

const tally = (s: GameState, p: PowerId): ProfitTally => ((s.profit ??= {})[p] ??= { battles: 0, net: 0, loot: 0 });

/** Add one round's profit to the attacker and defender tallies. `first` marks round one, which counts the battle. */
export function recordProfit(s: GameState, att: PowerId, dfn: PowerId | "N", d: RoundDetail, first: boolean) {
  const l = roundLoss(d), net = l.def.cost - l.att.cost;
  const a = tally(s, att);
  a.net += net; if (first) a.battles++;
  if (dfn !== "N") { const t = tally(s, dfn); t.net -= net; if (first) t.battles++; }
}

/** Credits a power seized by capturing an industrial facility. */
export function recordLoot(s: GameState, p: PowerId, credits: number) { tally(s, p).loot += credits; }

export interface PowerProfit { battles: number; net: number; loot: number; total: number }
/** A power's whole-game war profit for display. */
export function powerProfit(s: GameState, p: PowerId): PowerProfit {
  const t = s.profit?.[p] ?? { battles: 0, net: 0, loot: 0 };
  return { ...t, total: t.net + t.loot };
}
