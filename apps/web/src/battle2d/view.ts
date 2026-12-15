// Which battle scene to show: the top-down 2D board (default) or the original 3D cinematic (kept, switchable).
export type BattleView = "2d" | "3d";
export const battleViewKey = "ironTide.battleView";
export const getBattleView = (): BattleView => { try { return localStorage.getItem(battleViewKey) === "3d" ? "3d" : "2d"; } catch { return "2d"; } };
export const setBattleView = (v: BattleView) => { try { localStorage.setItem(battleViewKey, v); } catch { /* private mode */ } };

/** Optional: dice tumble on the board before they settle, weakest attacker and defender first, landing as each shot is fired. */
export const animatedDiceKey = "ironTide.animatedDice";
export const getAnimatedDice = (): boolean => { try { return localStorage.getItem(animatedDiceKey) === "1"; } catch { return false; } };
export const setAnimatedDice = (v: boolean) => { try { localStorage.setItem(animatedDiceKey, v ? "1" : "0"); } catch { /* private mode */ } };
