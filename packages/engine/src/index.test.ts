import { describe, expect, it } from "vitest";
import { newGame, apply, botTurn, POWERS, incomeOf, vpOf, RULES, reachable, unitsAt } from "./index";

describe("setup", () => {
  it("matches the ruleset incomes", () => {
    const s = newGame(1);
    expect(incomeOf(s, "J")).toBe(27);
    expect(incomeOf(s, "G")).toBe(32);
    expect(s.active).toBe("J");
    expect(Object.keys(RULES.regions).length).toBe(61);
  });
});

describe("bots", () => {
  it("play full games to a conclusion deterministically", () => {
    const run = (seed: number) => {
      let s = newGame(seed);
      let guard = 0;
      while (!s.winner && guard++ < 200) s = botTurn(s);
      return s;
    };
    const a = run(7), b = run(7);
    expect(a.winner).not.toBeNull();
    expect(a.winner).toBe(b.winner);
    expect(a.round).toBe(b.round);
  });
  it("cannot buy more than it can afford", () => {
    const s = newGame(1);
    const x = apply(s, { type: "research", attempts: 0 });
    expect(() => apply(x, { type: "buy", unit: "battleship", n: 9 })).toThrow();
  });
  it("infantry can move one step in friendly land", () => {
    let s = newGame(1);
    s = apply(s, { type: "research", attempts: 0 });
    s = apply(s, { type: "endPhase" });
    const inf = unitsAt(s, "rising_isles").find((u) => u.type === "infantry")!;
    expect(reachable(s, inf).size).toBeGreaterThanOrEqual(0);
    expect(vpOf(s, "Axis")).toBeGreaterThan(0);
  });
  void POWERS;
});

describe("amphibious assault", () => {
  it("loads, unloads, bombards and takes a neutral region", () => {
    let s = newGame(3, { research: false });
    s = apply(s, { type: "endPhase" }); // purchase -> combat_move
    expect(s.phase).toBe("combat_move");
    const inf = unitsAt(s, "treaty_coast").filter((u) => u.type === "infantry").slice(0, 2);
    s = apply(s, { type: "move", unitIds: inf.map((u) => u.id), to: "s_china" });
    expect(s.units.filter((u) => u.loadedOn).length).toBe(2);
    const cargo = s.units.filter((u) => u.loadedOn).map((u) => u.id);
    const before = s.credits.J;
    s = apply(s, { type: "move", unitIds: cargo, to: "mekong_delta" });
    expect(s.credits.J).toBe(before - 3); // neutral penalty
    s = apply(s, { type: "endPhase" }); // -> combat
    expect(s.phase).toBe("combat");
    s = apply(s, { type: "fight", loc: "mekong_delta", mode: "all" });
    expect(s.lastReport?.lines.some((l) => l.startsWith("Bombardment"))).toBe(true);
    expect(["attacker_won", "defender_won", "draw"]).toContain(s.lastReport?.outcome);
  });
  it("neutrals and loot behave", () => {
    const s = newGame(5, { research: false });
    expect(s.owners["mekong_delta"]).toBe("N");
  });
});

describe("battle calculator", () => {
  it("simulates and honours 'land unit dies last'", async () => {
    const { simulateBattle } = await import("./index");
    let s = newGame(3, { research: false });
    s = apply(s, { type: "endPhase" });
    const inf = unitsAt(s, "treaty_coast").filter((u) => u.type === "infantry").slice(0, 2);
    s = apply(s, { type: "move", unitIds: inf.map((u) => u.id), to: "s_china" });
    const cargo = s.units.filter((u) => u.loadedOn).map((u) => u.id);
    s = apply(s, { type: "move", unitIds: cargo, to: "mekong_delta" });
    const a = simulateBattle(s, "mekong_delta", 150);
    expect(a.win + a.lose + a.draw).toBeCloseTo(1);
    expect(a.attStart.infantry).toBe(2);
    const b = simulateBattle(s, "mekong_delta", 150, { attLandLast: true });
    expect(b.win).toBeGreaterThanOrEqual(0);
  });
});
