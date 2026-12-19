// A finished war reaches the profile on both platforms: the iOS bridge hands over the record and report document once.
import { describe, expect, it } from "vitest";
import { apply, botAction, newGame, type GameState } from "@game/engine";
import { dispatch } from "../../../packages/bridge/src/bridge";

const send = (e: object) => JSON.parse(dispatch(JSON.stringify(e)));
function finishedGame(): GameState {
  let g = newGame(21, {});
  for (let i = 0; i < 60000 && !g.winner; i++) { try { g = apply(g, botAction(g)); } catch { g = apply(g, { type: "endPhase" }); } }
  return g;
}

describe("profile through the bridge", () => {
  const game = finishedGame();
  const load = (controllers: Record<string, string>, warId = "t1") => send({ kind: "load", data: JSON.stringify({ rev: 3, warId, game, controllers }) });
  const all = (human: string[]) => Object.fromEntries(["J", "B", "G", "A", "R"].map((p) => [p, human.includes(p) ? "human" : "bot"]));

  it("hands over the record and a report document once", () => {
    const v = load(all(["G"]));
    expect(v.finished.id).toBe("t1");
    expect(v.finished.power).toBe("G");
    expect(v.finished.team).toBe("Axis");
    expect(["win", "loss", "draw"]).toContain(v.finished.result);
    expect(v.finished.html).toContain("Final War Report");
    expect(send({ kind: "tap" }).finished).toBeUndefined();
  });
  it("records nothing when nobody (or both sides) played", () => {
    expect(load(all([]), "t2").finished).toBeUndefined();
    expect(load(all(["G", "A"]), "t3").finished).toBeUndefined();
  });
});
