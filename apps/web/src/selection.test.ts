// Map selection after a cancelled attack plan, a tap on the picked units' own territory, and a turn change.
// The helpers in selection.ts are what the web game (App.tsx onPick, the plan and boarding Cancel buttons, the turn
// effect) calls; the second block drives the iOS bridge (the code the app runs in JavaScriptCore) through the same flow.
import { beforeEach, describe, expect, it } from "vitest";
import { apply, moveHint, newGame, POWERS, type GameState, type Unit } from "@game/engine";
import { dispatch } from "../../../packages/bridge/src/bridge";
import { cancelSelection, coachState, tapRefusal, tapsOrigin, turnKey } from "./selection";

/** Japan in its first attack move (seed 1942): Manchuria holds 6 infantry, 2 artillery and a tank. */
function japanAttackMove(): GameState {
  let g = newGame(1942, {});
  g = apply(g, { type: "research", attempts: 0 });
  g = apply(g, { type: "endPhase" });
  expect(g.phase).toBe("combat_move");
  return g;
}
const stack = (g: GameState, loc: string): Unit[] => g.units.filter((u) => u.loc === loc && u.owner === g.active);

describe("selection helpers (web App.tsx and the iOS bridge)", () => {
  it("never refuses a tap on the picked units' own territory (it reselects it)", () => {
    const g = japanAttackMove(), picked = stack(g, "manchu_steppe");
    expect(picked.map((u) => u.type).sort()).toEqual(["artillery", "artillery", ...Array(6).fill("infantry"), "tank"].sort());
    expect(tapsOrigin(picked, "manchu_steppe")).toBe(true);
    expect(tapRefusal(g, picked, "manchu_steppe")).toBeNull();
  });
  it("still explains a refused tap elsewhere, and says nothing when no units are picked", () => {
    const g = japanAttackMove(), picked = stack(g, "manchu_steppe");
    expect(tapRefusal(g, picked, "volga")).toMatch(/No border between Manchuria and Volga/);
    expect(tapRefusal(g, [], "volga")).toBeNull();
  });
  it("Cancel on an attack plan goes back to the picked units' territory", () => {
    const g = japanAttackMove(), picked = stack(g, "manchu_steppe");
    expect(cancelSelection(picked, "kamchatka")).toBe("manchu_steppe");
    expect(cancelSelection([], "kamchatka")).toBe("kamchatka");
  });
  it("the turn key changes when the turn passes to the next power, not between phases", () => {
    const g = japanAttackMove();
    expect(turnKey(g)).toBe(turnKey({ ...g, phase: "noncombat" }));
    expect(turnKey(g)).not.toBe(turnKey({ ...g, active: "B" }));
    expect(turnKey(g)).not.toBe(turnKey({ ...g, round: g.round + 1 }));
  });
});

describe("move coach states (web MoveHint and the iOS bridge both use coachState + moveHint)", () => {
  const coach = (g: GameState, selected: string | null, picked: Unit[], planning = false) => {
    const { canMoveHere, source } = coachState(g, selected, picked);
    return moveHint({ phase: "combat_move", selected: !!selected, canMoveHere, picked: picked.length, planning, verb: "Click", source });
  };
  const NOTHING = /^Nothing of yours can move from here/;
  it("a source with units selected, nothing picked: step 2", () => {
    const h = coach(japanAttackMove(), "manchu_steppe", []);
    expect(h.step).toBe(2);
    expect(h.steps[0]).not.toMatch(NOTHING);
  });
  it("units picked: step 3, step 1 names the source", () => {
    const g = japanAttackMove(), h = coach(g, "manchu_steppe", stack(g, "manchu_steppe"));
    expect(h.step).toBe(3);
    expect(h.steps[0]).toBe("Selected 9 units in Manchuria");
  });
  it("an attack plan open (the target is the selected place): consistent, no 'nothing can move'", () => {
    const g = japanAttackMove(), h = coach(g, "kamchatka", stack(g, "manchu_steppe"), true);
    expect(h.step).toBe(3);
    expect(h.steps[0]).toBe("Selected 9 units in Manchuria");
    expect(h.steps[2]).toBe("Check the odds, then Confirm attack or Cancel");
  });
  it("an empty territory selected with nothing picked: 'nothing of yours can move from here'", () => {
    const h = coach(japanAttackMove(), "gobi_khanate", []);
    expect(h.step).toBe(1);
    expect(h.steps[0]).toMatch(NOTHING);
  });
  it("after Cancel: the selection is back on the stack, all 9 still picked, the coach agrees", () => {
    const g = japanAttackMove(), picked = stack(g, "manchu_steppe");
    const h = coach(g, cancelSelection(picked, "kamchatka"), picked);
    expect(h.step).toBe(3);
    expect(h.steps[0]).toBe("Selected 9 units in Manchuria");
    expect(h.steps[2]).toBe("Click a highlighted destination on the map");
  });
});

describe("selection through the iOS bridge", () => {
  const send = (e: object) => JSON.parse(dispatch(JSON.stringify(e)));
  const japanHuman = Object.fromEntries(POWERS.map((p) => [p, p === "J" ? "human" : "bot"]));
  const pickAll = (loc: string) => {
    let v = send({ kind: "tap", loc });
    for (const r of v.game.panel.location.rows.filter((r: any) => r.movable)) v = send({ kind: "bump", key: r.key, delta: r.max });
    return v;
  };
  beforeEach(() => {
    send({ kind: "quit" });
    send({ kind: "newGame", seed: 1942, controllers: japanHuman });
    send({ kind: "research", attempts: 0 });
    expect(send({ kind: "advanceConfirm" }).game.header.phase).toBe("combat_move");
  });

  it("Cancel on an attack plan shows the picked stack again; tapping it clears the pick without a self-move error", () => {
    expect(pickAll("manchu_steppe").game.panel.location.picked).toBe(9);
    let v = send({ kind: "tap", loc: "kamchatka" });
    expect(v.game.panel.plan).toBeTruthy();
    expect(v.game.panel.moveHint.steps[0]).toBe("Selected 9 units in Manchuria"); // never "nothing can move" in the preview
    expect(v.game.panel.moveHint.step).toBe(3);
    v = send({ kind: "planCancel" });
    expect(v.game.panel.plan).toBeFalsy();
    expect(v.game.map.selected).toBe("manchu_steppe");
    expect(v.game.panel.location.id).toBe("manchu_steppe");
    expect(v.game.panel.location.picked).toBe(9);
    expect(v.game.panel.moveHint.steps[0]).toBe("Selected 9 units in Manchuria");
    v = send({ kind: "tap", loc: "manchu_steppe" });
    expect(v.toast).toBeNull();
    expect(v.game.map.selected).toBe("manchu_steppe");
    expect(v.game.panel.location.picked).toBe(0);
    expect(v.game.map.targets).toEqual([]);
  });

  it("tapping the origin with units picked (no plan) reselects it, never 'No border between X and X'", () => {
    pickAll("manchu_steppe");
    const v = send({ kind: "tap", loc: "manchu_steppe" });
    expect(v.toast).toBeNull();
    expect(v.game.panel.location.picked).toBe(0);
  });

  it("a turn change clears the selected territory and the picks", () => {
    let v = send({ kind: "tap", loc: "rising_isles" });
    expect(v.game.panel.location.name).toBe("Japan");
    for (let i = 0; i < 8 && v.game.header.active === "J"; i++) {
      if (v.game.battle) { v = send({ kind: "fight", loc: v.game.battle.loc, mode: "all" }); continue; }
      v = send({ kind: "endPhase" });
      if (v.game.panel.advanceAsk) v = send({ kind: "advanceConfirm" });
      if (v.game.header.active === "J") v = send({ kind: "tap", loc: "rising_isles" }); // still Japan's turn: keep it open
    }
    expect(v.game.header.active).toBe("B");
    expect(v.game.map.selected).toBeNull();
    expect(v.game.panel.location).toBeUndefined();
  });
});
