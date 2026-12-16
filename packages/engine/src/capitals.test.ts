import { describe, expect, it } from "vitest";
import { newGame, RULES, incomeOf, holdsCapital, apply, CAPITALS, POWERS } from "./index";
import type { GameState } from "./types";

function hand(s: GameState, region: string, owner: "A" | "B" | "G" | "R" | "J") { s.owners[region] = owner; }

describe("capital cities", () => {
  it("everyone starts holding their capital with full income", () => {
    const s = newGame(1);
    for (const p of POWERS) expect(holdsCapital(s, p)).toBe(true);
  });
  it("halves income, rounded down, while the capital is held by someone else", () => {
    const s = newGame(1);
    const full = incomeOf(s, "R");
    hand(s, CAPITALS.R, "G");
    const rest = full - 5;
    expect(incomeOf(s, "R")).toBe(Math.floor(rest / 2));
    hand(s, CAPITALS.R, "R");
    expect(incomeOf(s, "R")).toBe(full);
  });
  it("liberating a fallen ally's land raises 2 of its infantry and brings it back into play", () => {
    let s = newGame(1);
    for (const id of Object.keys(s.owners)) if (RULES.regions[id]?.owner === "R") s.owners[id] = "G";
    s.units = s.units.filter((u) => u.owner !== "R" && !["volga", "muscovy"].includes(u.loc));
    expect(incomeOf(s, "R")).toBe(0);
    s.active = "B"; s.phase = "combat_move";
    s.units.push({ id: "tk", type: "tank", owner: "B", loc: "muscovy", dmg: 0, moves: 2, from: "muscovy", m0: 2 } as never);
    s = apply(s, { type: "move", unitIds: ["tk"], to: "volga" });
    expect(s.owners["volga"]).toBe("R");
    expect(s.units.filter((u) => u.owner === "R" && u.loc === "volga" && u.type === "infantry")).toHaveLength(2);
    expect(s.diary!.some((d) => /people rise/.test(d.text))).toBe(true);
  });
});
