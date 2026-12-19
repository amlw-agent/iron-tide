import { describe, expect, it } from "vitest";
import { moveHint } from "./info";

describe("moveHint (move-phase coach, web and iOS)", () => {
  const base = { phase: "combat_move" as const, selected: false, canMoveHere: false, picked: 0, planning: false, verb: "Click" as const };
  it("walks select, choose, destination", () => {
    expect(moveHint(base).step).toBe(1);
    expect(moveHint({ ...base, selected: true, canMoveHere: true }).step).toBe(2);
    const three = moveHint({ ...base, selected: true, canMoveHere: true, picked: 2 });
    expect(three.step).toBe(3);
    expect(three.steps[2]).toBe("Click a highlighted destination on the map");
    expect(three.legend.map((l) => l.kind)).toEqual(["sel", "src", "tgt"]);
  });
  it("says when nothing can move from the selected place, and words the plan and support phase", () => {
    expect(moveHint({ ...base, selected: true }).steps[0]).toMatch(/^Nothing of yours can move from here/);
    expect(moveHint({ ...base, picked: 1, planning: true, verb: "Tap" }).steps[2]).toBe("Check the odds, then Confirm attack or Cancel");
    expect(moveHint({ ...base, phase: "noncombat" }).note).toMatch(/never start a fight/);
    expect(moveHint(base).legend).toHaveLength(1);
  });
  it("with units picked, step 1 names their source, never 'nothing can move' (an attack preview selects the target)", () => {
    const plan = moveHint({ ...base, selected: true, canMoveHere: false, picked: 9, planning: true, source: "Manchuria" });
    expect(plan.steps[0]).toBe("Selected 9 units in Manchuria");
    expect(plan.step).toBe(3);
    expect(moveHint({ ...base, selected: true, picked: 1, source: "Korea" }).steps[0]).toBe("Selected 1 unit in Korea");
    expect(moveHint({ ...base, selected: true, picked: 2 }).steps[0]).toBe("Select a territory or sea zone with your units");
  });
});
