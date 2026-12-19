// Map selection: what a tap, a cancelled attack plan or a turn change does to the selected territory and the picked
// units. UI state only, no rules (legality and the refusal wording are the engine's). Shared by the web game (App.tsx)
// and the iOS bridge (apps/ios/bridge/bridge.ts), so both behave the same.
import { whyCantMove, type GameState, type Unit } from "@game/engine";

/** Tapping a place where picked units already stand reselects it (the pick is cleared); it is never a move to itself. */
export const tapsOrigin = (picked: Unit[], id: string): boolean => picked.some((u) => u.loc === id);

/** Why the picked units can't go to `id` (a tap that is not a highlighted target), or null when the tap should simply
 * select `id` and clear the pick: outside the move phases, nothing picked, or a tap on the picked units' own territory. */
export function tapRefusal(game: GameState, picked: Unit[], id: string): string | null {
  if (!picked.length || (game.phase !== "combat_move" && game.phase !== "noncombat") || tapsOrigin(picked, id)) return null;
  return picked.map((u) => whyCantMove(game, u, id, picked)).find(Boolean) ?? null;
}

/** Cancelling an attack plan (or a boarding choice) keeps the picked units and shows their territory again, so the
 * player sees what is still picked and can choose another target, or tap the territory to clear the pick. */
export const cancelSelection = (picked: Unit[], fallback: string | null): string | null => picked[0]?.loc ?? fallback;

/** Changes when the turn passes to another power. The selection and the territory panel are cleared on it, so the
 * previous power's territory is never left open as if it were the new power's. */
export const turnKey = (g: GameState): string => `${g.round}:${g.active}`;
