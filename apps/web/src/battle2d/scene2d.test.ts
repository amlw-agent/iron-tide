import { describe, expect, it } from "vitest";
import { apply, botAction, newGame, type GameState } from "@game/engine";
import { replayFromReport, type Replay, type RUnit } from "../combat3d/replay";
import type { UnitType } from "@game/engine";
import { ISO, SAFE_BOTTOM, SAFE_TOP, aliveAt, buildScene2D, footprints, faceAt, posAt, project, tallies, unproject, W, H } from "./scene2d";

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
  it("keeps the fighting clear of the title and the dice trays", () => {
    for (const rp of reps) {
      const s = buildScene2D(rp);
      for (const a of s.actors) { const k = a.path[0]!; if (!a.air) { expect(k.y).toBeGreaterThanOrEqual(SAFE_TOP - 15); } expect(k.y).toBeLessThanOrEqual(SAFE_BOTTOM + 15); }
    }
  });
  it("aircraft never hover: every one circles its station and turns with its loop", () => {
    let air = 0;
    for (const rp of reps) {
      const s = buildScene2D(rp);
      for (const a of s.actors.filter((x) => x.air)) {
        air++;
        expect(a.fly).toBeDefined();
        const p0 = posAt(a, 0.5), p1 = posAt(a, 1.5);
        expect(Math.hypot(p1.x - p0.x, p1.y - p0.y)).toBeGreaterThan(5);
        const faces = new Set([0, 1, 2, 3, 4, 5, 6, 7].map((t) => faceAt(a, t * 0.9)));
        expect(faces.size).toBe(2);
      }
    }
    expect(air).toBeGreaterThan(0);
  });
  it("dice go weakest to strongest with both sides together, and each lands as its shot is fired", () => {
    for (const rp of reps) {
      const s = buildScene2D(rp);
      expect(s.rolls.length).toBe(s.shots.length);
      for (let i = 1; i < s.rolls.length; i++) expect(s.rolls[i]!.t).toBeGreaterThanOrEqual(s.rolls[i - 1]!.t);
      const byRound = new Map<number, typeof s.rolls>();
      for (const r of s.rolls) byRound.set(r.round, [...(byRound.get(r.round) ?? []), r]);
      for (const rolls of byRound.values()) for (const side of ["atk", "def"] as const) {
        const mine = rolls.filter((r) => r.side === side);
        // within one phase the needs only rise; a new phase (flak, bombardment, main fight) may start lower again, so allow at most 3 restarts
        let restarts = 0; for (let i = 1; i < mine.length; i++) if (mine[i]!.need < mine[i - 1]!.need) restarts++;
        expect(restarts).toBeLessThanOrEqual(3);
      }
      expect(s.diceLead).toBeGreaterThan(0);
    }
  });
});

/** A sea battle with the given fleets, no dice: only the placement is under test. */
function fleet(atk: Partial<Record<UnitType, number>>, def: Partial<Record<UnitType, number>>): Replay {
  const units: RUnit[] = [];
  for (const [side, set, owner] of [["atk", atk, "A"], ["def", def, "G"]] as const) for (const [t, n] of Object.entries(set)) for (let i = 0; i < (n ?? 0); i++) units.push({ id: `${side}${t}${i}`, type: t as UnitType, owner: owner as RUnit["owner"], side, dmg: 0 });
  return { key: "t", loc: "azores", name: "Azores", sea: true, terrain: "sea", amphib: false, bearing: 270, atkEast: false, attackerOwner: "A", defenderOwner: "G", units, rounds: [], seed: 5 } as unknown as Replay;
}

describe("sea battle layout", () => {
  const fleets: [string, Partial<Record<UnitType, number>>, Partial<Record<UnitType, number>>][] = [
    ["John's Azores battle", { carrier: 1, battleship: 1, cruiser: 1 }, { submarine: 2 }],
    ["small", { destroyer: 2, transport: 1 }, { cruiser: 1, submarine: 1 }],
    ["big navies", { carrier: 4, battleship: 4, cruiser: 3, destroyer: 4, transport: 3, submarine: 2 }, { carrier: 3, battleship: 4, cruiser: 4, destroyer: 5, submarine: 6, transport: 2 }],
    ["carriers with planes", { carrier: 3, fighter: 6, bomber: 2, destroyer: 2 }, { carrier: 2, fighter: 4, battleship: 2, submarine: 4 }],
    ["huge", { carrier: 8, battleship: 8, cruiser: 8, destroyer: 8, transport: 8, submarine: 8 }, { carrier: 8, battleship: 8, cruiser: 8, destroyer: 8, transport: 8, submarine: 8 }],
  ];
  for (const [name, a, d] of fleets) {
    it(`never overlaps ships: ${name}`, () => {
      const rp = fleet(a, d), s = buildScene2D(rp);
      expect(s.actors.length).toBe(rp.units.length);
      const rects = s.actors.map((x) => { const p = x.path[0]!, [fx, fy] = unproject(p.x, p.y); return { id: x.id, row: [p.x, p.y] as [number, number], boxes: footprints(x.type, x.sc).map((f) => ({ x0: fx + f.dx - f.len / 2, x1: fx + f.dx + f.len / 2, y0: fy + f.dy - f.beam / 2, y1: fy + f.dy + f.beam / 2 })) }; });
      for (let i = 0; i < rects.length; i++) {
        const r = rects[i]!;
        expect(r.row[1]).toBeGreaterThanOrEqual(SAFE_TOP); expect(r.row[1]).toBeLessThanOrEqual(SAFE_BOTTOM);
        expect(r.row[0]).toBeGreaterThan(0); expect(r.row[0]).toBeLessThan(W);
        for (let j = i + 1; j < rects.length; j++) { const q = rects[j]!; for (const a of r.boxes) for (const b of q.boxes) expect(a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0, `${r.id} overlaps ${q.id}`).toBe(false); }
      }
      // the two fleets stay on their own sides of the middle
      for (const x of s.actors) expect(x.side === "atk" ? unproject(x.path[0]!.x, x.path[0]!.y)[0] < W / 2 : unproject(x.path[0]!.x, x.path[0]!.y)[0] > W / 2).toBe(true);
    });
  }
});
