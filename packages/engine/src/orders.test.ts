import { describe, expect, it } from "vitest";
import { apply, cancelOrder, newGame, plannedOrders, reachable, isSea, RULES, type Action, type GameState } from "./index";

const put = (s: GameState, type: any, owner: any, loc: string, moves: number) => {
  const id = `t${s.nextId++}`;
  s.units.push({ id, type, owner, loc, dmg: 0, moves, from: loc });
  return id;
};
const base = (phase: any) => { const s = newGame(1, { research: false }); s.units = []; s.active = "A"; s.phase = phase; return s; };

/** Replays acts the way the web store and iOS bridge do, keeping the undo stack. */
function play(s0: GameState, acts: Action[]) {
  let game = s0; const history: GameState[] = [];
  for (const a of acts) { history.push(game); game = apply(game, a); }
  return { game, history, acts };
}

describe("cancelling one planned order", () => {
  it("removes an independent order and keeps the others", () => {
    const s = base("noncombat");
    const a = put(s, "infantry", "A", "atl_seaboard", 1), b = put(s, "infantry", "A", "atl_seaboard", 1);
    const dests = [...reachable(s, s.units[0]!).keys()].filter((k) => !isSea(k));
    expect(dests.length).toBeGreaterThan(0);
    const to = dests[0]!;
    const { game, history, acts } = play(s, [{ type: "move", unitIds: [a], to }, { type: "move", unitIds: [b], to }]);
    expect(plannedOrders(history, acts, "noncombat").map((o) => o.index)).toEqual([0, 1]);
    const r = cancelOrder(game, history, acts, 0);
    expect(r.dropped).toEqual([]);
    expect(r.acts).toEqual([acts[1]]);
    expect(r.game.units.find((u) => u.id === a)!.loc).toBe("atl_seaboard");
    expect(r.game.units.find((u) => u.id === b)!.loc).toBe(to);
    expect(r.history.length).toBe(r.acts.length);
  });

  it("cancels cargo loaded onto a transport together with the transport's move", () => {
    const s = base("noncombat");
    const t = put(s, "transport", "A", "nw_atl", 2);
    const inf = put(s, "infantry", "A", "atl_seaboard", 1);
    // a sea zone the transport can reach where the infantry can also board it
    const x = [...reachable(s, s.units.find((u) => u.id === t)!).keys()].find((k) => {
      if (!isSea(k)) return false;
      try { apply(apply(s, { type: "move", unitIds: [t], to: k }), { type: "move", unitIds: [inf], to: k }); return true; } catch { return false; }
    })!;
    expect(x).toBeTruthy();
    const { game, history, acts } = play(s, [{ type: "move", unitIds: [t], to: x }, { type: "move", unitIds: [inf], to: x }]);
    expect(game.units.find((u) => u.id === inf)!.loadedOn).toBe(t);
    const r = cancelOrder(game, history, acts, 0);
    expect(r.game.units.find((u) => u.id === t)!.loc).toBe("nw_atl");
    expect(r.dropped).toEqual([acts[1]]); // cargo order cancelled with the transport move
    expect(r.acts).toEqual([]);
    expect(r.history.length).toBe(r.acts.length);
  });

  it("refuses orders from another phase or that cannot be taken back", () => {
    const s = base("noncombat");
    const a = put(s, "infantry", "A", "atl_seaboard", 1);
    const to = [...reachable(s, s.units[0]!).keys()].find((k) => !isSea(k))!;
    const { game, history, acts } = play(s, [{ type: "move", unitIds: [a], to }]);
    expect(() => cancelOrder({ ...game, phase: "deploy" }, history, acts, 0)).toThrow();
    expect(() => cancelOrder(game, history, acts, 5)).toThrow();
    expect(() => cancelOrder(game, history, [], 0)).toThrow();
  });
});
