// Luck: how a side's dice compared with what its target numbers predicted. A d10 that needs N or less hits with
// probability N/10, so a die's expected hits are N/10 (tenths of a hit are kept as the integer N).
// "luck" = actual hits - expected hits: positive means the dice ran hot, negative that they ran cold.
import type { GameState, LuckTally, PowerId, RoundDetail, DieRoll } from "./types";

export interface Luck { dice: number; hits: number; expected: number; luck: number }
export interface BattleLuck { att: Luck; def: Luck }

const p10 = (r: DieRoll) => Math.min(Math.max(r.need, 0), 10);
const make = (rolls: DieRoll[]): Luck => {
  const live = rolls.filter((r) => r.need > 0);
  const hits = live.filter((r) => r.hit).length, expTenths = live.reduce((n, r) => n + p10(r), 0);
  return { dice: live.length, hits, expected: expTenths / 10, luck: (hits * 10 - expTenths) / 10 };
};

/** Luck of each side over some rounds of one battle (every die the side rolled, including anti-air, bombardment and first strikes). */
export function battleLuck(history: RoundDetail[]): BattleLuck {
  const att: DieRoll[] = [], def: DieRoll[] = [];
  for (const d of history) {
    for (const p of d.pre) (p.side === "attacker" ? att : def).push(...p.rolls);
    att.push(...d.attRolls); def.push(...d.defRolls);
  }
  return { att: make(att), def: make(def) };
}

/** Add one round's dice to each rolling power's running tally. Neutral defenders are not a power and are not tracked. */
export function recordLuck(s: GameState, d: RoundDetail) {
  const all = [...d.pre.flatMap((p) => p.rolls), ...d.attRolls, ...d.defRolls];
  for (const r of all) {
    if (!(r.need > 0) || r.owner === "N") continue;
    const t: LuckTally = ((s.luck ??= {})[r.owner] ??= { dice: 0, hits: 0, expTenths: 0 });
    t.dice++; if (r.hit) t.hits++; t.expTenths += p10(r);
  }
}

/** A power's whole-game luck so far, in tenths of a hit (hits*10 - expected*10), an integer. */
export const luckOf = (s: GameState, p: PowerId): number => { const t = s.luck?.[p]; return t ? t.hits * 10 - t.expTenths : 0; };

/** Whole-game luck per power for display. */
export function powerLuck(s: GameState, p: PowerId): Luck {
  const t = s.luck?.[p] ?? { dice: 0, hits: 0, expTenths: 0 };
  return { dice: t.dice, hits: t.hits, expected: t.expTenths / 10, luck: (t.hits * 10 - t.expTenths) / 10 };
}
