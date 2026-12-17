import { describe, expect, it } from "vitest";
import { simulateBattle, apply, newGame, reachable, whyCantMove, pendingBattles, coastRegions, unitsAt, RULES, isSea } from "./index";
import type { GameState, Unit, PowerId } from "./types";

const put = (s: GameState, type: Unit["type"], owner: PowerId, loc: string, extra: Partial<Unit> = {}): Unit => {
  const u: Unit = { id: `t${s.nextId++}`, type, owner, loc, dmg: 0, moves: 3, from: loc, ...extra };
  s.units.push(u);
  return u;
};
/** Japan sails into a sea zone held by a British destroyer, with infantry aboard and a coast to hit. */
function scene(withEscort = true) {
  const s = newGame(1, { research: false });
  s.units = []; s.active = "J"; s.phase = "combat_move";
  const zone = RULES.seaZones.find((z) => coastRegions(z).some((r) => RULES.regions[r]!.owner === "B" && !RULES.regions[r]!.closed))!;
  const shore = coastRegions(zone).find((r) => RULES.regions[r]!.owner === "B")!;
  const tr = put(s, "transport", "J", zone, { from: "elsewhere" });
  const inf = put(s, "infantry", "J", zone, { loadedOn: tr.id, moves: 1, from: "elsewhere" });
  if (withEscort) for (let i = 0; i < 4; i++) put(s, "battleship", "J", zone, { from: "elsewhere" });
  const dd = put(s, "destroyer", "B", zone);
  s.owners[shore] = "B";
  return { s, zone, shore, tr, inf, dd };
}

describe("amphibious assault through a contested sea", () => {
  it("lets cargo declare a landing beside enemy ships, without moving it ashore yet", () => {
    const { s, shore, inf } = scene();
    expect(reachable(s, inf).has(shore)).toBe(true);
    const n = apply(s, { type: "move", unitIds: [inf.id], to: shore } as any);
    const u = n.units.find((x) => x.id === inf.id)!;
    expect(u.landPlan).toBe(shore);
    expect(u.loadedOn).toBeTruthy();
    expect(u.loc).toBe(s.units.find((x) => x.id === inf.id)!.loc);
    expect(reachable(n, u).size).toBe(0);
    expect(pendingBattles(n)).toContain(u.loc);
  });
  it("lands the troops once the sea battle is won", () => {
    const { s, shore, inf, zone } = scene();
    let n = apply(s, { type: "move", unitIds: [inf.id], to: shore } as any);
    n = apply(n, { type: "endPhase" } as any);
    expect(n.phase).toBe("combat");
    let g = 0;
    while (pendingBattles(n).includes(zone) && g++ < 20) n = apply(n, { type: "fight", loc: zone, mode: "all" } as any);
    const u = n.units.find((x) => x.id === inf.id);
    expect(u).toBeDefined();
    if (u) {
      expect(u.loc).toBe(shore);
      expect(u.loadedOn).toBeUndefined();
      expect(u.unloaded).toBe(true);
    }
  });
  it("sinks the cargo with the transport when the sea battle is lost", () => {
    const { s, shore, inf, tr, zone } = scene(false);
    for (let i = 0; i < 6; i++) put(s, "battleship", "B", zone);
    let n = apply(s, { type: "move", unitIds: [inf.id], to: shore } as any);
    n = apply(n, { type: "endPhase" } as any);
    let g = 0;
    while (pendingBattles(n).length && g++ < 20) {
      try { n = apply(n, { type: "fight", loc: pendingBattles(n)[0], mode: "all" } as any); } catch { n = apply(n, { type: "retreat", loc: pendingBattles(n)[0] } as any); }
    }
    expect(n.units.find((x) => x.id === tr.id)).toBeUndefined();
    expect(n.units.find((x) => x.id === inf.id)).toBeUndefined();
  });
  it("explains the rule outside the attack-move phase", () => {
    const { s, shore, inf } = scene();
    s.phase = "noncombat";
    expect(whyCantMove(s, inf, shore)).toMatch(/attack-move phase/);
  });
  it("forecasts a declared landing with the troops counted as landed", () => {
    const { s, shore, inf } = scene();
    put(s, "infantry", "B", shore);
    const n = apply(s, { type: "move", unitIds: [inf.id], to: shore } as any);
    const r = simulateBattle(n, shore, 20);
    expect(r.attStart.infantry).toBe(1);
    expect(r.win + r.lose + r.draw).toBeGreaterThan(0.99);
  });
});
