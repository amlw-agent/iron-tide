import { describe, expect, it } from "vitest";
import { apply, groupTargets, isAttackMove, moversFor, newGame, type Action, type GameState } from "@game/engine";
import { allPlaces, destinationLabel, destinations, movableStops, orderAnnouncement, stepStop, territoryLabel, unitSummary, attackOdds, canPick } from "./routeData";
import { wrapTarget } from "./a11y/modal";

const attackPhase = () => { let g = newGame(1); while (g.phase !== "combat_move") g = apply(g, { type: "endPhase" }); return g; };
const mineAt = (g: GameState, loc: string) => g.units.filter((u) => u.loc === loc && canPick(g, u));

describe("keyboard move route: territories", () => {
  const g = attackPhase();
  it("names a territory with its owner and units", () => {
    expect(territoryLabel(g, "treaty_coast")).toBe("Coastal China, Japan, 3 infantry, 2 artillery");
    expect(unitSummary([{ type: "tank" }, { type: "infantry" }, { type: "tank" }])).toBe("1 infantry, 2 tanks");
    const empty = allPlaces().find((id) => !g.units.some((u) => u.loc === id))!;
    expect(territoryLabel(g, empty)).toMatch(/, no units$/);
  });
  it("lists every place with units to move, alphabetically, and steps through them both ways", () => {
    const stops = movableStops(g);
    expect(stops.length).toBeGreaterThan(3);
    for (const s of stops) expect(mineAt(g, s).length, s).toBeGreaterThan(0);
    expect(stepStop(stops, null)).toBe(stops[0]);
    expect(stepStop(stops, null, true)).toBe(stops[stops.length - 1]);
    expect(stepStop(stops, stops[stops.length - 1]!)).toBe(stops[0]); // wraps
    expect(stepStop(stops, stops[0]!, true)).toBe(stops[stops.length - 1]);
    expect(stepStop([], "x")).toBeNull();
  });
  it("offers every territory and sea zone in the full chooser", () => {
    const all = allPlaces();
    expect(new Set(all).size).toBe(all.length);
    expect(all).toContain("treaty_coast");
    expect(all.length).toBeGreaterThan(140);
  });
});

describe("keyboard move route: destinations", () => {
  const g = attackPhase();
  const picked = mineAt(g, "treaty_coast");
  const list = destinations(g, picked);
  it("are exactly the engine's targets (what the map highlights), attacks first", () => {
    expect(new Set(list.map((d) => d.id))).toEqual(groupTargets(g, picked));
    const firstMove = list.findIndex((d) => !d.attack);
    expect(list.slice(firstMove).every((d) => !d.attack)).toBe(true);
    for (const d of list) expect(d.attack, d.id).toBe(isAttackMove(g, moversFor(g, picked, d.id), d.id));
  });
  it("say what an attack meets, its odds and its cost", () => {
    const a = list.find((d) => d.attack)!;
    expect(a.defenders).toMatch(/Neutral: \d+ infantry/);
    const odds = attackOdds(g, picked, a.id, 40);
    expect(odds).not.toBeNull();
    expect(destinationLabel(a, odds)).toMatch(new RegExp(`^Attack ${a.name}, Neutral: \\d+ infantry, about \\d+% to win, 1 movement$`));
    const m = list.find((d) => !d.attack)!;
    expect(destinationLabel(m)).toBe(`Move to ${m.name}, ${m.cost} movement`);
  });
  it("announce the order a choice gives, exactly as a map click would issue it", () => {
    const a = list.find((d) => d.attack)!, m = list.find((d) => !d.attack)!;
    const run = (to: string, us = picked) => {
      const act: Action = { type: "move", unitIds: moversFor(g, us, to).map((u) => u.id), to };
      return orderAnnouncement([g], [act], apply(g, act));
    };
    expect(run(a.id)).toBe(`Attack on ${a.name} queued with 3 infantry, 2 artillery`);
    expect(run(m.id, picked.filter((u) => u.type === "infantry").slice(0, 1))).toBe(`Moved 1 infantry to ${m.name}`);
    expect(orderAnnouncement([g], [{ type: "endPhase" }], g)).toBeNull();
  });
});

describe("dialog focus trap", () => {
  const s = ["a", "b", "c"];
  it("wraps Tab from the last control to the first and Shift-Tab from the first to the last", () => {
    expect(wrapTarget(s, "c", false)).toBe("a");
    expect(wrapTarget(s, "a", true)).toBe("c");
  });
  it("leaves moves inside the dialog to the browser", () => {
    expect(wrapTarget(s, "a", false)).toBeNull();
    expect(wrapTarget(s, "b", true)).toBeNull();
  });
  it("brings focus from the dialog itself (or from outside) to its first or last control", () => {
    expect(wrapTarget(s, null, false)).toBe("a");
    expect(wrapTarget(s, null, true)).toBe("c");
    expect(wrapTarget(s, "outside", false)).toBe("a");
    expect(wrapTarget([], "a", false)).toBeNull();
  });
});
