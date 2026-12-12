import { apply, newGame, pendingBattles, type GameState } from "@game/engine";

/** A human-style turn 1: Japan sails its Pacific fleet into the US fleet and fights it. Every report must convert. */
export function navyBattle(seed: number, toZone = "c_pac", from = "nw_pac"): GameState {
  let g = newGame(seed, {});
  const guard = () => { for (let i = 0; i < 6 && g.phase !== "combat_move"; i++) g = apply(g, { type: "endPhase" }); };
  while (g.active !== "J") g = apply(g, { type: "endPhase" });
  guard();
  const ids = g.units.filter((u) => u.owner === "J" && u.loc === from && ["carrier", "cruiser", "destroyer", "fighter", "battleship", "submarine"].includes(u.type)).map((u) => u.id);
  g = apply(g, { type: "move", unitIds: ids, to: toZone });
  g = apply(g, { type: "endPhase" });
  if (!pendingBattles(g).includes(toZone)) throw new Error("no battle at " + toZone);
  g = apply(g, { type: "fight", loc: toZone, mode: "all" });
  return g;
}

/** Same fight, but one round at a time as the battle dialog does ("Roll one round"). Returns the report after each round. */
export function navyRounds(seed: number, toZone = "c_pac", from = "nw_pac") {
  let g = newGame(seed, {});
  for (let i = 0; i < 6 && g.phase !== "combat_move"; i++) g = apply(g, { type: "endPhase" });
  const ids = g.units.filter((u) => u.owner === "J" && u.loc === from && ["carrier", "cruiser", "destroyer", "fighter", "battleship", "submarine"].includes(u.type)).map((u) => u.id);
  g = apply(g, { type: "move", unitIds: ids, to: toZone }); g = apply(g, { type: "endPhase" });
  const out: GameState["lastReport"][] = [];
  for (let i = 0; i < 12 && pendingBattles(g).includes(toZone); i++) { g = apply(g, { type: "fight", loc: toZone, mode: "round" }); out.push(g.lastReport); }
  return out;
}
