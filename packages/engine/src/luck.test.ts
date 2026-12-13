import { describe, expect, it } from "vitest";
import { battleLuck, powerLuck, recordLuck } from "./luck";
import { newGame } from "./engine";
import type { RoundDetail } from "./types";

const die = (owner: any, need: number, hit: boolean, unitId = "u") => ({ unitId, type: "infantry" as const, owner, need, roll: hit ? 1 : 10, hit });
const round: RoundDetail = {
  n: 1, pre: [{ kind: "aa", label: "Anti-air fire", side: "defender", rolls: [die("G", 4, false)], casualties: [] }],
  attRolls: [die("A", 3, true), die("A", 3, false), die("A", 10, true)],
  defRolls: [die("G", 4, false), die("N", 2, true)],
  attCas: [], defCas: [], attLeft: [], defLeft: [],
};

describe("luck", () => {
  it("compares hits with the hits the target numbers predict, per side", () => {
    const l = battleLuck([round]);
    expect(l.att).toMatchObject({ dice: 3, hits: 2, expected: 1.6 });
    expect(l.att.luck).toBeCloseTo(0.4);
    expect(l.def).toMatchObject({ dice: 3, hits: 1 }); // AA shot counts for the defender
    expect(l.def.luck).toBeCloseTo(1 - 1.0);
  });
  it("accumulates per power and ignores neutral defenders", () => {
    const g = newGame(1);
    recordLuck(g, round);
    expect(powerLuck(g, "A")).toMatchObject({ dice: 3, hits: 2 });
    expect(powerLuck(g, "G")).toMatchObject({ dice: 2, hits: 0 });
    expect(g.luck?.["N" as never]).toBeUndefined();
  });
});
