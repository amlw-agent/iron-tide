import { describe, expect, it } from "vitest";
import { apply, botAction, newGame, warTotals, POWERS, type GameState } from "@game/engine";
import { readFileSync } from "node:fs";
import { buildWarReportHtml, addWar, emptyProfile, makeFinishedWar, pickViewer, summarize, KEEP_REPORTS } from "./index";

const world = JSON.parse(readFileSync(new URL("../../../apps/web/src/data/world.json", import.meta.url), "utf8"));

function finishedWar(seed: number, maxSteps = 60000): GameState {
  let g = newGame(seed, {});
  for (let i = 0; i < maxSteps && !g.winner; i++) {
    try { g = apply(g, botAction(g)); } catch { g = apply(g, { type: "endPhase" }); }
  }
  return g;
}

describe("war ledger and report", () => {
  const g = finishedWar(7);
  it("finishes and keeps a coherent ledger", () => {
    expect(g.winner).toBeTruthy();
    const all = warTotals(g, POWERS);
    expect(all.spent.total).toBeGreaterThan(0);
    // every unit one side lost was destroyed by someone: the loss and kill columns balance across the ledger
    const killed = Object.values(g.war ?? {}).flatMap((t) => Object.values(t!.vs)).reduce((n, v) => n + v!.killed, 0);
    const lostToPowers = Object.values(g.war ?? {}).flatMap((t) => Object.values(t!.vs)).reduce((n, v) => n + v!.lostUnits, 0);
    expect(killed).toBeLessThanOrEqual(lostToPowers);
    expect(all.battles).toBeGreaterThan(0);
  });
  it("builds a self-contained document", () => {
    const html = buildWarReportHtml(g, { viewer: "G", geometry: { w: world.w, h: world.h, land: world.land, regions: world.regions }, finishedAt: "2026-12-16T12:00:00Z" });
    expect(html).toContain("Final War Report");
    expect(html).toContain("The cost of the war");
    expect(html).not.toMatch(/<script|https?:\/\//);
    console.log("report bytes", html.length);
  });
  it("adds battle recaps and a combined cover for a player who commanded several powers", () => {
    const geometry = { w: world.w, h: world.h, land: world.land, regions: world.regions };
    const solo = buildWarReportHtml(g, { viewer: "G", geometry, finishedAt: "2026-12-16T12:00:00Z" });
    const both = buildWarReportHtml(g, { viewer: "G", powers: ["G", "J"], geometry, finishedAt: "2026-12-16T12:00:00Z" });
    expect(solo).toContain("Battle recaps"); expect(solo).toContain("Biggest battle"); expect(solo).toContain("Most lopsided battle");
    expect(solo).not.toContain("Combined command");
    expect(both).toContain("Combined command"); expect((both.match(/class="emblem small"/g) ?? []).length).toBe(2);
  });
  it("keeps the newest reports and counts every war", () => {
    let p = emptyProfile();
    for (let i = 0; i < 8; i++) p = addWar(p, makeFinishedWar(g, i % 2 ? "G" : "A", `w${i}`, "2026-12-16T00:00:00Z", "<p/>"));
    expect(p.wars.filter((w) => w.html).length).toBe(KEEP_REPORTS);
    expect(addWar(p, p.wars[0]!)).toBe(p);
    const s = summarize(p);
    expect(s.total.played).toBe(8);
    expect(s.byTeam.Axis.played + s.byTeam.Allies.played).toBe(8);
    expect(pickViewer(["G", "A"])).toBeNull();
    expect(pickViewer(["R", "A"])).toBe("A");
  });
});
