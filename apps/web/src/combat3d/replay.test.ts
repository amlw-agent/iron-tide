import { describe, expect, it } from "vitest";
import { apply, botAction, newGame, type GameState, type PowerId } from "@game/engine";
import { freshBattleScene, markPlayed, replayFromReport } from "./replay";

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

describe("freshBattleScene (shared by web and iOS)", () => {
  const humans = { J: "human", B: "human", G: "human", A: "human", R: "human" } as Record<PowerId, "human" | "bot">;
  it("shows each fought round once, and never replays the previous power's battle", () => {
    let g: GameState = newGame(12345, { research: true, power_abilities: true, loot: true, neutral_penalty: true, panama_canal: true, suez_canal: true });
    const played = new Map<string, number>();
    let shown = 0, staleOffered = 0;
    for (let i = 0; i < 4000 && !g.winner && shown < 6; i++) {
      try { g = apply(g, botAction(g)); } catch { try { g = apply(g, { type: "endPhase" }); } catch { break; } }
      const r = g.lastReport;
      const scene = freshBattleScene(g, humans, played, true);
      if (scene) { shown++; expect(r!.attacker).toBe(g.active); }
      if (r?.history?.length && r.attacker !== g.active && scene) staleOffered++;
      // asking again for the same state must not queue a second copy
      expect(freshBattleScene(g, humans, played, true)).toBeNull();
    }
    expect(shown).toBeGreaterThan(2);
    expect(staleOffered).toBe(0);
  });
  it("does not replay a battle from an earlier round when the same power comes round again without fighting", () => {
    let g: GameState = newGame(12345, { research: true, power_abilities: true, loot: true, neutral_penalty: true, panama_canal: true, suez_canal: true });
    let checked = 0;
    for (let i = 0; i < 6000 && !g.winner && checked < 3; i++) {
      try { g = apply(g, botAction(g)); } catch { try { g = apply(g, { type: "endPhase" }); } catch { break; } }
      const r = g.lastReport;
      if (!r?.history?.length || r.attacker !== g.active) continue;
      checked++;
      expect(r.round).toBe(g.round);
      // a full rotation later nobody has fought: the same report is still attached, the same power is active, the round moved on
      const later: GameState = { ...g, round: g.round + 1 };
      expect(freshBattleScene(later, humans, new Map(), true)).toBeNull();
      // and a session seeded earlier (the report belonged to another power then) must not replay it either
      const played = new Map<string, number>(); markPlayed({ ...g, active: g.active === "G" ? "R" : "G" }, played);
      expect(freshBattleScene(later, humans, played, true)).toBeNull();
    }
    expect(checked).toBeGreaterThan(0);
  });
  it("stays quiet when watching is off or nobody human is involved", () => {
    let g: GameState = newGame(12345, {});
    const bots = { J: "bot", B: "bot", G: "bot", A: "bot", R: "bot" } as Record<PowerId, "human" | "bot">;
    for (let i = 0; i < 600 && !g.winner; i++) {
      try { g = apply(g, botAction(g)); } catch { g = apply(g, { type: "endPhase" }); }
      expect(freshBattleScene(g, bots, new Map(), true)).toBeNull();
      expect(freshBattleScene(g, humans, new Map(), false)).toBeNull();
    }
  }, 30_000); // 600 bot moves: about 5 s on a CI runner, over vitest's 5 s default
});
