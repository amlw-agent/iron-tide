// Map selection after a cancelled attack plan, a tap on the picked units' own territory, and a turn change.
// The helpers in selection.ts are what the web game (App.tsx onPick, the plan and boarding Cancel buttons, the turn
// effect) calls; the second block drives the iOS bridge (the code the app runs in JavaScriptCore) through the same flow.
import { beforeEach, describe, expect, it } from "vitest";
import { apply, newGame, POWERS, type GameState, type Unit } from "@game/engine";
import { dispatch } from "../../ios/bridge/bridge";
import { cancelSelection, tapRefusal, tapsOrigin, turnKey } from "./selection";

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
    v = send({ kind: "planCancel" });
    expect(v.game.panel.plan).toBeFalsy();
    expect(v.game.map.selected).toBe("manchu_steppe");
    expect(v.game.panel.location.id).toBe("manchu_steppe");
    expect(v.game.panel.location.picked).toBe(9);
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
