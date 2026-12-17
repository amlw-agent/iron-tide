import { describe, expect, it } from "vitest";
import { facilityMap, regionTeam, boardingChoices, moversFor, groupTargets } from "./query";
import { SEA_NAMES, idleAdvance, apply, autoLoadActions, autoLoadOptions, stackKey, cargoText, moveLegs, cancelOrder, cancelOrders, groupPlannedOrders, newGame, plannedOrders, plannedOrderOdds, reachable, isSea, RULES, type Action, type GameState } from "./index";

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

  it("cancels several orders at once and groups attacks on one zone", () => {
    const s = base("noncombat");
    const a = put(s, "infantry", "A", "atl_seaboard", 1), b = put(s, "infantry", "A", "atl_seaboard", 1), c = put(s, "infantry", "A", "atl_seaboard", 1);
    const dests = [...reachable(s, s.units[0]!).keys()].filter((k) => !isSea(k));
    const to = dests[0]!, other = dests[1] ?? to;
    const { game, history, acts } = play(s, [{ type: "move", unitIds: [a], to }, { type: "move", unitIds: [b], to: other }, { type: "move", unitIds: [c], to }]);
    const r = cancelOrders(game, history, acts, [0, 2]);
    expect(r.acts).toEqual([acts[1]]);
    expect(r.game.units.find((u) => u.id === a)!.loc).toBe("atl_seaboard");
    expect(r.game.units.find((u) => u.id === b)!.loc).toBe(other);
    expect(r.history.length).toBe(r.acts.length);
    expect(groupPlannedOrders(plannedOrders(history, acts, "noncombat")).every((g) => !g.attackOn)).toBe(true); // friendly moves are not assaults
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

describe("transport trips", () => {
  /** A sea zone with two coasts the active power holds, and a sea next to it. */
  function setup() {
    const s = base("noncombat");
    const coastsOf = (z: string) => Object.entries(RULES.regions).filter(([id, r]) => r.coast.includes(z) && s.owners[id] === "A").map(([id]) => id);
    const zone = Object.keys(SEA_NAMES).find((z) => coastsOf(z).length >= 2) ?? Object.keys(s.units).length.toString();
    const [x, y] = coastsOf(zone);
    const tr = put(s, "transport", "A", zone, 2);
    return { s, zone, x: x!, y: y!, tr };
  }

  it("a transport with no movement left loads from only one territory", () => {
    const { s, zone, x, y, tr } = setup();
    s.units.find((u) => u.id === tr)!.moves = 0;
    const a = put(s, "infantry", "A", x, 1), b = put(s, "infantry", "A", y, 1);
    const g = apply(s, { type: "move", unitIds: [a], to: zone, onto: tr });
    expect(reachable(g, g.units.find((u) => u.id === b)!).has(zone)).toBe(false);
    expect(() => apply(g, { type: "move", unitIds: [b], to: zone, onto: tr })).toThrow(/no movement left/);
  });

  it("groups load, sail and cancelling the load keeps the sail", () => {
    const { s, zone, x, tr } = setup();
    const a = put(s, "infantry", "A", x, 1);
    const sea2 = [...reachable(s, s.units.find((u) => u.id === tr)!).keys()].find((k) => isSea(k) && k !== zone)!;
    const r = play(s, [{ type: "move", unitIds: [tr], to: sea2 }, { type: "move", unitIds: [a], to: sea2, onto: tr }]);
    const orders = plannedOrders(r.history, r.acts, "noncombat", r.game);
    expect(orders.map((o) => o.chain?.role)).toEqual(["sail", "load"]);
    const c = cancelOrder(r.game, r.history, r.acts, 1);
    expect(c.acts.length).toBe(1);
    expect(c.returnTo).toBe(tr);
  });

  it("cancelling the load drops the later sail and unload", () => {
    const { s, zone, x, tr } = setup();
    const a = put(s, "infantry", "A", x, 1);
    const g1 = apply(s, { type: "move", unitIds: [a], to: zone, onto: tr });
    const sea2 = [...reachable(g1, g1.units.find((u) => u.id === tr)!).keys()].find((k) => isSea(k) && k !== zone)!;
    const r = play(s, [{ type: "move", unitIds: [a], to: zone, onto: tr }, { type: "move", unitIds: [tr], to: sea2 }]);
    const c = cancelOrder(r.game, r.history, r.acts, 0);
    expect(c.acts.length).toBe(0);
    expect(c.dropped.length).toBe(1);
    expect(c.returnTo).toBe(tr);
  });

  it("auto-load offers each territory alone", () => {
    const { s, zone, x, y, tr } = setup();
    put(s, "infantry", "A", x, 1); put(s, "tank", "A", x, 1); put(s, "infantry", "A", y, 1);
    const opts = autoLoadOptions(s, tr);
    const single = opts.filter((o) => o.parts.length === 1);
    expect(single.map((o) => o.from).sort()).toEqual([x, y].sort());
    expect(single[0]!.from).toBe(x);
    expect(single[0]!.unitIds.length).toBe(2);
    const g = autoLoadActions(single[0]!, s).reduce(apply, s);
    expect(g.units.filter((u) => u.loadedOn === tr).length).toBe(2);
    void zone;
  });
  it("never carries two heavy units, but takes two infantry or infantry plus one heavy", () => {
    const { s, zone, x, y, tr } = setup();
    const tank = put(s, "tank", "A", x, 1), art = put(s, "artillery", "A", x, 1), inf = put(s, "infantry", "A", x, 1), inf2 = put(s, "infantry", "A", y, 1);
    const g = apply(s, { type: "move", unitIds: [tank], to: zone, onto: tr });
    expect(() => apply(g, { type: "move", unitIds: [art], to: zone, onto: tr })).toThrow(/never two heavy/);
    expect(apply(g, { type: "move", unitIds: [inf], to: zone, onto: tr }).units.filter((u) => u.loadedOn === tr).length).toBe(2);
    for (const o of autoLoadOptions(s, tr)) {
      const ts = o.unitIds.map((id) => s.units.find((u) => u.id === id)!.type);
      expect(ts.filter((t) => t !== "infantry").length).toBeLessThanOrEqual(1);
    }
    void inf2;
  });
  it("a second shore in the same zone costs the transport 1 movement; later zones are free", () => {
    const { s, zone, x, y, tr } = setup();
    const inf = put(s, "infantry", "A", x, 1), art = put(s, "artillery", "A", y, 1);
    const opts = autoLoadOptions(s, tr);
    const mix = opts.find((o) => o.parts.length === 2 && o.parts[0]!.from === x)!;
    expect(mix.cost).toBe(1);
    expect(opts.some((o) => o.parts.length === 1 && o.cost === 0)).toBe(true);
    const g = autoLoadActions(mix, s).reduce(apply, s);
    expect(g.units.find((u) => u.id === tr)!.moves).toBe(s.units.find((u) => u.id === tr)!.moves - 1);
    expect(g.units.filter((u) => u.loadedOn === tr).map((u) => u.id).sort()).toEqual([inf, art].sort());
    // same result by hand, land first
    const h = apply(apply(s, { type: "move", unitIds: [inf], to: zone, onto: tr }), { type: "move", unitIds: [art], to: zone, onto: tr });
    expect(h.units.find((u) => u.id === tr)!.moves).toBe(g.units.find((u) => u.id === tr)!.moves);
    // a transport with no movement left cannot take a second shore
    const t2 = structuredClone(s); t2.units.find((u) => u.id === tr)!.moves = 0;
    const once = apply(t2, { type: "move", unitIds: [inf], to: zone, onto: tr });
    expect(() => apply(once, { type: "move", unitIds: [art], to: zone, onto: tr })).toThrow();
    expect(autoLoadOptions(t2, tr).every((o) => o.cost === 0)).toBe(true);
    // sailing resets: the first shore in the next zone is free again
    const sea2 = [...reachable(g, g.units.find((u) => u.id === tr)!).keys()].find((k) => isSea(k) && k !== zone);
    if (sea2) expect(apply(g, { type: "move", unitIds: [tr], to: sea2 }).units.find((u) => u.id === tr)!.loadedFrom).toBeUndefined();
  });
  it("fills inf+art first, then inf+tank, then two infantry", () => {
    const mk = (types: string[]) => { const { s, x, tr } = setup(); for (const t of types) put(s, t, "A", x, 1); return autoLoadOptions(s, tr).find((o) => o.from === x && o.parts.length === 1)!.unitIds.map((id) => s.units.find((u) => u.id === id)!.type).sort(); };
    expect(mk(["tank", "artillery", "infantry", "infantry"])).toEqual(["artillery", "infantry"]);
    expect(mk(["tank", "infantry", "infantry", "tank"])).toEqual(["infantry", "tank"]);
    expect(mk(["infantry", "infantry", "infantry"])).toEqual(["infantry", "infantry"]);
  });
  it("draws a transport crossing as land-to-transport and transport-to-land legs", () => {
    const { s, zone, x, tr } = setup();
    const inf = put(s, "infantry", "A", x, 1);
    const g1 = apply(s, { type: "move", unitIds: [inf], to: zone, onto: tr });
    const legs = moveLegs(g1);
    expect(legs.find((l) => l.from === x && l.to === zone)?.cargo).toEqual({ infantry: 1 });
    // the transport's own sail leg lists who rides aboard
    const sea2 = [...reachable(g1, g1.units.find((u) => u.id === tr)!).keys()].find((k) => isSea(k) && k !== zone)!;
    const g2 = apply(g1, { type: "move", unitIds: [tr], to: sea2 });
    expect(moveLegs(g2).find((l) => l.from === zone && l.to === sea2)?.aboard).toEqual({ infantry: 1 });
  });
});

describe("battle odds on planned orders", () => {
  it("gives every order into one hostile territory the same combined odds into the same territory", () => {
    const s = base("combat_move");
    const a = put(s, "tank", "A", "atl_seaboard", 2), b = put(s, "infantry", "A", "atl_seaboard", 1);
    const nb = [...reachable(s, s.units[0]!).keys()].filter((k) => !isSea(k));
    const foe = nb.find((k) => { try { const t = structuredClone(s); t.units.push({ id: "foe", type: "infantry", owner: "G", loc: k, dmg: 0, moves: 0, from: k } as any); apply(t, { type: "move", unitIds: [a], to: k }); return true; } catch { return false; } })!;
    expect(foe).toBeTruthy();
    s.units.push({ id: "foe", type: "infantry", owner: "G", loc: foe, dmg: 0, moves: 0, from: foe } as any);
    const { game, history, acts } = play(s, [{ type: "move", unitIds: [a], to: foe }, { type: "move", unitIds: [b], to: foe }]);
    const odds = plannedOrderOdds(plannedOrders(history, acts, "combat_move", game), history, game, 60);
    expect([...odds.keys()].sort()).toEqual([0, 1]);
    expect(odds.get(0)).toEqual(odds.get(1));
    const o = odds.get(0)!;
    expect(o.win + o.draw + o.lose).toBeCloseTo(1);
  });
});

describe("battle odds skip repositioning", () => {
  it("has no odds for a quiet move", () => {
    const s = base("noncombat");
    const a = put(s, "infantry", "A", "atl_seaboard", 1);
    const to = [...reachable(s, s.units[0]!).keys()].find((k) => !isSea(k))!;
    const { game, history, acts } = play(s, [{ type: "move", unitIds: [a], to }]);
    expect(plannedOrderOdds(plannedOrders(history, acts, "noncombat", game), history, game, 20).size).toBe(0);
  });
});

describe("battle odds at sea", () => {
  it("gives a naval attack odds", () => {
    const s = base("combat_move");
    const d = put(s, "destroyer", "A", "nw_atl", 2), d2 = put(s, "destroyer", "A", "nw_atl", 2);
    const seas = [...reachable(s, s.units.find((u) => u.id === d)!).keys()].filter((k) => isSea(k) && k !== "nw_atl");
    const foe = seas.find((k) => { try { const t = structuredClone(s); t.units.push({ id: "foe", type: "destroyer", owner: "G", loc: k, dmg: 0, moves: 0, from: k } as any); apply(t, { type: "move", unitIds: [d], to: k }); return true; } catch { return false; } })!;
    expect(foe).toBeTruthy();
    s.units.push({ id: "foe", type: "destroyer", owner: "G", loc: foe, dmg: 0, moves: 0, from: foe } as any);
    const { game, history, acts } = play(s, [{ type: "move", unitIds: [d, d2], to: foe }]);
    const o = plannedOrderOdds(plannedOrders(history, acts, "combat_move", game), history, game, 60).get(0)!;
    expect(o.win).toBeGreaterThan(0.5);
  });
});

describe("loaded transports in one sea zone", () => {
  it("get their own rows and move independently", () => {
    const s = base("noncombat");
    const sea = Object.keys(SEA_NAMES).find((z) => isSea(z))!;
    const t1 = put(s, "transport", "A", sea, 2), t2 = put(s, "transport", "A", sea, 2), t3 = put(s, "transport", "A", sea, 2);
    const i1 = put(s, "infantry", "A", sea, 0), i2 = put(s, "infantry", "A", sea, 0), art = put(s, "artillery", "A", sea, 0);
    const on = (id: string, t: string) => { s.units.find((u) => u.id === id)!.loadedOn = t; };
    on(i1, t1); on(i2, t2); on(art, t2);
    const u = (id: string) => s.units.find((x) => x.id === id)!;
    expect(stackKey(s, u(t1))).not.toBe(stackKey(s, u(t2)));
    expect(stackKey(s, u(t3))).toBe(stackKey(s, u(t3)));
    expect(cargoText(s, u(t1))).toBe("1 Infantry");
    expect(cargoText(s, u(t2))).toBe("1 Infantry, 1 Artillery");
    expect(cargoText(s, u(t3))).toBe("");
    const dests = [...reachable(s, u(t1)).keys()].filter((k) => k !== sea && isSea(k));
    expect(dests.length).toBeGreaterThan(0);
    const g = apply(s, { type: "move", unitIds: [t1], to: dests[0]! });
    expect(g.units.find((x) => x.id === i1)!.loc).toBe(dests[0]);
    expect(g.units.find((x) => x.id === t2)!.loc).toBe(sea);
    expect(g.units.find((x) => x.id === art)!.loc).toBe(sea);
  });
});

describe("idleAdvance (confirm skipping an empty phase)", () => {
  it("asks in purchase until something is bought, then stays quiet", () => {
    const s = newGame(1, { research: false }); s.active = "A"; s.phase = "purchase"; s.credits.A = 20; s.heldHubs = Object.keys(facilityMap(s)).filter((h) => s.owners[h] === "A");
    expect(idleAdvance(s, [], [])?.confirm).toBe("Skip purchase");
    const r = play(s, [{ type: "buy", unit: "infantry", n: 1 }]);
    expect(idleAdvance(r.game, r.history, r.acts)).toBeNull();
    const u = play(r.game, [{ type: "unbuy", unit: "infantry", n: 1 }]);
    expect(idleAdvance(u.game, u.history, u.acts)).not.toBeNull(); // bought then took back: nothing bought
  });
  it("asks in combat move until a unit moves; combat and deploy never ask", () => {
    const s = base("combat_move");
    put(s, "infantry", "A", "atl_seaboard", 1);
    expect(idleAdvance(s, [], [])?.confirm).toBe("Skip to combat");
    s.diary = [{ round: s.round, power: "A", kind: "move", text: "Advanced" }];
    expect(idleAdvance(s, [], [])).toBeNull();
    expect(idleAdvance(base("combat"), [], [])).toBeNull();
    expect(idleAdvance(base("deploy"), [], [])).toBeNull();
  });
  it("asks in noncombat only for moves made in that phase, and not when the undo log is unreliable", () => {
    const s = base("noncombat");
    const a = put(s, "infantry", "A", "atl_seaboard", 1);
    expect(idleAdvance(s, [], [])?.confirm).toBe("Skip support moves");
    expect(idleAdvance(s, [s], [])).toBeNull();
    const to = [...reachable(s, s.units[0]!).keys()].find((k) => !isSea(k))!;
    const r = play(s, [{ type: "move", unitIds: [a], to }]);
    expect(idleAdvance(r.game, r.history, r.acts)).toBeNull();
  });
});

describe("boarding several transports in one sea zone", () => {
  function zoneWith(n: number) {
    const s = base("combat_move");
    const coastsOf = (z: string) => Object.entries(RULES.regions).filter(([id, r]) => r.coast.includes(z) && s.owners[id] === "A").map(([id]) => id);
    const zone = Object.keys(SEA_NAMES).find((z) => coastsOf(z).length >= 1)!;
    const x = coastsOf(zone)[0]!;
    const ts = Array.from({ length: n }, () => put(s, "transport", "A", zone, 2));
    return { s, zone, x, ts };
  }
  const types = (g: GameState, t: string) => g.units.filter((u) => u.loadedOn === t).map((u) => u.type).sort();

  it("2 infantry + artillery + tank fit onto 2 transports", () => {
    const { s, zone, x, ts } = zoneWith(2);
    const ids = ["infantry", "infantry", "artillery", "tank"].map((t) => put(s, t, "A", x, 2));
    const g = apply(s, { type: "move", unitIds: ids, to: zone });
    expect(g.units.filter((u) => ids.includes(u.id) && u.loadedOn).length).toBe(4);
    for (const t of ts) expect(types(g, t).filter((k) => k !== "infantry").length).toBe(1);
  });
  it("1 infantry + 3 artillery fails, 3 infantry + 1 artillery works", () => {
    const a = zoneWith(2);
    const bad = ["infantry", "artillery", "artillery", "artillery"].map((t) => put(a.s, t, "A", a.x, 2));
    expect(() => apply(a.s, { type: "move", unitIds: bad, to: a.zone })).toThrow();
    const b = zoneWith(2);
    const ok = ["infantry", "infantry", "infantry", "artillery"].map((t) => put(b.s, t, "A", b.x, 2));
    const g = apply(b.s, { type: "move", unitIds: ok, to: b.zone });
    expect(ok.every((id) => g.units.find((u) => u.id === id)!.loadedOn)).toBe(true);
  });
  it("a transport that already unloaded never takes cargo", () => {
    const { s, zone, x, ts } = zoneWith(2);
    const done = s.units.find((u) => u.id === ts[0])!; done.offloaded = true; done.moves = 0;
    const ids = [put(s, "infantry", "A", x, 2), put(s, "infantry", "A", x, 2)];
    const g = apply(s, { type: "move", unitIds: ids, to: zone });
    expect(types(g, ts[0]!)).toEqual([]);
    expect(types(g, ts[1]!)).toEqual(["infantry", "infantry"]);
    expect(() => apply(s, { type: "move", unitIds: ids, to: zone, onto: ts[0] })).toThrow(/already unloaded/);
    expect(autoLoadOptions(s, ts[0]!)).toEqual([]);
  });
  it("prefers the transport with movement left, and asks only when both could take it", () => {
    const { s, zone, x, ts } = zoneWith(2);
    s.units.find((u) => u.id === ts[0])!.moves = 0;
    const one = [put(s, "infantry", "A", x, 2)];
    const g = apply(s, { type: "move", unitIds: one, to: zone });
    expect(types(g, ts[1]!)).toEqual(["infantry"]);
    const u1 = (id: string) => s.units.find((u) => u.id === id)!;
    s.units.find((u) => u.id === ts[0])!.moves = 1;
    expect(boardingChoices(s, one.map(u1), zone).map((t) => t.id)).toEqual([ts[1], ts[0]]);
    const tank = [put(s, "tank", "A", x, 2)];
    s.units.find((u) => u.id === ts[0])!.loadedFrom = []; // fresh load room on both
    put(s, "tank", "A", zone, 0); s.units[s.units.length - 1]!.loadedOn = ts[0];
    expect(boardingChoices(s, tank.map(u1), zone).map((t) => t.id)).toEqual([]);
  });
});

describe("moving a whole fleet with select all", () => {
  const setup = () => {
    const s = base("noncombat");
    const zone = Object.keys(SEA_NAMES).find((z) => Object.entries(RULES.regions).some(([id, r]) => r.coast.includes(z) && s.owners[id] === "A"))!;
    const land = Object.entries(RULES.regions).find(([id, r]) => r.coast.includes(zone) && s.owners[id] === "A")![0];
    const tr = put(s, "transport", "A", zone, 2), dd = put(s, "destroyer", "A", zone, 2), inf = put(s, "infantry", "A", zone, 0);
    s.units.find((u) => u.id === inf)!.loadedOn = tr;
    const other = [...reachable(s, s.units.find((u) => u.id === tr)!).keys()].find((k) => isSea(k) && k !== zone)!;
    return { s, zone, land, tr, dd, inf, other };
  };
  it("sailing everyone to another sea zone carries the cargo along", () => {
    const { s, tr, dd, inf, other } = setup();
    const picked = [tr, dd, inf].map((id) => s.units.find((u) => u.id === id)!);
    expect(groupTargets(s, picked).has(other)).toBe(true);
    const movers = moversFor(s, picked, other);
    expect(movers.map((u) => u.id)).toEqual([tr, dd]);
    const g = apply(s, { type: "move", unitIds: movers.map((u) => u.id), to: other });
    expect(g.units.find((u) => u.id === inf)!.loc).toBe(other);
    expect(g.units.find((u) => u.id === inf)!.loadedOn).toBe(tr);
  });
  it("tapping land with just the transport selected unloads its cargo", () => {
    const { s, land, tr, inf } = setup();
    s.units.find((u) => u.id === inf)!.moves = 1;
    const picked = [s.units.find((u) => u.id === tr)!];
    expect(moversFor(s, picked, land).map((u) => u.id)).toEqual([inf]);
    expect(groupTargets(s, picked).has(land)).toBe(true);
  });
});
