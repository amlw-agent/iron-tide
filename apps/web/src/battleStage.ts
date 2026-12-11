import type { ComponentType } from "react";
import type { GameState, RoundDetail } from "@game/engine";

/** Props handed to a (3D) battle viewer. `detail` is the round that was just rolled; each DieRoll has unitId (shooter),
 *  targetId (unit struck, or passed wide of if !hit), need/roll/hit; casualties list what was removed or damaged. */
export interface StageProps {
  game: GameState; loc: string; detail: RoundDetail | undefined; rolling: boolean; fast: boolean;
}
/** A viewer registers itself here (e.g. `stageRegistry.Component = Battle3D`); BattleModal mounts it above the dice. */
export const stageRegistry: { Component: ComponentType<StageProps> | null } = { Component: null };
