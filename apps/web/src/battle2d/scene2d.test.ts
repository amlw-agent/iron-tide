import { describe, expect, it } from "vitest";
import { apply, botAction, newGame, type GameState } from "@game/engine";
import { replayFromReport } from "../combat3d/replay";
import { aliveAt, buildScene2D, posAt, tallies, W, H } from "./scene2d";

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
  it("attackers stand on the side the real map says", () => {
    const rp = reps[0]!;
    for (const east of [false, true]) {
      const s = buildScene2D({ ...rp, atkEast: east });
      const atk = s.actors.filter((a) => a.side === "atk" && !a.sea), def = s.actors.filter((a) => a.side === "def");
      if (!atk.length || !def.length) continue;
      const mean = (xs: number[]) => xs.reduce((t, x) => t + x, 0) / xs.length;
      expect(mean(atk.map((a) => a.path[0]!.x)) < mean(def.map((a) => a.path[0]!.x))).toBe(!east);
    }
  });
});
