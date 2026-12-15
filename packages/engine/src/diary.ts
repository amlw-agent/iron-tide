import type { DiaryEntry, GameState, PowerId } from "./types";

export interface DiaryTurn { round: number; power: PowerId; items: DiaryEntry[] }
export interface DiaryFilter {
  /** Show only this power's turns. */
  power?: PowerId | null;
  /** Show only this round. */
  round?: number | null;
  /** Include plain troop moves (hidden by default). */
  moves?: boolean;
}
export interface DiaryView {
  /** Rounds that have any visible entry, ascending. */
  rounds: number[];
  /** Powers that have any visible entry. */
  powers: PowerId[];
  /** Newest turn first. */
  turns: DiaryTurn[];
}

/** What `viewer` may read: private notes (research rolls) stay with their owner; spectators (null) see none. */
export function visibleDiary(game: GameState, viewer: PowerId | null): DiaryEntry[] {
  return (game.diary ?? []).filter((e) => !e.only || e.only === viewer);
}

/** The war diary grouped by turn, filtered by power and round. Shared by web and iOS. */
export function diaryView(game: GameState, viewer: PowerId | null, f: DiaryFilter = {}): DiaryView {
  const all = visibleDiary(game, viewer);
  const rounds = [...new Set(all.map((e) => e.round))].sort((a, b) => a - b);
  const powers = [...new Set(all.map((e) => e.power))];
  const turns: DiaryTurn[] = [];
  for (const e of all) {
    if (f.power && e.power !== f.power) continue;
    if (f.round != null && e.round !== f.round) continue;
    if (!f.moves && e.kind === "move") continue;
    const last = turns[turns.length - 1];
    if (last && last.round === e.round && last.power === e.power) last.items.push(e);
    else turns.push({ round: e.round, power: e.power, items: [e] });
  }
  return { rounds, powers, turns: turns.reverse() };
}
