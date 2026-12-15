import { describe, expect, it } from "vitest";
import { apply, botAction, newGame, type GameState } from "@game/engine";
import { replayFromReport } from "../combat3d/replay";
import { ISO, aliveAt, buildScene2D, posAt, project, tallies, unproject, W, H } from "./scene2d";

function battles(max: number) {
  let g: GameState = newGame(12345, { research: true, power_abilities: true, loot: true, neutral_penalty: true, panama_canal: true, suez_canal: true });
  const out = [];
  for (let i = 0; i < 4000 && !g.winner && out.length < max; i++) {
    const before = g.lastReport;
    try { g = apply(g, botAction(g)); } catch { try { g = apply(g, { type: "endPhase" }); } catch { break; } }
    const r = g.lastReport;
    if (r && r !== before && r.history?.length && r.outcome !== "retreated") { const rp = replayFromReport(r, 0); if (rp) out.push(rp); }
  }
  return out;
}

describe("buildScene2D", () => {
  const reps = battles(20);
  it("is deterministic and plain JSON, so web and iOS draw the same battle", () => {
    expect(reps.length).toBeGreaterThan(3);
    for (const rp of reps) {
      const a = JSON.stringify(buildScene2D(rp)), b = JSON.stringify(buildScene2D(rp));
      expect(a).toBe(b);
      expect(a.length).toBeLessThan(900_000);
    }
  });
  it("keeps every unit on the board and pairs every shot with real units", () => {
    for (const rp of reps) {
      const s = buildScene2D(rp), ids = new Set(s.actors.map((a) => a.id));
      expect(s.actors.length).toBe(rp.units.length);
      for (const a of s.actors) for (const k of a.path) { expect(k.x).toBeGreaterThan(0); expect(k.x).toBeLessThan(W); expect(k.y).toBeGreaterThan(0); expect(k.y).toBeLessThan(H); }
      for (const sh of s.shots) { expect(ids.has(sh.shooter)).toBe(true); expect(ids.has(sh.target)).toBe(true); expect(sh.t1).toBeGreaterThan(sh.t0); expect(sh.t1).toBeLessThanOrEqual(s.dur); }
      expect(s.rolls.length).toBe(s.shots.length);
    }
  });
  it("only the engine's casualties fall, and a unit fires before it falls", () => {
    for (const rp of reps) {
      const s = buildScene2D(rp);
      const destroyed = new Set<string>(); for (const rd of rp.rounds) for (const b of rd.beats) if (b.destroyed) destroyed.add(b.targetId);
      for (const a of s.actors) {
        expect(a.dieAt !== undefined).toBe(destroyed.has(a.id));
        if (a.dieAt !== undefined) for (const sh of s.shots) if (sh.shooter === a.id) expect(sh.t0).toBeLessThanOrEqual(a.dieAt);
      }
      // the tally at the end equals what the engine left standing
      const end = tallies(s, s.dur);
      expect(end.atk + end.def).toBe(s.actors.filter((a) => a.counts && aliveAt(a, s.dur)).length);
      for (const a of s.actors) { const p = posAt(a, s.dur / 2); expect(Number.isFinite(p.x)).toBe(true); }
    }
  });
  it("land units stand on land, ships in water, and the shore is where the backdrop puts it", () => {
    for (const rp of reps) {
      const s = buildScene2D(rp);
      const plane = (a: (typeof s.actors)[number]) => unproject(a.path[0]!.x, a.path[0]!.y);
      if (s.sea) { expect(s.bg).toBe("sea"); continue; }
      for (const a of s.actors) {
        const [x] = plane(a);
        if (a.sea) expect(x).toBeLessThan(ISO.coastX); // ships lie in the sea strip off the coast
        else if (!a.air) expect(x).toBeGreaterThan(ISO.coastX + 20); // troops and guns never start in the surf
      }
      if (s.actors.some((a) => a.sea) || rp.amphib) expect(s.bg.endsWith("_coast")).toBe(true); else expect(s.bg.endsWith("_coast")).toBe(false);
    }
  });
  it("attackers stand on the west of the picture, and the layout is the same whichever way the map says they came from", () => {
    const rp = reps[0]!;
    const a = buildScene2D({ ...rp, atkEast: false }), b = buildScene2D({ ...rp, atkEast: true });
    expect(JSON.stringify(a.actors)).toBe(JSON.stringify(b.actors));
    const atk = a.actors.filter((x) => x.side === "atk" && !x.sea), def = a.actors.filter((x) => x.side === "def");
    if (atk.length && def.length) { const m = (xs: number[]) => xs.reduce((t, x) => t + x, 0) / xs.length; expect(m(atk.map((x) => unproject(x.path[0]!.x, x.path[0]!.y)[0]))).toBeLessThan(m(def.map((x) => unproject(x.path[0]!.x, x.path[0]!.y)[0]))); }
  });
  it("projection round-trips", () => { for (const [x, y] of [[200, 100], [800, 450], [1400, 800]]) { const [px, py] = project(x!, y!); const [qx, qy] = unproject(px, py); expect(Math.abs(qx - x!)).toBeLessThan(3); expect(Math.abs(qy - y!)).toBeLessThan(3); } });
});
