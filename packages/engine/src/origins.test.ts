import { describe, expect, it } from "vitest";
import { apply, newGame, type GameState } from "./index";
import { diaryView } from "./diary";

const put = (s: GameState, type: any, owner: any, loc: string, moves: number) => {
  s.units.push({ id: `t${s.nextId++}`, type, owner, loc, dmg: 0, moves, from: loc });
  return `t${s.nextId - 1}`;
};

describe("attack origins in the war diary", () => {
  it("lists where each attacking unit came from when the fight starts", () => {
    const s: GameState = newGame(1, { research: false }); s.units = [];
    s.active = "G"; s.phase = "combat_move";
    const a = put(s, "submarine", "G", "azores", 2), b = put(s, "submarine", "G", "sargasso", 2);
    put(s, "destroyer", "A", "trop_e", 0);
    let g = apply(s, { type: "move", unitIds: [a], to: "trop_e" });
    g = apply(g, { type: "move", unitIds: [b], to: "trop_e" });
    g.phase = "combat";
    g = apply(g, { type: "fight", loc: "trop_e", mode: "round" } as any);
    const line = diaryView(g, "A", { round: g.round }).turns.flatMap((t) => t.items).find((e) => e.text.includes("attacked by"));
    expect(line?.text).toBe("Cape Verde attacked by 2 submarines from Azores and Sargasso Sea.");
  });
});
