import { describe, expect, it } from "vitest";
import { apply, botAction, newGame, type GameState } from "@game/engine";
import { replayFromReport } from "./replay";

describe("replayFromReport", () => {
  it("depicts every roll of every real battle the AI fights", () => {
    let g: GameState = newGame(12345, { research: true, power_abilities: true, loot: true, neutral_penalty: true, panama_canal: true, suez_canal: true });
    let seen = 0, beats = 0;
    for (let i = 0; i < 4000 && !g.winner && seen < 25; i++) {
      const before = g.lastReport;
      try { g = apply(g, botAction(g)); } catch { try { g = apply(g, { type: "endPhase" }); } catch { break; } }
      const r = g.lastReport;
      if (r && r !== before && r.history?.length && r.outcome !== "retreated") {
        const rep = replayFromReport(r, 0);
        expect(rep).not.toBeNull();
        const ids = new Set(rep!.units.map((u) => u.id));
        for (const rd of rep!.rounds) for (const b of rd.beats) { beats++; expect(ids.has(b.shooterId)).toBe(true); expect(ids.has(b.targetId)).toBe(true); if (b.destroyed) expect(b.hit).toBe(true); }
        seen++;
      }
    }
    expect(seen).toBeGreaterThan(3); expect(beats).toBeGreaterThan(20);
  });
});
