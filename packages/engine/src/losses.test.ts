import { describe, expect, it } from "vitest";
import { battleLoss, battleProfit, boardRows, roundLoss, sideHits } from "./losses";
import type { RoundDetail } from "./types";

const snap = (id: string, type: any, owner: any = "A") => ({ id, type, owner, dmg: 0 });
const round: RoundDetail = {
  n: 1,
  pre: [{ kind: "aa", label: "Anti-air fire", side: "defender", rolls: [{ unitId: "g1", type: "aa_gun", owner: "G", need: 4, roll: 2, hit: true, targetId: "f1" }], casualties: [{ unitId: "f1", type: "fighter", owner: "A", fate: "destroyed" }] }],
  attRolls: [{ unitId: "i1", type: "infantry", owner: "A", need: 3, roll: 9, hit: false }],
  defRolls: [
    { unitId: "i2", type: "infantry", owner: "G", need: 4, roll: 1, hit: true, targetId: "t1" },
    { unitId: "i3", type: "infantry", owner: "G", need: 4, roll: 2, hit: true, targetId: "i1" },
    { unitId: "i4", type: "infantry", owner: "G", need: 4, roll: 3, hit: true }, // nothing left to strike
  ],
  attCas: [{ unitId: "t1", type: "tank", owner: "A", fate: "damaged" }, { unitId: "i1", type: "infantry", owner: "A", fate: "destroyed" }],
  defCas: [],
  attLeft: [snap("t1", "tank")], defLeft: [snap("i2", "infantry", "G")],
};

describe("battle losses", () => {
  it("totals cost, attack and defence of destroyed units, counting pre-round losses on the right side", () => {
    const l = roundLoss(round);
    expect(l.att.units).toBe(2);               // fighter shot down + infantry
    expect(l.att.cost).toBe(10 + 3);
    expect(l.att.atk).toBe(7 + 3);
    expect(l.att.def).toBe(8 + 4);
    expect(l.att.damaged).toBe(1);
    expect(l.def.units).toBe(0);
    expect(battleLoss([round, round]).att.cost).toBe(26);
  });
  it("pairs each die with the unit that rolled it and counts hits", () => {
    const rows = boardRows("att", [], [round], { att: [snap("i1", "infantry"), snap("t1", "tank"), snap("f1", "fighter")], def: [] });
    expect(rows.find((r) => r.id === "i1")).toMatchObject({ need: 3, fate: "destroyed" });
    expect(rows.find((r) => r.id === "t1")?.fate).toBe("damaged");
    expect(rows.find((r) => r.id === "f1")?.fate).toBe("destroyed");
    expect(sideHits([round], "def")).toEqual({ round: 3, total: 3, wasted: 1, wastedTotal: 1 });
  });
});

describe("battle profit", () => {
  it("is enemy value destroyed minus own value lost, mirrored on the other side", () => {
    const cas = (type: any, owner: any) => ({ unitId: type + owner, type, owner, fate: "destroyed" as const });
    const d: any = { n: 1, pre: [], attRolls: [], defRolls: [], attCas: [cas("tank", "G")], defCas: [cas("infantry", "R"), cas("tank", "R")], attLeft: [], defLeft: [] };
    const p = battleProfit([d]);
    expect(p.att).toBe(-p.def);
    expect(p.att).toBe(battleLoss([d]).def.cost - battleLoss([d]).att.cost);
  });
});
