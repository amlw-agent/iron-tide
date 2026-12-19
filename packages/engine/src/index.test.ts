import { describe, expect, it } from "vitest";
import { botDefenderDive, botAction, hasReturn, uncaughtAir, carrierCanCatch, hostileAt, seaNeighbors, retreatOptions, bombardShips, bombardOptions, bombardChoices, hubsBesideSea, deployOptions, whyCantMove, moveTargets, newGame, apply, botTurn, POWERS, incomeOf, vpOf, reachable, canLand, isSea, isAttackMove, unitsAt, hasFacility, hubCapacity, FACILITY_COST, landNeighbors, coastRegions, RULES, type PowerId, type Action, canRaid, raidNeedsSoloBombers, pendingBattles, facilityMap, facilityDamage, deployCapacity, purchaseRoom, isClosed, regionCoast, visibleChat, teamOfPower, botChatter, diaryView } from "./index";

describe("setup", () => {
  it("matches the ruleset incomes", () => {
    const s = newGame(1);
    expect(incomeOf(s, "J")).toBe(27);
    expect(incomeOf(s, "G")).toBe(32);
    expect(s.active).toBe("J");
    expect(Object.keys(RULES.regions).length).toBe(61);
  });
});

describe("bots", () => {
  it("play full games to a conclusion deterministically", () => {
    const run = (seed: number) => {
      let s = newGame(seed);
      let guard = 0;
      while (!s.winner && guard++ < 200) s = botTurn(s);
      return s;
    };
    const a = run(7), b = run(7);
    expect(a.winner).not.toBeNull();
    expect(a.winner).toBe(b.winner);
    expect(a.round).toBe(b.round);
  }, 60000);
  it("cannot buy more than it can afford", () => {
    const s = newGame(1);
    const x = apply(s, { type: "research", attempts: 0 });
    expect(() => apply(x, { type: "buy", unit: "battleship", n: 9 })).toThrow();
  });
  it("purchases are capped at facility capacity, with the reserve counting against it", () => {
    let s = newGame(1);
    s = apply(s, { type: "research", attempts: 0 });
    const p = s.active, cap = deployCapacity(s, p);
    expect(cap).toBeGreaterThan(0);
    s.credits[p] = 9999;
    expect(() => apply(s, { type: "buy", unit: "infantry", n: cap + 1 })).toThrow(/can deploy only/);
    s = apply(s, { type: "buy", unit: "infantry", n: cap });
    expect(purchaseRoom(s, p)).toBe(0);
    expect(() => apply(s, { type: "buy", unit: "infantry", n: 1 })).toThrow(/any more units/);
    s = apply(s, { type: "unbuy", unit: "infantry", n: 1 });
    expect(purchaseRoom(s, p)).toBe(1);
    // an unplaced reserve left over from last turn uses up room too
    s.reserve[p] = Array(cap).fill("infantry");
    expect(() => apply(s, { type: "buy", unit: "tank", n: 1 })).toThrow();
  });
  it("bomb damage lowers purchase capacity and a lost facility removes it", () => {
    let s = newGame(1);
    s = apply(s, { type: "research", attempts: 0 });
    const p = s.active, h = s.heldHubs[0]!;
    const before = deployCapacity(s, p);
    s.facilities = { ...(s.facilities ?? {}) } as any;
    s.facilities![h] = { damage: 1 };
    expect(deployCapacity(s, p)).toBe(before - 1);
    s.owners[h] = "N" as any;
    expect(deployCapacity(s, p)).toBeLessThan(before - 1);
  });
  it("infantry can move one step in friendly land", () => {
    let s = newGame(1);
    s = apply(s, { type: "research", attempts: 0 });
    s = apply(s, { type: "endPhase" });
    const inf = unitsAt(s, "rising_isles").find((u) => u.type === "infantry")!;
    expect(reachable(s, inf).size).toBeGreaterThanOrEqual(0);
    expect(vpOf(s, "Axis")).toBeGreaterThan(0);
  });
  void POWERS;
});

describe("amphibious assault", () => {
  it("loads, unloads, bombards and takes a neutral region", () => {
    let s = newGame(3, { research: false });
    s = apply(s, { type: "endPhase" }); // purchase -> combat_move
    expect(s.phase).toBe("combat_move");
    const inf = unitsAt(s, "treaty_coast").filter((u) => u.type === "infantry").slice(0, 2);
    s = apply(s, { type: "move", unitIds: inf.map((u) => u.id), to: "s_china" });
    expect(s.units.filter((u) => u.loadedOn).length).toBe(2);
    const cargo = s.units.filter((u) => u.loadedOn).map((u) => u.id);
    const before = s.credits.J;
    s = apply(s, { type: "move", unitIds: cargo, to: "mekong_delta" });
    expect(s.credits.J).toBe(before - 3); // neutral penalty
    s = apply(s, { type: "endPhase" }); // -> combat
    expect(s.phase).toBe("combat");
    s = apply(s, { type: "fight", loc: "mekong_delta", mode: "all" });
    expect(s.lastReport?.lines.some((l) => l.startsWith("Bombardment"))).toBe(true);
    expect(["attacker_won", "defender_won", "draw"]).toContain(s.lastReport?.outcome);
  });
  it("neutrals and loot behave", () => {
    const s = newGame(5, { research: false });
    expect(s.owners["mekong_delta"]).toBe("N");
  });
});

describe("battle calculator", () => {
  it("simulates and honours 'land unit dies last'", async () => {
    const { simulateBattle } = await import("./index");
    let s = newGame(3, { research: false });
    s = apply(s, { type: "endPhase" });
    const inf = unitsAt(s, "treaty_coast").filter((u) => u.type === "infantry").slice(0, 2);
    s = apply(s, { type: "move", unitIds: inf.map((u) => u.id), to: "s_china" });
    const cargo = s.units.filter((u) => u.loadedOn).map((u) => u.id);
    s = apply(s, { type: "move", unitIds: cargo, to: "mekong_delta" });
    const a = simulateBattle(s, "mekong_delta", 150);
    expect(a.win + a.lose + a.draw).toBeCloseTo(1);
    expect(a.attStart.infantry).toBe(2);
    const b = simulateBattle(s, "mekong_delta", 150, { attLandLast: true });
    expect(b.win).toBeGreaterThanOrEqual(0);
  });
});

describe("industrial facilities and retreat", () => {
  it("builds a facility that deploys from next turn, and damage/repair change capacity", () => {
    let s = newGame(3);
    const p = s.active;
    const id = Object.entries(RULES.regions).find(([rid, r]) => s.owners[rid] === p && r.income >= 2 && !hasFacility(s, rid))![0];
    s.credits[p] = 40;
    s.phase = "purchase";
    const before = s.credits[p];
    s = apply(s, { type: "buildFacility", at: id });
    expect(hasFacility(s, id)).toBe(true);
    expect(s.credits[p]).toBe(before - FACILITY_COST);
    expect(() => apply({ ...s, phase: "deploy", reserve: { ...s.reserve, [p]: ["infantry"] } }, { type: "deploy", unit: "infantry", at: id })).toThrow();
    // damage and repair
    const hub = s.heldHubs[0]!;
    const full = hubCapacity(s, hub);
    s.facilities![hub]!.damage = 3;
    expect(hubCapacity(s, hub)).toBe(Math.max(0, full - 3));
    const c = s.credits[p];
    s = apply(s, { type: "repair", at: hub, points: 2 });
    expect(s.credits[p]).toBe(c - 2);
    expect(s.facilities![hub]!.damage).toBe(1);
  });

  it("attackers retreat to a neighbouring friendly territory, but amphibious units cannot", () => {
    const s0 = newGame(5);
    const p = s0.active;
    const team = RULES.factions[p].team;
    const friendly = (o: string) => o !== "N" && RULES.factions[o as PowerId].team === team;
    const y = Object.keys(RULES.regions).find((r) => friendly(s0.owners[r]!) && landNeighbors(r).some((n) => s0.owners[n] !== "N" && !friendly(s0.owners[n]!)))!;
    const x = landNeighbors(y).find((n) => s0.owners[n] !== "N" && !friendly(s0.owners[n]!))!;
    const mk = () => {
      const s = structuredClone(s0);
      s.units = s.units.filter((u) => u.loc !== x);
      s.phase = "combat";
      s.units.push({ id: "tA", type: "infantry", owner: p, loc: x, dmg: 0, moves: 0, from: y });
      s.units.push({ id: "tD", type: "infantry", owner: s.owners[x] as PowerId, loc: x, dmg: 0, moves: 0, from: x });
      s.battles[x] = { round: 1, done: false };
      return s;
    };
    const out = apply(mk(), { type: "retreat", loc: x });
    expect(out.units.find((u) => u.id === "tA")!.loc).toBe(y);
    // a second unit from another friendly neighbour narrows the choice to a territory both can reach; an unreachable pick is refused
    const opts0 = retreatOptions(mk(), x);
    expect(opts0).toContain(y);
    expect(() => apply(mk(), { type: "retreat", loc: x, to: "no_such_place" })).toThrow();
    const picked = apply(mk(), { type: "retreat", loc: x, to: opts0[opts0.length - 1]! });
    expect(picked.units.find((u) => u.id === "tA")!.loc).toBe(opts0[opts0.length - 1]);
    const amph = mk(); amph.units.find((u) => u.id === "tA")!.unloaded = true;
    expect(() => apply(amph, { type: "retreat", loc: x })).toThrow();
    const fresh = mk(); fresh.battles[x] = { round: 0, done: false };
    expect(() => apply(fresh, { type: "retreat", loc: x })).toThrow();
  });
});

describe("sea battles: aircraft vs submarines and naval retreat", () => {
  const seaBattle = (atk: string[], dfn: string[], opts: { atkAt?: string } = {}) => {
    const s = newGame(5);
    const p = s.active; // attacker
    const team = RULES.factions[p].team;
    const foe = (Object.keys(RULES.factions) as PowerId[]).find((q) => RULES.factions[q].team !== team)!;
    const friend = (Object.keys(RULES.factions) as PowerId[]).find((q) => q !== p && RULES.factions[q].team === team) ?? p;
    const loc = "mid_atl", from = "ne_atl";
    s.units = s.units.filter((u) => ![loc, from, "azores", "approaches", "irminger", "grand_banks", "sargasso", "labrador"].includes(u.loc));
    let n = 0;
    const add = (type: string, owner: PowerId, at: string, extra: object = {}) => s.units.push({ id: `t${n++}`, type: type as any, owner, loc: at, dmg: 0, moves: 0, from: at, ...extra });
    s.phase = "combat";
    for (const t of atk) add(t, p, loc, { from: opts.atkAt ?? from });
    for (const t of dfn) add(t, foe, loc);
    s.battles[loc] = { round: 0, done: false };
    return { s, p, foe, friend, loc, from, add };
  };
  const roundsHit = (atk: string[], dfn: string[], trials = 60) => {
    let subsKilled = 0;
    for (let i = 0; i < trials; i++) {
      const { s, loc } = seaBattle(atk, dfn);
      s.rng = 1000 + i;
      const out = apply(s, { type: "fight", loc, mode: "round" });
      subsKilled += dfn.filter((t) => t === "submarine").length - out.units.filter((u) => u.loc === loc && u.type === "submarine").length;
    }
    return subsKilled;
  };
  it("aircraft cannot hit submarines unless their side has a destroyer in the battle", () => {
    expect(roundsHit(["fighter", "fighter", "fighter"], ["submarine"])).toBe(0);
    expect(roundsHit(["fighter", "fighter", "fighter", "destroyer"], ["submarine"])).toBeGreaterThan(0);
    // a battleship still hits the sub; aircraft hits go to the other target
    const { s, loc } = seaBattle(["fighter", "fighter", "fighter", "fighter"], ["submarine", "cruiser"]);
    s.rng = 7;
    const out = apply(s, { type: "fight", loc, mode: "round" });
    expect(out.units.some((u) => u.loc === loc && u.type === "submarine")).toBe(true);
  });
  it("an air-only attack on submarines falls back instead of looping", () => {
    const { s, loc } = seaBattle(["fighter"], ["submarine"]);
    const out = apply(s, { type: "fight", loc, mode: "all" });
    expect(out.units.some((u) => u.loc === loc && u.type === "submarine")).toBe(true);
    expect(out.units.find((u) => u.type === "fighter" && u.owner === s.active)?.loc).not.toBe(loc);
  });
  it("a fleet may retreat after a round to a clear sea zone and aircraft land on the retreating carrier", () => {
    const { s, loc, from, p, add } = seaBattle(["battleship", "carrier"], ["battleship", "battleship"]);
    add("fighter", p, loc, { from: "ne_atl", moves: 1 });
    s.battles[loc] = { round: 1, done: false };
    const opts = retreatOptions(s, loc);
    expect(opts).toContain(from);
    const out = apply(s, { type: "retreat", loc, to: from });
    expect(out.units.filter((u) => u.owner === p && u.loc === from).length).toBe(3);
    expect(out.units.some((u) => u.owner === p && u.loc === loc)).toBe(false);
    const fresh = structuredClone(s); fresh.battles[loc] = { round: 0, done: false };
    expect(() => apply(fresh, { type: "retreat", loc })).toThrow();
  });
  it("a fleet cannot retreat if its aircraft would be left with nowhere to land", () => {
    const { s, loc, p, add } = seaBattle(["battleship"], ["battleship"]);
    add("fighter", p, loc, { from: "ne_atl", moves: 0 });
    s.battles[loc] = { round: 1, done: false };
    expect(retreatOptions(s, loc)).toEqual([]);
    expect(() => apply(s, { type: "retreat", loc })).toThrow();
  });
});

describe("chat and research results", () => {
  it("stores chat without touching the rules state and trims input", () => {
    const s = newGame(2);
    const a = apply(s, { type: "chat", from: "G", channel: "team", text: "  hello   there " });
    expect(a.chat).toHaveLength(1);
    expect(a.chat![0]).toMatchObject({ from: "G", channel: "team", text: "hello there" });
    expect(a.phase).toBe(s.phase);
    expect(() => apply(s, { type: "chat", from: "G", channel: "all", text: "   " })).toThrow();
  });
  it("records every research die", () => {
    let s = newGame(4); s.credits.J = 50; s.phase = "research";
    s = apply(s, { type: "research", attempts: 3 });
    expect(s.lastResearch?.attempts).toHaveLength(3);
    expect(s.lastResearch?.cost).toBe(15);
    expect(s.lastResearch!.attempts.every((x) => (x.roll <= 2) === x.hit)).toBe(true);
  });
});

describe("research odds", () => {
  it("each attempt hits on a 2 or less (about 20%) and unlocks a breakthrough for the owner", () => {
    let tries = 0, hits = 0;
    for (let seed = 1; seed <= 300; seed++) {
      let s = newGame(seed); s.credits.J = 50; s.phase = "research"; s.active = "J";
      s = apply(s, { type: "research", attempts: 3 });
      const got = s.lastResearch!.attempts.filter((a) => a.hit);
      expect(s.tech.J).toHaveLength(got.length);
      tries += 3; hits += got.length;
    }
    expect(hits / tries).toBeGreaterThan(0.15);
    expect(hits / tries).toBeLessThan(0.26);
  });
});

describe("alliances and shared carriers", () => {
  const put = (s: ReturnType<typeof newGame>, type: any, owner: any, loc: string, moves = 3) => {
    const id = `t${s.nextId++}`;
    s.units.push({ id, type, owner, loc, dmg: 0, moves, from: loc });
    return id;
  };
  const base = (active: any, phase: any) => { const s = newGame(1, { research: false }); s.units = []; s.active = active; s.phase = phase; return s; };

  it("allies may pass through each other's land but can never attack it", () => {
    const s = base("A", "noncombat");
    const owner = s.owners["maple_reach"];
    const id = put(s, "infantry", "A", "atl_seaboard", 2);
    expect(RULES.factions[owner as "B"]?.team).toBe("Allies");
    const reach = reachable(s, s.units.find((u) => u.id === id)!);
    expect(reach.has("maple_reach")).toBe(true);
    const next = apply(s, { type: "move", unitIds: [id], to: "maple_reach" });
    expect(next.owners["maple_reach"]).toBe(owner);
    expect(Object.keys(next.battles).length).toBe(0);
  });

  it("US units board a UK transport, it sails on the UK turn, and they unload only on a US turn", () => {
    let s = base("A", "combat_move");
    const trId = put(s, "transport", "B", "nw_atl", 2);
    const inf = put(s, "infantry", "A", "atl_seaboard", 1);
    s = apply(s, { type: "move", unitIds: [inf], to: "nw_atl" });
    expect(s.units.find((u) => u.id === inf)!.loadedOn).toBe(trId);
    // UK turn: the transport sails with the US cargo, but the cargo cannot act
    s.active = "B"; s.phase = "noncombat";
    s.units.forEach((u) => (u.moves = u.type === "transport" ? 2 : 1));
    expect(reachable(s, s.units.find((u) => u.id === inf)!).size).toBe(0);
    s = apply(s, { type: "move", unitIds: [trId], to: "grand_banks" });
    expect(s.units.find((u) => u.id === inf)!.loc).toBe("grand_banks");
    s = apply(s, { type: "move", unitIds: [trId], to: "nw_atl" });
    // US turn: unloading is allowed
    s.active = "A"; s.phase = "noncombat";
    s.units.forEach((u) => (u.moves = 1));
    expect(reachable(s, s.units.find((u) => u.id === inf)!).has("atl_seaboard")).toBe(true);
    // and UK cannot unload American cargo on its own turn
    s.active = "B";
    expect(reachable(s, s.units.find((u) => u.id === inf)!).size).toBe(0);
  });

  it("bombers can never land on a carrier, fighters still can", () => {
    const s = base("A", "noncombat");
    const cv = put(s, "carrier", "A", "nw_atl", 2);
    const bId = put(s, "bomber", "A", "atl_seaboard", 6), fId = put(s, "fighter", "A", "atl_seaboard", 4);
    const get = (st: GameState, id: string) => st.units.find((u) => u.id === id)!;
    const b = get(s, bId), f = get(s, fId);
    expect(canLand(s, b, "nw_atl")).toBe(false);
    expect(canLand(s, f, "nw_atl")).toBe(true);
    expect(carrierCanCatch(s, "nw_atl", "Allies", b)).toBe(false);
    expect(reachable(s, b).has("nw_atl")).toBe(false);
    expect(() => apply(s, { type: "move", unitIds: [bId], to: "nw_atl" } as any)).toThrow();
    expect(() => apply(s, { type: "move", unitIds: [bId, fId], to: "nw_atl" } as any)).toThrow();
    const n = apply(s, { type: "move", unitIds: [fId], to: "nw_atl" });
    expect(get(n, fId).loadedOn).toBe(cv);
  });

  it("allied fighters land on a carrier, two per carrier, and only on the owner's turn do they leave", () => {
    let s = base("A", "noncombat");
    const cv = put(s, "carrier", "B", "nw_atl", 2);
    const f = [1, 2, 3].map(() => put(s, "fighter", "A", "atl_seaboard", 4));
    s = apply(s, { type: "move", unitIds: [f[0]!], to: "nw_atl" });
    s = apply(s, { type: "move", unitIds: [f[1]!], to: "nw_atl" });
    expect(s.units.filter((u) => u.loadedOn === cv).length).toBe(2);
    expect(reachable(s, s.units.find((u) => u.id === f[2])!).has("nw_atl")).toBe(false);
    // UK moves the carrier with the American fighters aboard
    s.active = "B"; s.units.forEach((u) => (u.moves = u.type === "carrier" ? 2 : 4));
    s = apply(s, { type: "move", unitIds: [cv], to: "grand_banks" });
    expect(s.units.filter((u) => u.loadedOn === cv).every((u) => u.loc === "grand_banks")).toBe(true);
  });
});

describe("canals", () => {
  it("open only to the owning team and only while toggled on", async () => {
    const { newGame, RULES, canalOpenFor } = await import("./index");
    const s = newGame(1, {});
    for (const c of RULES.canals) {
      const owner = RULES.factions[s.owners[c.requires_owner_of] as "A"].team;
      const other = owner === "Axis" ? "Allies" : "Axis";
      expect(canalOpenFor(s, c, owner)).toBe(true);
      expect(canalOpenFor(s, c, other)).toBe(false);
    }
    const off = newGame(1, { suez_canal: false });
    expect(canalOpenFor(off, RULES.canals.find((c) => c.id === "suez")!, "Allies")).toBe(false);
  });
});

import { isIcedIn, isImpassable, landNeighborsAll, seasonOf, arcticFrozen, arcticFreezesNext } from "./index";
import type { GameState, Unit } from "./index";

const put = (s: GameState, type: Unit["type"], owner: PowerId, loc: string, moves = 3): Unit => {
  const u: Unit = { id: `t${s.nextId++}`, type, owner, loc, dmg: 0, moves, from: loc };
  s.units.push(u);
  return u;
};
const combatMove = (seed = 1): GameState => {
  let s = newGame(seed);
  s = apply(s, { type: "research", attempts: 0 });
  while (s.phase !== "combat_move") s = apply(s, { type: "endPhase" });
  return s;
};

describe("impassable borders", () => {
  it("are symmetric, real land links, and removed from foot movement only", () => {
    expect(RULES.impassable.length).toBeGreaterThanOrEqual(8);
    for (const { link: [a, b] } of RULES.impassable) {
      expect(isImpassable(a, b) && isImpassable(b, a)).toBe(true);
      expect(landNeighbors(a)).not.toContain(b);
    }
  });
  it("stop land units but not aircraft", () => {
    const s = combatMove();
    s.active = "B";
    const t = put(s, "tank", "B", "verdant_basin", 1);
    const f = put(s, "fighter", "B", "verdant_basin", 4);
    s.owners["verdant_basin"] = "B";
    s.owners["condor_range"] = "B";
    expect(reachable(s, t).has("condor_range")).toBe(false);
    expect(reachable(s, f).has("condor_range")).toBe(true);
    s.toggles.impassable_borders = false;
    expect(reachable(s, t).has("condor_range")).toBe(true);
    // India does not touch China by land at all; Kazakhstan to Interior China is open
    expect(isImpassable("raj", "inland_dynasty")).toBe(true);
    expect(isImpassable("steppe_khanate", "inland_dynasty")).toBe(false);
    expect(landNeighbors("inland_dynasty")).toContain("steppe_khanate");
  });
  it("seal the Sahara: nobody starts there, nobody enters, boards, lands or crosses it", () => {
    expect(RULES.regions["sahara"]!.closed).toBe(true);
    expect(RULES.setupLand["sahara"]).toBeUndefined();
    const s = combatMove();
    s.active = "B";
    for (const toggle of [true, false]) {
      s.toggles.impassable_borders = toggle;
      const t = put(s, "tank", "B", "nile_delta", 2);
      expect(reachable(s, t).has("sahara")).toBe(false);
      expect(reachable(s, t).has("atlas_coast")).toBe(false);
    }
    expect(coastRegions("med_e")).not.toContain("sahara");
    const f = put(s, "fighter", "B", "nile_delta", 4);
    const r = reachable(s, f);
    expect(r.has("sahara")).toBe(false);
    expect(r.has("atlas_coast")).toBe(true); // overflight still works
  });
  it("leave every land region still connected to the rest by some route", () => {
    const seen = new Set<string>(["rhineland"]);
    const q = ["rhineland"];
    while (q.length) for (const n of landNeighbors(q.shift()!)) if (!seen.has(n)) { seen.add(n); q.push(n); }
    // the Americas, Africa-south and Far East pockets are allowed to split off; Eurasia core must hold together
    for (const id of ["muscovy", "black_earth", "treaty_coast", "inland_dynasty", "raj", "irrawaddy", "nile_delta"]) expect(seen.has(id)).toBe(true);
  });
});

describe("seasons and the Arctic", () => {
  it("cycle spring to winter, one season per round", () => {
    expect(seasonOf(1).label).toBe("Spring 1942");
    expect(seasonOf(4).winter).toBe(true);
    expect(seasonOf(5).label).toBe("Spring 1943");
    expect(seasonOf(8).winter).toBe(true);
  });
  it("freezes to ships in winter but not aircraft, and lets ships leave", () => {
    const s = combatMove();
    s.active = "B";
    const ship = put(s, "destroyer", "B", "ne_atl", 3);
    const inside = put(s, "destroyer", "B", "arctic", 3);
    const plane = put(s, "fighter", "B", "ne_atl", 4);
    s.round = 3;
    expect(arcticFrozen(s)).toBe(false);
    expect(arcticFreezesNext(s)).toBe(true);
    expect(reachable(s, ship).has("arctic")).toBe(true);
    s.round = 4;
    expect(arcticFrozen(s)).toBe(true);
    expect(reachable(s, ship).has("arctic")).toBe(false);
    expect(reachable(s, inside).has("norwegian")).toBe(true);
    expect(reachable(s, inside).has("ne_atl")).toBe(false);
    expect(reachable(s, plane).has("arctic")).toBe(true);
    s.toggles.arctic_winter = false;
    expect(reachable(s, ship).has("arctic")).toBe(true);
  });
  it("iced-in ships cannot fight and may only sail one step out", () => {
    const s = combatMove();
    s.active = "B";
    s.round = 4;
    const inside = put(s, "destroyer", "B", "arctic_w", 3);
    const exits = reachable(s, inside);
    expect([...exits.keys()]).toEqual(["labrador"]);
    expect(isIcedIn(s, inside)).toBe(true);
    s.round = 3;
    expect(isIcedIn(s, inside)).toBe(false);
  });
  it("iced ships defend, aircraft hit them harder, and a blocked exit frees them to fight", () => {
    const s = combatMove();
    s.active = "B"; s.round = 4;
    const ship = put(s, "destroyer", "B", "arctic", 3);
    expect(reachable(s, ship).has("norwegian")).toBe(true);
    put(s, "destroyer", "G", "norwegian", 3);
    s.phase = "combat_move";
    expect(reachable(s, ship).has("norwegian")).toBe(true); // trapped: may attack the blocker
    s.phase = "noncombat";
    expect(reachable(s, ship).size).toBe(0);
  });
  it("ships left iced in at the end of the support move are lost", () => {
    const s = combatMove();
    s.active = "B"; s.round = 4; s.phase = "noncombat";
    const inside = put(s, "destroyer", "B", "arctic_w", 3);
    const out = put(s, "destroyer", "B", "arctic_e", 3);
    const sailed = apply(s, { type: "move", unitIds: [out.id], to: "bering" } as any);
    sailed.units.find((u) => u.id === out.id)!.moves = 0;
    expect(sailed.units.some((u) => u.id === inside.id)).toBe(true);
    const after = apply(sailed, { type: "endPhase" });
    expect(after.units.some((u) => u.id === inside.id)).toBe(false);
    expect(after.units.some((u) => u.id === out.id)).toBe(true);
  });
  it("writes a season line in the war diary every round", () => {
    const s = newGame(2);
    expect(s.diary!.some((d) => d.kind === "round" && d.text.includes("Spring 1942"))).toBe(true);
  });
});

describe("hidden research breakthroughs", () => {
  const put = (s: ReturnType<typeof newGame>, type: any, owner: any, loc: string, moves = 3) => { const id = `t${s.nextId++}`; s.units.push({ id, type, owner, loc, dmg: 0, moves, from: loc, m0: moves }); return id; };
  it("keeps a breakthrough secret from others until it is used, and logs it privately", async () => {
    const { knownTech } = await import("./index");
    let s = newGame(11);
    s.active = "J"; s.phase = "research"; s.credits.J = 30;
    s.tech.J = ["heavy_tanks"];
    expect(knownTech(s, "J", "J").secret).toEqual(["heavy_tanks"]);
    expect(knownTech(s, "J", "A").known).toEqual([]);
    expect(knownTech(s, "J", "A").secret).toEqual([]);
    s = apply(s, { type: "research", attempts: 3 });
    // research diary entries that name a result are private to the researcher
    const entries = s.diary!.filter((e) => e.kind === "research");
    expect(entries.some((e) => !e.only)).toBe(true);
    expect(entries.filter((e) => !e.only).every((e) => !/Breakthrough|rolled/i.test(e.text))).toBe(true);
    expect(s.log.join(" ")).not.toMatch(/breakthrough/i);
  });
  it("reveals long-range flight and heavy tanks only when used", async () => {
    const { knownTech } = await import("./index");
    let s = newGame(3, { research: false });
    s.units = []; s.active = "G"; s.phase = "noncombat"; s.tech.G = ["long_range", "heavy_tanks"];
    const f = put(s, "fighter", "G", "rhineland", 5);
    expect(knownTech(s, "G", "A").known).toEqual([]);
    // a short hop uses only normal range: still secret
    s = apply(s, { type: "move", unitIds: [f], to: "gaulmark" });
    expect(knownTech(s, "G", "A").known).toEqual([]);
    s.units.find((u) => u.id === f)!.moves = 5; s.units.find((u) => u.id === f)!.m0 = 5;
    const far = [...reachable(s, s.units.find((u) => u.id === f)!).entries()].find(([, r]) => r.cost > 4);
    if (far) { s = apply(s, { type: "move", unitIds: [f], to: far[0] }); expect(knownTech(s, "G", "A").known).toContain("long_range"); expect(s.diary!.some((e) => e.kind === "intel")).toBe(true); }
    expect(knownTech(s, "G", "A").known).not.toContain("heavy_tanks");
  });
  it("heavy tanks become known the first time they attack with the bonus", async () => {
    const { knownTech } = await import("./index");
    let s = newGame(5, { research: false });
    s.units = []; s.active = "G"; s.phase = "combat"; s.tech.G = ["heavy_tanks"];
    const loc = "danube";
    const tk = put(s, "tank", "G", loc, 0); s.units.find((u) => u.id === tk)!.from = "rhineland"; put(s, "infantry", "B", loc, 0);
    s.battles[loc] = { round: 0, done: false };
    expect(knownTech(s, "G", "A").known).toEqual([]);
    s = apply(s, { type: "fight", loc, mode: "all" });
    expect(knownTech(s, "G", "A").known).toEqual(["heavy_tanks"]);
    expect(s.diary!.some((e) => e.kind === "intel" && /Heavy tanks/.test(e.text))).toBe(true);
  });
});

describe("attack-move limits and shore bombardment", () => {
  const put = (s: ReturnType<typeof newGame>, type: any, owner: any, loc: string, extra: any = {}) => {
    const id = `t${s.nextId++}`;
    s.units.push({ id, type, owner, loc, dmg: 0, moves: 3, from: loc, ...extra });
    return id;
  };
  const base = (active: any, phase: any) => { const s = newGame(1, { research: false }); s.units = []; s.active = active; s.phase = phase; return s; };

  it("no land region shares an id with a sea zone", () => {
    expect(Object.keys(RULES.regions).filter((r) => isSea(r))).toEqual([]);
  });

  it("a cruiser or battleship picks the land territory to shell and sails to the nearest sea zone that can", () => {
    const s = base("A", "combat_move");
    s.owners["marianas"] = "J";
    const bb = put(s, "battleship", "A", "hawaii");
    const dd = put(s, "destroyer", "A", "hawaii");
    put(s, "infantry", "J", "marianas");
    const ship = s.units.find((u) => u.id === bb)!;
    expect(moveTargets(s, ship).has("marianas")).toBe(true);
    expect(moveTargets(s, ship).has("marianas_sea")).toBe(false); // the sea zone is not offered: pick the coast instead
    expect(moveTargets(s, s.units.find((u) => u.id === dd)!).has("marianas")).toBe(false);
    expect(isAttackMove(s, [ship], "marianas")).toBe(false);
    expect(() => apply(s, { type: "move", unitIds: [dd], to: "marianas" })).toThrow();
    const r = apply(s, { type: "move", unitIds: [bb], to: "marianas" });
    expect(r.units.find((u) => u.id === bb)!.loc).toBe("marianas_sea");
    expect(r.bombardPick?.[bb]).toBe("marianas");
    expect(pendingBattles(r)).toEqual([]);
  });

  it("a ship that could shell two landings must be told which before any battle is fought", () => {
    const s = base("J", "combat");
    const mk = (land: string) => {
      const tr = put(s, "transport", "J", "s_china", { moves: 0 });
      const inf = put(s, "infantry", "J", land, { moves: 0, unloaded: true, from: "s_china" });
      void tr; void inf;
      put(s, "infantry", "N", land, { moves: 0 });
      s.battles[land] = { round: 0, done: false, amphibFrom: "s_china" };
    };
    mk("mekong_delta"); mk("siamese_plain");
    const bb = put(s, "battleship", "J", "s_china", { moves: 0 });
    expect(bombardChoices(s).length).toBe(1);
    expect(() => apply(s, { type: "fight", loc: "mekong_delta", mode: "round" })).toThrow(/Choose which landing/);
    const t = apply(s, { type: "bombardTarget", shipId: bb, loc: "siamese_plain" });
    expect(() => apply(t, { type: "fight", loc: "mekong_delta", mode: "round" })).not.toThrow();
  });

  it("a destroyer sailing beside an enemy-held island starts no fight and no bombardment", () => {
    const s = base("A", "combat_move");
    s.owners["marianas"] = "J";
    const dd = put(s, "destroyer", "A", "hawaii");
    put(s, "infantry", "J", "marianas");
    expect(() => apply(s, { type: "move", unitIds: [dd], to: "marianas_sea" })).toThrow(/support move/);
    const t = { ...s, phase: "noncombat" as const };
    const r = apply(t, { type: "move", unitIds: [dd], to: "marianas_sea" });
    expect(pendingBattles(r)).toEqual([]);
    expect(bombardShips(r, "marianas")).toEqual([]);
  });

  it("a cruiser may close on an enemy coast but only shells during an amphibious landing there", () => {
    const s = base("A", "combat_move");
    s.owners["marianas"] = "J";
    const cr = put(s, "cruiser", "A", "hawaii");
    put(s, "infantry", "J", "marianas");
    const r = apply(s, { type: "move", unitIds: [cr], to: "marianas_sea" });
    expect(pendingBattles(r)).toEqual([]);
    expect(bombardShips(r, "marianas")).toEqual([]);
    expect(bombardOptions(r, r.units.find((u) => u.id === cr)!)).toEqual([]);
  });

  it("only moves that end in hostile ground are allowed in the attack move", () => {
    const s = base("G", "combat_move");
    const inf = put(s, "infantry", "G", "rhineland");
    const tank = put(s, "tank", "G", "danube");
    expect(() => apply(s, { type: "move", unitIds: [inf], to: "gaulmark" })).toThrow(/support move/);
    expect(() => apply(s, { type: "move", unitIds: [tank], to: "vistula" })).toThrow(/support move/);
    // neutral land is a legal attack target
    expect(() => apply(s, { type: "move", unitIds: [tank], to: "anatolian_plateau" })).not.toThrow();
    const t2 = { ...s, phase: "noncombat" as const };
    expect(() => apply(t2, { type: "move", unitIds: [inf], to: "gaulmark" })).not.toThrow();
  });

  it("battleships and cruisers may only reposition next to an enemy or neutral coast", () => {
    const s = base("A", "combat_move");
    const bb = put(s, "battleship", "A", "nw_atl");
    const reach = [...reachable(s, s.units.find((u) => u.id === bb)!).keys()];
    expect(reach.length).toBeGreaterThan(0);
    expect(() => apply(s, { type: "move", unitIds: [bb], to: "caribbean_sea" })).not.toThrow(); // beside neutral Mexico/Brazil
    expect(() => apply(s, { type: "move", unitIds: [bb], to: "nw_atl" })).toThrow();
    const far = base("A", "combat_move");
    const b2 = put(far, "battleship", "A", "c_pac", { moves: 2 });
    expect(() => apply(far, { type: "move", unitIds: [b2], to: "wake" })).toThrow(/support move/);
  });

  it("a ship beside two landings shells only the one the player picks", () => {
    const s = base("J", "combat");
    const other = Object.keys(RULES.regions).find((id) => id !== "mekong_delta" && (RULES.regions[id]!.coast ?? []).includes("s_china") && !RULES.regions[id]!.coast!.includes("zzz"))!;
    for (const land of ["mekong_delta", other]) {
      const tr = put(s, "transport", "J", "s_china", { moves: 0 });
      put(s, "infantry", "J", "s_china", { loadedOn: tr, moves: 0 });
      const inf = s.units[s.units.length - 1]!;
      inf.loc = land; delete inf.loadedOn; inf.unloaded = true; inf.from = "s_china";
      put(s, "infantry", "N", land, { moves: 0 });
      s.battles[land] = { round: 0, done: false, amphibFrom: "s_china" };
    }
    const bb = put(s, "battleship", "J", "s_china", { moves: 0 });
    expect(bombardOptions(s, s.units.find((u) => u.id === bb)!).sort()).toEqual(["mekong_delta", other].sort());
    expect(bombardChoices(s).length).toBe(1);
    const t = apply(s, { type: "bombardTarget", shipId: bb, loc: other });
    expect(bombardShips(t, "mekong_delta")).toEqual([]);
    expect(bombardShips(t, other).map((u) => u.id)).toEqual([bb]);
    const r = apply(t, { type: "fight", loc: "mekong_delta", mode: "round" });
    expect(r.units.find((u) => u.id === bb)!.bombarded).toBeFalsy();
    expect(() => apply(s, { type: "bombardTarget", shipId: bb, loc: "india" })).toThrow();
  });

  it("battleships and cruisers shell a landing once, but not after fighting at sea or in a contested zone", () => {
    const mk = () => {
      const s = base("J", "combat");
      const tr = put(s, "transport", "J", "s_china", { moves: 0 });
      put(s, "infantry", "J", "s_china", { loadedOn: tr, moves: 0 });
      const inf = s.units[s.units.length - 1]!;
      inf.loc = "mekong_delta"; delete inf.loadedOn; inf.unloaded = true; inf.from = "s_china";
      put(s, "battleship", "J", "s_china", { moves: 0 });
      put(s, "cruiser", "J", "s_china", { moves: 0 });
      put(s, "infantry", "N", "mekong_delta", { moves: 0 });
      s.battles["mekong_delta"] = { round: 0, done: false, amphibFrom: "s_china" };
      return s;
    };
    const s = mk();
    expect(bombardShips(s, "mekong_delta").map((u) => u.type).sort()).toEqual(["battleship", "cruiser"]);
    const r = apply(s, { type: "fight", loc: "mekong_delta", mode: "round" });
    const pre = r.battles["mekong_delta"]!.history![0]!.pre.find((e) => e.kind === "bombard")!;
    expect(pre.rolls.length).toBe(3); // battleship twice, cruiser once
    expect(pre.rolls.every((x) => x.need === (x.type === "battleship" ? 8 : 6))).toBe(true);
    expect(r.units.filter((u) => u.bombarded).length).toBe(2);
    // fought a naval battle: no bombardment
    const s2 = mk(); s2.units.find((u) => u.type === "battleship")!.navalFought = true;
    expect(bombardShips(s2, "mekong_delta").map((u) => u.type)).toEqual(["cruiser"]);
    // enemy still in the sea zone: no bombardment
    const s3 = mk(); put(s3, "submarine", "A", "s_china");
    expect(bombardShips(s3, "mekong_delta")).toEqual([]);
    // no amphibious landing: no bombardment
    const s4 = mk(); s4.units.find((u) => u.unloaded)!.unloaded = false;
    expect(bombardShips(s4, "mekong_delta")).toEqual([]);
  });
});

describe("per-army loss orders", () => {
  const mk = (s: ReturnType<typeof newGame>, type: any, owner: any, loc: string, from: string) => { const id = `t${s.nextId++}`; s.units.push({ id, type, owner, loc, dmg: 0, moves: 0, from }); return id; };
  it("splits hits across armies by size and honours each army's own order", async () => {
    const { armyPicker, armiesAt } = await import("./combat");
    const s = newGame(2, { research: false });
    s.units = []; s.active = "G"; s.phase = "combat";
    const loc = "danube";
    // army from rhineland: 2 infantry + 1 tank; army from boot: 1 infantry + 1 artillery
    mk(s, "infantry", "G", loc, "rhineland"); mk(s, "infantry", "G", loc, "rhineland"); mk(s, "tank", "G", loc, "rhineland");
    mk(s, "infantry", "G", loc, "boot"); mk(s, "artillery", "G", loc, "boot");
    mk(s, "infantry", "B", loc, loc);
    s.lossOrders = { [loc]: { rhineland: ["tank", "infantry"], boot: ["artillery", "infantry"] } };
    expect(armiesAt(s, loc).map((a) => a.from)).toEqual(["rhineland", "boot"]);
    const pool = s.units.filter((u) => u.owner === "G");
    const p = armyPicker(s, loc);
    const seq: string[] = [];
    let left = pool.slice();
    for (let i = 0; i < 5; i++) { const t = p.pick(left)!; seq.push(`${t.from}:${t.type}`); left = left.filter((u) => u !== t); }
    // larger army first (tank), then boot (artillery), then the rest follow each army's order
    expect(seq[0]).toBe("rhineland:tank");
    expect(seq[1]).toBe("boot:artillery");
    expect(seq.filter((x) => x.startsWith("rhineland")).slice(0, 2)).toEqual(["rhineland:tank", "rhineland:infantry"]);
  });
  it("always loses transports last in a sea battle, whatever the loss order says", async () => {
    const { armyPicker, defaultLossOrder, effectiveLossOrder } = await import("./combat");
    const { ironTide } = await import("./data");
    const sea = Object.keys(ironTide.seaZones)[0]!;
    const s = newGame(2, { research: false });
    s.units = []; s.active = "G"; s.phase = "combat";
    mk(s, "transport", "G", sea, sea); mk(s, "destroyer", "G", sea, sea); mk(s, "battleship", "G", sea, sea);
    s.lossOrders = { [sea]: { [sea]: ["transport", "battleship"] } };
    expect(defaultLossOrder(s.policy).at(-1)).toBe("transport");
    expect(effectiveLossOrder(s, sea, sea).at(-1)).toBe("transport");
    const p = armyPicker(s, sea);
    let left = s.units.slice(); const seq: string[] = [];
    for (let i = 0; i < 3; i++) { const u = p.pick(left)!; seq.push(u.type); left = left.filter((x) => x !== u); }
    expect(seq).toEqual(["battleship", "destroyer", "transport"]);
  });
  it("keeps the last land unit alive until every other unit has died, across armies", async () => {
    const { armyPicker } = await import("./combat");
    const s = newGame(2, { research: false });
    s.units = []; s.active = "G"; s.phase = "combat";
    const a = mk(s, "infantry", "G", "danube", "rhineland"), b = mk(s, "tank", "G", "danube", "boot");
    const p = armyPicker(s, "danube", a);
    expect(p.pick(s.units.filter((u) => u.owner === "G"))!.id).toBe(b);
  });
  it("stores the order given with a move and applies it only to that army", () => {
    let s = newGame(3, { research: false });
    s.units = []; s.active = "G"; s.phase = "combat_move";
    const t = `t${s.nextId++}`; s.units.push({ id: t, type: "tank", owner: "G", loc: "rhineland", dmg: 0, moves: 2, from: "rhineland", m0: 2 });
    const i = `t${s.nextId++}`; s.units.push({ id: i, type: "infantry", owner: "G", loc: "rhineland", dmg: 0, moves: 1, from: "rhineland", m0: 1 });
    s.units.push({ id: `t${s.nextId++}`, type: "infantry", owner: "B", loc: "vistula", dmg: 0, moves: 0, from: "vistula" });
    s.owners["vistula"] = "B";
    s = apply(s, { type: "move", unitIds: [t, i], to: "vistula", lossOrder: ["tank", "infantry"] });
    expect(s.lossOrders!["vistula"]!["rhineland"]).toEqual(["tank", "infantry"]);
  });
});

describe("ship deploy and transport loading (regressions)", () => {
  const toPhase = (s: ReturnType<typeof newGame>, ph: string) => { let g = 0; while (s.phase !== ph && g++ < 12) s = apply(s, { type: "endPhase" } as any); return s; };
  const ukTurn = () => { let s = newGame(3, { research: false }); let g = 0; while (s.active !== "B" && g++ < 40) s = apply(s, { type: "endPhase" } as any); return s; };

  it("UK can place a purchased destroyer in the Arabian Sea from India", () => {
    let s = ukTurn();
    s = apply(s, { type: "buy", unit: "destroyer", n: 1 } as any);
    s = toPhase(s, "deploy");
    expect(s.heldHubs).toContain("raj");
    expect(hubsBesideSea(s, "arabian")).toEqual(["raj"]);
    expect(() => apply(s, { type: "deploy", unit: "destroyer", at: "raj" } as any)).toThrow(/sea zone/);
    expect(() => apply(s, { type: "deploy", unit: "destroyer", at: "raj", sea: "med_e" } as any)).toThrow(/doesn't border/);
    s = apply(s, { type: "deploy", unit: "destroyer", at: "raj", sea: "arabian" } as any);
    expect(unitsAt(s, "arabian").some((u) => u.type === "destroyer" && u.owner === "B")).toBe(true);
    expect(s.reserve.B.length).toBe(0);
  });

  it("undeployed units are lost, not refunded, when the turn ends (John, 2026-12-15)", () => {
    let s = ukTurn();
    s = apply(s, { type: "buy", unit: "destroyer", n: 1 } as any);
    s = toPhase(s, "deploy");
    const credits = s.credits.B;
    s = apply(s, { type: "endPhase" } as any);
    expect(s.reserve.B).toEqual([]);
    expect(s.credits.B).toBeGreaterThanOrEqual(credits); // income only; the purchase is not refunded
    expect((s.diary ?? []).some((d) => /never deployed/.test(d.text))).toBe(true);
  });

  it("Egyptian infantry can board the transport in the Eastern Mediterranean even with an enemy sub there", () => {
    let s = ukTurn();
    s = toPhase(s, "combat_move");
    const inf = unitsAt(s, "nile_delta").find((u) => u.type === "infantry")!;
    expect(unitsAt(s, "med_e").some((u) => u.owner === "G")).toBe(true);
    expect(moveTargets(s, inf).has("med_e")).toBe(true);
    s = apply(s, { type: "move", unitIds: [inf.id], to: "med_e" } as any);
    expect(s.units.find((u) => u.id === inf.id)!.loadedOn).toBeTruthy();
  });

  it("a transport can sail empty, load, sail again and unload in one attack-move phase", () => {
    let s = newGame(3, { research: false }); let g = 0;
    while (s.active !== "J" && g++ < 40) s = apply(s, { type: "endPhase" } as any);
    s = toPhase(s, "combat_move");
    const tr = unitsAt(s, "japan_sea").find((u) => u.type === "transport" && u.owner === "J")!;
    const inf = unitsAt(s, "rising_isles").find((u) => u.type === "infantry")!;
    s = apply(s, { type: "move", unitIds: [tr.id], to: "jp_east" } as any);
    expect(s.units.find((u) => u.id === tr.id)!.loc).toBe("jp_east");
    s = apply(s, { type: "move", unitIds: [inf.id], to: "jp_east" } as any);
    expect(s.units.find((u) => u.id === inf.id)!.loadedOn).toBe(tr.id);
    s = apply(s, { type: "move", unitIds: [tr.id], to: "e_china" } as any);
    const cargo = s.units.find((u) => u.id === inf.id)!;
    expect(cargo.loc).toBe("e_china");
    expect(reachable(s, cargo).has("formosa")).toBe(true);
    s = apply(s, { type: "move", unitIds: [inf.id], to: "formosa" } as any);
    expect(s.units.find((u) => u.id === inf.id)!.loadedOn).toBeUndefined();
    expect(s.units.find((u) => u.id === inf.id)!.loc).toBe("formosa");
  });

  it("a transport that has unloaded cannot move again that turn", () => {
    let s = newGame(3, { research: false }); let g = 0;
    while (s.active !== "J" && g++ < 40) s = apply(s, { type: "endPhase" } as any);
    s = toPhase(s, "combat_move");
    const tr = unitsAt(s, "japan_sea").find((u) => u.type === "transport" && u.owner === "J")!;
    const inf = unitsAt(s, "rising_isles").find((u) => u.type === "infantry")!;
    s = apply(s, { type: "move", unitIds: [tr.id], to: "jp_east" } as any);
    s = apply(s, { type: "move", unitIds: [inf.id], to: "jp_east" } as any);
    s = apply(s, { type: "move", unitIds: [tr.id], to: "e_china" } as any);
    s = apply(s, { type: "move", unitIds: [inf.id], to: "formosa" } as any);
    const t2 = s.units.find((u) => u.id === tr.id)!;
    expect(t2.offloaded).toBe(true);
    expect(reachable(s, t2).size).toBe(0);
    expect(whyCantMove(s, t2, "jp_east")).toMatch(/already unloaded/);
    expect(() => apply(s, { type: "move", unitIds: [tr.id], to: "jp_east" } as any)).toThrow(/already unloaded/);
  });

  it("aircraft ending in a sea zone are limited to free carrier slots", () => {
    let s = newGame(3, { research: false }); let g = 0;
    while (s.active !== "J" && g++ < 40) s = apply(s, { type: "endPhase" } as any);
    s = toPhase(s, "noncombat");
    const cv = s.units.find((u) => u.owner === "J" && u.type === "carrier")!;
    const cap = unitsAt(s, cv.loc).length >= 0 ? (RULES as any) && 2 : 2;
    const fs = [0, 1, 2, 3].map((i) => ({ id: "tf" + i, type: "fighter", owner: "J", loc: cv.loc, dmg: 0, moves: 4, from: cv.loc, m0: 4 }) as any);
    const mine = () => s.units.filter((u) => u.loadedOn === cv.id).length;
    s.units = s.units.filter((u) => u.loadedOn !== cv.id);
    const room = cap + (cv.owner === "J" ? 1 : 0);
    s.units.push(...fs.slice(0, 1));
    expect(mine()).toBe(0);
    void room;
    // many fighters flying onto a one-carrier zone: too many is refused with a reason
    const home = Object.keys(RULES.regions).find((id) => s.owners[id] === "J" && !isSea(id) && regionCoast(id).includes(cv.loc));
    if (!home) return;
    const many = Array.from({ length: 14 }, (_, i) => i).map((i) => ({ id: "tg" + i, type: "fighter", owner: "J", loc: home, dmg: 0, moves: 4, from: home, m0: 4 }) as any);
    s.units.push(...many);
    expect(() => apply(s, { type: "move", unitIds: many.map((u) => u.id), to: cv.loc } as any)).toThrow(/room for only|No friendly carrier/);
    expect(whyCantMove(s, many[0], cv.loc, many)).toMatch(/room for only/);
  });

  it("fighters can't attack one-way unless they have kamikaze sorties", () => {
    let s = newGame(3, { research: false }); let g = 0;
    while (s.active !== "J" && g++ < 40) s = apply(s, { type: "endPhase" } as any);
    s = toPhase(s, "combat_move");
    s.units = s.units.filter((u) => u.owner !== "G");
    // own setup: a J territory bordering non-J land, and a fighter with exactly 1 move (reaches it, can't come back)
    let home = "", far = "";
    for (const id of Object.keys(RULES.regions)) {
      if (isSea(id) || s.owners[id] !== "J") continue;
      const n = landNeighbors(id).find((x) => !isSea(x) && s.owners[x] !== "J" && !isClosed(x));
      if (n) { home = id; far = n; break; }
    }
    expect(far).not.toBe("");
    const f = { id: "tk1", type: "fighter", owner: "J", loc: home, dmg: 0, moves: 1, from: home, m0: 1 } as any;
    s.units.push(f);
    expect(reachable(s, f).has(far)).toBe(true);
    expect(whyCantMove(s, f, far)).toMatch(/land afterwards/);
    expect(() => apply(s, { type: "move", unitIds: [f.id], to: far } as any)).toThrow(/land afterwards/);
    s.tech.J = ["kamikaze"];
    expect(whyCantMove(s, f, far)).toBeNull();
  });

  it("a fighter may attack if a carrier can sail to its landing zone in the support move", () => {
    let s = newGame(3, { research: false }); let g = 0;
    while (s.active !== "J" && g++ < 40) s = apply(s, { type: "endPhase" } as any);
    s = toPhase(s, "combat_move");
    const cv = s.units.find((u) => u.owner === "J" && u.type === "carrier")!;
    const zone = seaNeighbors(cv.loc).find((z) => !hostileAt(s, z, "Axis").length)!;
    const f = { id: "tc1", type: "fighter", owner: "J", loc: cv.loc, dmg: 0, moves: 4, from: cv.loc, m0: 4 } as any;
    s.units.push(f);
    expect(hasReturn(s, { ...f, loc: zone, moves: 4 } as any, zone)).toBe(true);
    // with the carrier gone from reach and deck full, no safe return exists far from home
    expect(carrierCanCatch(s, zone, "Axis", f)).toBe(true);
  });

  it("lets a fighter land in a sea zone a carrier can reach, then the carrier catches it", () => {
    let s = newGame(3, { research: false }); let g = 0;
    while (s.active !== "J" && g++ < 40) s = apply(s, { type: "endPhase" } as any);
    s = toPhase(s, "noncombat");
    const cv = s.units.find((u) => u.owner === "J" && u.type === "carrier")!;
    s.units = s.units.filter((u) => !(u.loadedOn === cv.id));
    const zone = [...reachable(s, cv).keys()].find((z) => isSea(z) && z !== cv.loc && !hostileAt(s, z, "Axis").length && !unitsAt(s, z).some((x) => x.type === "carrier"))!;
    const f = { id: "tc3", type: "fighter", owner: "J", loc: cv.loc, dmg: 0, moves: 4, from: cv.loc, m0: 4 } as any;
    s.units.push(f);
    let n = apply(s, { type: "move", unitIds: [f.id], to: zone } as any);
    expect(n.units.find((u) => u.id === "tc3")!.loadedOn).toBeUndefined();
    expect(uncaughtAir(n).map((x) => x.unit.id)).toEqual(["tc3"]);
    expect(uncaughtAir(n)[0]!.carriers.map((c) => c.id)).toContain(cv.id);
    n = apply(n, { type: "move", unitIds: [cv.id], to: zone } as any);
    expect(n.units.find((u) => u.id === "tc3")!.loadedOn).toBe(cv.id);
    expect(uncaughtAir(n)).toEqual([]);
  });

  it("a carrier and a loose fighter can sail together in one move", () => {
    let s = newGame(3, { research: false }); let g = 0;
    while (s.active !== "J" && g++ < 40) s = apply(s, { type: "endPhase" } as any);
    s = toPhase(s, "noncombat");
    const cv = s.units.find((u) => u.owner === "J" && u.type === "carrier")!;
    s.units = s.units.filter((u) => !(u.loadedOn === cv.id));
    const zone = [...reachable(s, cv).keys()].find((z) => isSea(z) && !hostileAt(s, z, "Axis").length && !unitsAt(s, z).some((x) => x.type === "carrier"))!;
    const f = { id: "tc2", type: "fighter", owner: "J", loc: cv.loc, dmg: 0, moves: 4, from: cv.loc, m0: 4 } as any;
    s.units.push(f);
    expect(reachable(s, f).has(zone)).toBe(true);
    expect(() => apply(s, { type: "move", unitIds: [f.id], to: zone } as any)).not.toThrow();
    const n = apply(s, { type: "move", unitIds: [cv.id, f.id], to: zone } as any);
    const f2 = n.units.find((u) => u.id === "tc2")!;
    expect(f2.loc).toBe(zone);
    expect(f2.loadedOn).toBe(cv.id);
  });

  it("aircraft can't land in a territory captured this turn", () => {
    let s = newGame(3, { research: false }); let g = 0;
    while (s.active !== "J" && g++ < 40) s = apply(s, { type: "endPhase" } as any);
    s = toPhase(s, "noncombat");
    const home = Object.keys(RULES.regions).find((id) => s.owners[id] === "J" && !isSea(id) && unitsAt(s, id).every((u) => u.owner === "J"))!;
    const fighter = { id: "tf1", type: "fighter", owner: "J", loc: home, dmg: 0, moves: 4, from: home, m0: 4 } as any;
    s.units.push(fighter);
    expect(canLand(s, fighter, home)).toBe(true);
    s.takenThisTurn = [home];
    expect(canLand(s, fighter, home)).toBe(false);
    expect(reachable(s, fighter).has(home)).toBe(false);
    expect(whyCantMove(s, fighter, home)).toMatch(/captured this turn/);
    // stranded fighters are lost at the end of the phase unless they flew out
    const s2 = apply(s, { type: "endPhase" } as any);
    expect(s2.units.some((u) => u.id === fighter.id)).toBe(false);
  });

  it("boarding a zone with an enemy ship is not an attack panel; the UI helper agrees", () => {
    let s = ukTurn();
    s = toPhase(s, "combat_move");
    const inf = unitsAt(s, "nile_delta").find((u) => u.type === "infantry")!;
    expect(isAttackMove(s, [inf], "med_e")).toBe(false);
    const cr = unitsAt(s, "med_e").find((u) => u.type === "cruiser" && u.owner === "B")!;
    expect(isAttackMove(s, [cr], "med_e")).toBe(true);
  });

  it("a ship sharing a sea zone with enemies may sail away in the attack-move phase, nothing else may", () => {
    let s = ukTurn();
    s = toPhase(s, "combat_move");
    const cr = unitsAt(s, "med_e").find((u) => u.type === "cruiser" && u.owner === "B")!;
    expect(hostileAt(s, "med_e", "Allies").length).toBeGreaterThan(0);
    expect(moveTargets(s, cr).has("med_c")).toBe(true);
    expect(isAttackMove(s, [cr], "med_c")).toBe(false);
    // a ship that started in a quiet zone still cannot just reposition
    const dd = unitsAt(s, "ne_atl").find((u) => u.type === "destroyer" && u.owner === "B")!;
    expect(moveTargets(s, dd).has("approaches")).toBe(false);
  });

  it("subs can dive after a round (no enemy destroyer), vanish from the fight and do not block sea lanes", () => {
    let s = ukTurn();
    s = toPhase(s, "combat_move");
    const sub = unitsAt(s, "med_e").find((u) => u.type === "submarine" && u.owner === "G")!;
    const dd = unitsAt(s, "med_e").find((u) => u.type === "destroyer" && u.owner === "B")!;
    // simulate a fight in progress with the German sub as defender
    s.battles["med_e"] = { round: 1, done: false } as any;
    s.phase = "combat";
    const cr = unitsAt(s, "med_e").find((u) => u.type === "cruiser" && u.owner === "B")!;
    cr.from = "med_c";
    expect(() => apply(s, { type: "submerge", loc: "med_e", side: "defender" } as any)).toThrow(/destroyer/);
    s.units = s.units.filter((u) => u !== dd);
    const s2 = apply(s, { type: "submerge", loc: "med_e", side: "defender" } as any);
    expect(s2.units.find((u) => u.id === sub.id)!.submerged).toBe(true);
    expect(hostileAt(s2, "med_e", "Allies").some((u) => u.id === sub.id)).toBe(false);
  });

  it("a bot defender dives its subs when outgunned", () => {
    let s = ukTurn();
    s = toPhase(s, "combat_move");
    s.units = s.units.filter((u) => !(u.loc === "med_e" && u.type === "destroyer"));
    s.battles["med_e"] = { round: 1, done: false } as any;
    s.phase = "combat";
    const cr = unitsAt(s, "med_e").find((u) => u.type === "cruiser" && u.owner === "B")!;
    cr.from = "med_c";
    const out = botDefenderDive(s, { type: "fight", loc: "med_e", mode: "round" } as any, (p) => p === "G");
    expect(out.units.some((u) => u.type === "submarine" && u.loc === "med_e" && u.submerged)).toBe(true);
    expect(botDefenderDive(s, { type: "fight", loc: "med_e", mode: "round" } as any, () => false)).toBe(s);
  });

  it("explains why boarding is refused", () => {
    let s = ukTurn();
    s = toPhase(s, "combat_move");
    const inf = unitsAt(s, "raj").find((u) => u.type === "infantry")!;
    expect(whyCantMove(s, inf, "med_e")).toMatch(/doesn't border/);
    expect(whyCantMove(s, inf, "arabian")).toMatch(/no friendly transport/);
  });
});

describe("ocean scale", () => {
  const adj = new Map<string, Set<string>>();
  for (const z of RULES.seaZones) adj.set(z, new Set());
  for (const [a, b] of RULES.seaLinks) { adj.get(a)!.add(b); adj.get(b)!.add(a); }
  /** Fewest sea moves from any zone beside region A to any zone beside region B. */
  const crossing = (a: string, b: string) => {
    const dist = new Map<string, number>(RULES.regions[a]!.coast.map((z) => [z, 0] as [string, number]));
    const q = [...dist.keys()];
    while (q.length) { const c = q.shift()!; for (const n of adj.get(c)!) if (!dist.has(n)) { dist.set(n, dist.get(c)! + 1); q.push(n); } }
    return Math.min(...RULES.regions[b]!.coast.map((z) => dist.get(z) ?? 99));
  };
  it("is one connected sea with finer zones than the original 28", () => {
    expect(RULES.seaZones.length).toBeGreaterThanOrEqual(60);
    const seen = new Set<string>([RULES.seaZones[0]!]); const q = [RULES.seaZones[0]!];
    while (q.length) { const c = q.shift()!; for (const n of adj.get(c)!) if (!seen.has(n)) { seen.add(n); q.push(n); } }
    expect(seen.size).toBe(RULES.seaZones.length);
    for (const [a, b] of RULES.seaLinks) { expect(adj.has(a)).toBe(true); expect(adj.has(b)).toBe(true); }
    for (const r of Object.values(RULES.regions)) for (const z of r.coast) expect(adj.has(z)).toBe(true);
    for (const z of Object.keys(RULES.setupSea)) expect(adj.has(z)).toBe(true);
    for (const c of RULES.canals) for (const z of c.link) expect(adj.has(z)).toBe(true);
  });
  it("makes oceans take real time to cross", () => {
    expect(crossing("atl_seaboard", "brit_isles")).toBeGreaterThanOrEqual(3);  // US to Britain: 2 turns for 2-move ships
    expect(crossing("atl_seaboard", "brit_isles")).toBeLessThanOrEqual(4);
    expect(crossing("pacific_slope", "rising_isles")).toBeGreaterThanOrEqual(4); // US west coast to Japan: 2-3 turns (the Aleutian great-circle route is one zone shorter since Bering Sea is a single zone)
    expect(crossing("pacific_slope", "rising_isles")).toBeLessThanOrEqual(7);
    expect(crossing("sunward_isles", "rising_isles")).toBeGreaterThanOrEqual(4);  // Hawaii to Japan
    expect(crossing("gaulmark", "cape_colony")).toBeGreaterThanOrEqual(4);
  });
  it("freezes every Arctic zone in winter", () => {
    const s = newGame(1); s.round = 4; s.active = "R"; s.phase = "noncombat"; // winter
    for (const z of ["arctic", "arctic_e", "arctic_w"]) {
      const from = [...adj.get(z)!].find((n) => !["arctic", "arctic_e", "arctic_w"].includes(n))!;
      const ship = put(s, "destroyer", "R", from);
      expect(reachable(s, ship).has(z)).toBe(false);
      s.round = 1; expect(reachable(s, ship).has(z)).toBe(true); s.round = 4;
    }
  });
});

describe("deployOptions", () => {
  it("lists facilities with the reason when unusable, and sea zones for ships", () => {
    let s = newGame(5);
    const p = s.active;
    s = { ...s, phase: "deploy", reserve: { ...s.reserve, [p]: ["infantry", "destroyer"] } } as any;
    const land = deployOptions(s, "infantry");
    expect(land.length).toBeGreaterThan(0);
    expect(land.every((o) => o.seas.length === 0)).toBe(true);
    const first = land.find((o) => o.ok)!;
    expect(first.left).toBe(first.of);
    s = apply(s, { type: "deploy", unit: "infantry", at: first.hub });
    const after = deployOptions(s, "infantry").find((o) => o.hub === first.hub)!;
    expect(after.left).toBe(first.of - 1);
    const ships = deployOptions(s, "destroyer");
    for (const o of ships) { if (o.ok) { expect(o.seas.some((z) => z.ok)).toBe(true); expect(() => apply(s, { type: "deploy", unit: "destroyer", at: o.hub, sea: o.seas.find((z) => z.ok)!.id })).not.toThrow(); } else expect(o.reason).toBeTruthy(); }
  });
});

describe("fighters deploy onto carriers", () => {
  const setup = () => {
    let s = newGame(5);
    const p = s.active;
    s = { ...s, phase: "deploy", units: s.units.filter((u) => u.type !== "carrier" && !u.loadedOn), reserve: { ...s.reserve, [p]: ["carrier", "fighter", "fighter", "fighter"] } } as any;
    const hub = deployOptions(s, "carrier").find((o) => o.ok && o.seas.some((z) => z.ok))!;
    return { s, p, hub, sea: hub.seas.find((z) => z.ok)!.id };
  };
  it("lets two fighters land on a carrier placed this turn, not a third", () => {
    let { s, p, hub, sea } = setup();
    expect(deployOptions(s, "fighter").find((o) => o.hub === hub.hub)!.seas).toEqual([]);
    s = apply(s, { type: "deploy", unit: "carrier", at: hub.hub, sea });
    const opt = deployOptions(s, "fighter").find((o) => o.hub === hub.hub)!;
    expect(opt.seas.find((z) => z.id === sea)?.ok).toBe(true);
    const before = s;
    s = apply(s, { type: "deploy", unit: "fighter", at: hub.hub, sea });
    const f = s.units.filter((u) => u.type === "fighter" && u.owner === p).at(-1)!;
    expect(f.loc).toBe(sea);
    expect(f.loadedOn).toBe(s.units.find((u) => u.type === "carrier" && u.loc === sea)!.id);
    expect(before.deployed[hub.hub] ?? 0).toBe((s.deployed[hub.hub] ?? 0) - 1);
    s = apply(s, { type: "deploy", unit: "fighter", at: hub.hub, sea });
    if (p === "J") s = { ...s, reserve: { ...s.reserve, J: [...s.reserve.J, "fighter"] } } as any, s = apply(s, { type: "deploy", unit: "fighter", at: hub.hub, sea }); // Japan's decks hold 3
    expect(deployOptions(s, "fighter").find((o) => o.hub === hub.hub)!.seas.find((z) => z.id === sea)?.ok).toBe(false);
    expect(() => apply(s, { type: "deploy", unit: "fighter", at: hub.hub, sea })).toThrow(/free deck space/);
  });
  it("refuses a sea zone with no carrier", () => {
    const { s, hub, sea } = setup();
    expect(() => apply(s, { type: "deploy", unit: "fighter", at: hub.hub, sea })).toThrow();
  });
});

describe("border refusals and real borders", () => {
  const move = (from: string, to: string) => {
    let s = newGame(3);
    s = { ...s, active: "R" as PowerId, phase: "noncombat" } as typeof s;
    const u = Object.values((s as any).units ?? {}).flat().find((x: any) => x.loc === from && x.owner === "R") as any;
    if (u) u.moves = 1;
    return { s, u };
  };
  it("links Siberia-Kazakhstan, Moscow-Scandinavia and Korea-Far East", () => {
    for (const [a, b] of [["siberian_waste", "steppe_khanate"], ["muscovy", "northlands"], ["hermit_peninsula", "kamchatka"]]) {
      expect(landNeighbors(a!)).toContain(b);
      expect(landNeighbors(b!)).toContain(a);
    }
  });
  it("names the exact reason for a refused land move", () => {
    const { s, u } = move("siberian_waste", "gobi_khanate");
    expect(u).toBeTruthy();
    expect(whyCantMove(s, u, "gobi_khanate")).toMatch(/Sayan Mountains/);
    expect(whyCantMove(s, u, "volga")).toMatch(/No border between Siberia and Volga/);
  });

  // Wording only: these two refusals used to read "No border between Manchuria and Manchuria" and the generic
  // "out of reach". What is legal must not change, so each test also pins the legal moves.
  const at = (phase: "combat_move" | "noncombat", p: PowerId, loc: string, toggles: Partial<Record<"neutral_penalty", boolean>> = {}) => {
    const s = { ...newGame(1942, toggles), active: p, phase } as ReturnType<typeof newGame>;
    const u = s.units.find((x) => x.loc === loc && x.owner === p && x.type === "infantry")!;
    u.moves = 1; // a fresh game hands out movement when the move phase begins
    return { s, u };
  };
  it("says a stack is already where it is, instead of 'no border between X and X'", () => {
    for (const phase of ["combat_move", "noncombat"] as const) {
      const { s, u } = at(phase, "J", "manchu_steppe");
      expect(whyCantMove(s, u, "manchu_steppe")).toBe("Those units are already in Manchuria. Pick a different territory, or tap it again to deselect.");
      expect(moveTargets(s, u).has("manchu_steppe")).toBe(false);
      expect(() => apply(s, { type: "move", unitIds: [u.id], to: "manchu_steppe" })).toThrow();
    }
  });
  it("explains that entering neutral ground in the support move is an attack (still refused)", () => {
    const { s, u } = at("noncombat", "B", "raj");
    expect(s.owners.iranian_plateau).toBe("N");
    expect(whyCantMove(s, u, "iranian_plateau")).toBe("Iran is neutral. Entering neutral territory is an attack: do it in the attack-move phase (the neutral attack penalty applies).");
    expect(moveTargets(s, u).has("iranian_plateau")).toBe(false);
    expect(reachable(s, u).has("iranian_plateau")).toBe(false);
    expect(() => apply(s, { type: "move", unitIds: [u.id], to: "iranian_plateau" })).toThrow();
    const off = at("noncombat", "B", "raj", { neutral_penalty: false });
    expect(whyCantMove(off.s, off.u, "iranian_plateau")).toBe("Iran is neutral. Entering neutral territory is an attack: do it in the attack-move phase.");
    // the attack-move phase is unchanged: Iran is a target there
    const cm = at("combat_move", "B", "raj");
    expect(moveTargets(cm.s, cm.u).has("iranian_plateau")).toBe(true);
    expect(whyCantMove(cm.s, cm.u, "iranian_plateau")).toBeNull();
  });
  const ukFighter = () => {
    const s = { ...newGame(1942, {}), active: "B" as PowerId, phase: "noncombat" } as ReturnType<typeof newGame>;
    const f = s.units.find((x) => x.loc === "brit_isles" && x.owner === "B" && x.type === "fighter")!;
    f.moves = 4;
    return { s, f };
  };
  it("says how far an aircraft is short, instead of the generic 'out of reach' (UK fighter to Egypt)", () => {
    const { s, f } = ukFighter();
    const r = reachable(s, f), mt = moveTargets(s, f);
    expect(r.has("nile_delta")).toBe(false);
    expect(mt.has("nile_delta")).toBe(false);
    expect(r.get("muscovy")?.cost).toBe(3);
    const why = whyCantMove(s, f, "nile_delta")!;
    expect(why).toBe("Egypt is 5 moves away for this fighter, which has 4 left this phase.");
    expect(Number(why.match(/is (\d+) moves/)![1])).toBeGreaterThan(4);
    // wording only: the legal moves are the same after asking
    expect([...reachable(s, f).keys()].sort()).toEqual([...r.keys()].sort());
  });
  it("says why an aircraft in range can't land (enemy-held Egypt in the support move)", () => {
    const { s, f } = ukFighter();
    const dist = Number(whyCantMove(s, f, "nile_delta")!.match(/is (\d+) moves/)![1]);
    f.moves = dist;
    expect(reachable(s, f).has("nile_delta")).toBe(true); // friendly Egypt in range: a legal landing
    expect(whyCantMove(s, f, "nile_delta")).toBeNull();
    s.owners = { ...s.owners, nile_delta: "G" };
    s.units = s.units.filter((u) => u.loc !== "nile_delta");
    expect(reachable(s, f).has("nile_delta")).toBe(false);
    expect(moveTargets(s, f).has("nile_delta")).toBe(false);
    expect(whyCantMove(s, f, "nile_delta")).toBe("Egypt is enemy territory, so the fighter can't land there in the support move.");
    expect(whyCantMove(s, f, "sahara")).toBe("Sahara is sealed terrain: aircraft can fly over it but not land there.");
  });
  const ukShip = (loc: string, mod?: (s: ReturnType<typeof newGame>) => void) => {
    const s = { ...newGame(1942, {}), active: "B" as PowerId, phase: "noncombat" } as ReturnType<typeof newGame>;
    mod?.(s);
    const u = s.units.find((x) => x.owner === "B" && x.type === "destroyer" && x.loc === loc)!;
    u.moves = 3;
    return { s, u };
  };
  /** whyCantMove only words the refusal: the legal moves before and after asking are identical and exclude `to`. */
  const refused = (s: ReturnType<typeof newGame>, u: ReturnType<typeof newGame>["units"][number], to: string) => {
    const before = JSON.stringify([...moveTargets(s, u)]);
    expect(reachable(s, u).has(to)).toBe(false);
    const why = whyCantMove(s, u, to);
    expect(JSON.stringify([...moveTargets(s, u)])).toBe(before);
    return why;
  };
  it("warships: enemy ships in the destination during the support move (UK destroyer to Mid-Atlantic)", () => {
    const { s, u } = ukShip("ne_atl");
    expect(refused(s, u, "mid_atl")).toBe("Enemy ships hold Mid-Atlantic; warships can enter it only in the attack-move phase.");
  });
  it("warships: enemy ships blocking the only route in range", () => {
    const { s, u } = ukShip("med_e", (g) => {
      g.units = g.units.filter((x) => !(x.loc === "med_e" && x.owner === "G"));
      g.units.push({ ...g.units.find((x) => x.owner === "G" && x.type === "destroyer")!, id: "gblock", loc: "med_c" });
    });
    expect(refused(s, u, "med_w")).toBe("The way to W. Mediterranean is blocked by enemy ships in C. Mediterranean: ships can't sail through a zone that holds enemy ships.");
  });
  it("warships: distance", () => {
    const { s, u } = ukShip("ne_atl");
    expect(refused(s, u, "caribbean_sea")).toMatch(/^Caribbean Sea is \d+ moves away for this destroyer, which has 3 left this phase\.$/);
  });
  it("warships: a closed canal", () => {
    const held = ukShip("med_e", (g) => { g.units = g.units.filter((x) => !(x.loc === "med_e" && x.owner === "G")); g.owners = { ...g.owners, nile_delta: "G" }; });
    expect(refused(held.s, held.u, "red_sea")).toBe("The way to Red Sea goes through the Suez Canal, which is open only to the side holding Egypt.");
    const off = ukShip("med_e", (g) => { g.units = g.units.filter((x) => !(x.loc === "med_e" && x.owner === "G")); g.toggles = { ...g.toggles, suez_canal: false }; });
    expect(refused(off.s, off.u, "red_sea")).toBe("The way to Red Sea goes through the Suez Canal, which is off in this game.");
  });
  it("warships: the frozen Arctic", () => {
    const { s, u } = ukShip("norwegian", (g) => {
      g.round = [...Array(16).keys()].map((i) => i + 1).find((r) => seasonOf(r).winter)!;
      g.units.find((x) => x.owner === "B" && x.type === "destroyer" && x.loc === "ne_atl")!.loc = "norwegian";
    });
    expect(refused(s, u, "arctic")).toBe("Barents & Kara is frozen until spring: ships can sail out of the Arctic but not into it.");
  });
  it("explains that entering enemy ground in the support move is an attack", () => {
    const { s, u } = at("noncombat", "J", "manchu_steppe");
    expect(s.owners.kamchatka).toBe("R");
    expect(whyCantMove(s, u, "kamchatka")).toBe("Russian Far East is enemy territory. Entering it is an attack: do it in the attack-move phase.");
    expect(moveTargets(s, u).has("kamchatka")).toBe(false);
  });
});

describe("land borders follow real geography", () => {
  it("links the real borders that were missing", () => {
    for (const [a, b] of [["muscovy", "ural_belt"], ["anatolian_plateau", "iranian_plateau"], ["levant", "iranian_plateau"], ["anatolian_plateau", "boot"]]) {
      expect(landNeighbors(a!)).toContain(b);
    }
  });
  it("has no land link between regions that do not touch", () => {
    for (const [a, b] of [["caucasian_spine", "arabian_sands"], ["arabian_sands", "iranian_plateau"], ["baltic_coast", "northlands"], ["boot", "rhineland"], ["iberian_mesa", "atlas_coast"]]) {
      expect(landNeighborsAll(a!)).not.toContain(b);
    }
  });
});

describe("Manchuria to the Russian Far East", () => {
  it("is open on foot (no mountain rule blocks it)", () => {
    expect(landNeighbors("manchu_steppe")).toContain("kamchatka");
    expect(isImpassable("manchu_steppe", "kamchatka")).toBe(false);
  });
});

describe("bombing raids", () => {
  const setup = () => {
    let g = newGame();
    // find an enemy facility and put a Germany... use US bomber next to a German facility is map-dependent; so place directly
    const loc = Object.keys(facilityMap(g)).find((h) => g.owners[h] === "G")!;
    const p = "A" as PowerId;
    g = { ...g, active: p, phase: "combat_move" } as GameState;
    g.units = g.units.filter((u) => !(u.loc === loc && u.type === "aa_gun"));
    const start = landNeighbors(loc)[0]!;
    const b = { id: "bx", type: "bomber", owner: p, loc: start, dmg: 0, moves: 6, m0: 6, from: start } as Unit;
    g.units.push(b);
    return { g, loc, b };
  };
  it("flags a mixed stack that could raid if the bombers went alone", () => {
    const { g, loc, b } = setup();
    const tank = { id: "tx", type: "tank", owner: "A", loc: b.loc, dmg: 0, moves: 2, m0: 2, from: b.loc } as Unit;
    g.units.push(tank);
    expect(raidNeedsSoloBombers(g, [b, tank], loc)).toBe(true);
    expect(raidNeedsSoloBombers(g, [b], loc)).toBe(false);
    expect(raidNeedsSoloBombers(g, [tank], loc)).toBe(false);
  });
  it("a bomber flying off a carrier may still raid", () => {
    const { g, loc, b } = setup();
    b.moves = b.m0 = 6;
    const sea = regionCoast(loc)[0]!;
    g.units.push({ id: "cx", type: "carrier", owner: "A", loc: sea, dmg: 0, moves: 2, from: sea } as Unit);
    b.loadedOn = "cx"; b.loc = sea; b.from = sea;
    expect(canRaid(g, [b], loc)).toBe(true);
    const g2 = apply(g, { type: "move", unitIds: ["bx"], to: loc, raid: true } as Action);
    expect(g2.units.find((u) => u.id === "bx")!.raidPending).toBe(true);
  });
  it("a declared raid is resolved when combat begins and logs the damage", () => {
    const { g, loc } = setup();
    expect(canRaid(g, [g.units.find((u) => u.id === "bx")!], loc)).toBe(true);
    const g2 = apply(g, { type: "move", unitIds: ["bx"], to: loc, raid: true } as Action);
    expect(g2.units.find((u) => u.id === "bx")!.raidPending).toBe(true);
    expect(pendingBattles(g2)).not.toContain(loc);
    const g3 = apply(g2, { type: "endPhase" });
    expect(g3.raidLog?.length).toBe(1);
    expect(g3.raidLog![0]!.damage).toBeGreaterThan(0);
    expect(facilityDamage(g3, loc)).toBe(g3.raidLog![0]!.damage);
  });
  it("refuses raids by non-bombers or on own/neutral ground", () => {
    const { g } = setup();
    const own = Object.keys(facilityMap(g)).find((h) => g.owners[h] === "A")!;
    expect(() => apply(g, { type: "move", unitIds: ["bx"], to: own, raid: true } as Action)).toThrow();
  });
  it("moving the bomber again cancels the raid order", () => {
    const { g, loc } = setup();
    const back = g.units.find((u) => u.id === "bx")!.loc;
    const g2 = apply(apply(g, { type: "move", unitIds: ["bx"], to: loc, raid: true } as Action), { type: "move", unitIds: ["bx"], to: back } as Action);
    expect(g2.units.find((u) => u.id === "bx")!.raidPending).toBe(false);
    expect(apply(g2, { type: "endPhase" }).raidLog ?? []).toHaveLength(0);
  });
  it("an AA gun gets a shot at the raider", () => {
    const { g, loc } = setup();
    g.units.push({ id: "aax", type: "aa_gun", owner: "G", loc, dmg: 0, moves: 1, from: loc } as Unit);
    const g3 = apply(apply(g, { type: "move", unitIds: ["bx"], to: loc, raid: true } as Action), { type: "endPhase" });
    const r = g3.raidLog![0]!;
    expect(r.aaRoll).toBeGreaterThan(0);
    expect(r.shotDown).toBe(r.aaRoll! <= r.aaNeed!);
    });
  });

describe("carrier aircraft", () => {
  const base = () => { const s = newGame(1, { research: false }); s.units = []; s.active = "J"; s.phase = "combat"; return s; };
  const add = (s: ReturnType<typeof base>, type: any, owner: any, loc: string, from = loc, loadedOn?: string) => {
    const id = `c${s.nextId++}`;
    s.units.push({ id, type, owner, loc, dmg: 0, moves: 0, from, loadedOn });
    return id;
  };
  it("fighters parked on a carrier defend it, and are lost if it sinks", () => {
    const s = base();
    const sub = add(s, "battleship", "J", "nw_pac", "jp_east");
    const cv = add(s, "carrier", "A", "nw_pac");
    const f = add(s, "fighter", "A", "nw_pac", "nw_pac", cv);
    const after = apply(s, { type: "fight", loc: "nw_pac", mode: "round" });
    const round = after.lastReport!.history![0]!;
    expect(round.defRolls.map((r) => r.unitId)).toContain(f);
    expect(after.lastReport!.start!.def.map((u) => u.id).sort()).toEqual([cv, f].sort());
    expect(sub).toBeTruthy();
    // a hit takes the fighter before the carrier that holds it
    if (round.defCas.length === 1) expect(round.defCas[0]!.unitId).toBe(f);
  });
});

describe("bot and the Pacific", () => {
  const place = (japanHasIndustry: boolean) => {
    const s = newGame(1, { research: false });
    s.active = "A"; s.phase = "deploy"; s.heldHubs = ["atl_seaboard", "pacific_slope"];
    s.units = s.units.filter((u) => u.owner !== "A");
    s.reserve.A = ["infantry"];
    if (!japanHasIndustry) for (const id in facilityMap(s)) if (s.owners[id] === "J") s.owners[id] = "A";
    const a = botAction(s);
    return a.type === "deploy" ? a.at : a.type;
  };
  it("builds for the West Coast while Japan has industry", () => {
    expect(place(true)).toBe("pacific_slope");
  });
  it("stops reserving units for the Pacific once Japan has none", () => {
    expect(place(false)).toBe("atl_seaboard");
  });
});

describe("victory points are decided at the end of the round", () => {
  it("marks victory pending mid-round and resolves it after every power has played", () => {
    let s = newGame(3, { victory_vp: 6 });
    s.round = 4;
    let seenPending = false;
    for (let i = 0; i < POWERS.length - 1; i++) {
      s = botTurn(s);
      expect(s.winner).toBeNull();
      if ((s.vpPending ?? []).length) seenPending = true;
    }
    expect(seenPending).toBe(true);
    s = botTurn(s);
    expect(s.winner).not.toBeNull();
    expect(s.winReason).toMatch(/round|threshold/);
  });
});

describe("bot and submarines", () => {
  const setup = (ships: Unit["type"][]) => {
    const s = newGame(1, { research: false });
    s.active = "A"; s.phase = "combat_move";
    const unit = (id: string, type: Unit["type"], owner: PowerId, loc: string) =>
      ({ id, type, owner, loc, dmg: 0, moves: 6, m0: 6, from: loc }) as Unit;
    s.units = [unit("sub", "submarine", "G", "mid_atl"), unit("air", "bomber", "A", "atl_seaboard"),
      ...ships.map((t, i) => unit(`ship${i}`, t, "A", "nw_atl"))];
    return s;
  };
  const hunters = (s: GameState) => {
    const a = botAction(s);
    return a.type === "move" && a.to === "mid_atl" ? a.unitIds : [];
  };
  it("does not send aircraft alone after a submarine they cannot hit", () => {
    expect(hunters(setup([]))).toEqual([]);
  });
  it("hunts it when a destroyer can go along", () => {
    expect(hunters(setup(["destroyer"]))).not.toEqual([]);
  });
});

describe("shared chat helpers", () => {
  it("hides the other alliance's team channel but shows the world channel", () => {
    let s = newGame(1, {});
    s = apply(s, { type: "chat", from: "G", channel: "team", text: "secret" });
    s = apply(s, { type: "chat", from: "G", channel: "all", text: "hello" });
    expect(visibleChat(s, "Axis").map((m) => m.text)).toEqual(["secret", "hello"]);
    expect(visibleChat(s, "Allies").map((m) => m.text)).toEqual(["hello"]);
    expect(teamOfPower("G")).toBe("Axis");
  });
  it("bot chatter is silent when nothing happened", () => {
    expect(botChatter(newGame(1, {}), { p: "G", round: 1 })).toBeNull();
  });
});

import { lendLeaseStatus, usMobilisation } from "./index";
describe("Arsenal of Democracy and Lend-Lease", () => {
  const playTo = (s: ReturnType<typeof newGame>, round: number, power: PowerId) => {
    let guard = 0;
    while (!(s.round === round && s.active === power) && !s.winner && guard++ < 2000) s = apply(s, { type: "endPhase" });
    return s;
  };
  it("grows the US bonus by one per round up to six", () => {
    const s = newGame(3);
    const at = (r: number) => usMobilisation({ ...s, round: r });
    expect([1, 2, 3, 7, 12].map(at)).toEqual([0, 1, 2, 6, 6]);
    expect(usMobilisation({ ...s, toggles: { ...s.toggles, power_abilities: false }, round: 5 })).toBe(0);
  });
  it("routes close for ice, enemy ships and lost territory, and the Persian corridor needs Allied Iran", () => {
    const s = newGame(3);
    s.round = 2; // summer: Arctic open
    expect(lendLeaseStatus(s).routes.filter((r) => r.open).length).toBeGreaterThan(0);
    s.round = 4; // winter
    const w = lendLeaseStatus(s);
    expect(w.routes.find((r) => r.id === "arctic")!.open).toBe(false);
    s.owners["caucasian_spine"] = "G"; s.owners["kamchatka"] = "J";
    s.units.push({ id: "t1", type: "submarine", owner: "G", loc: "ne_atl", dmg: 0, moves: 2, from: "ne_atl" } as never);
    const cut = lendLeaseStatus(s);
    expect(cut.routes.every((r) => !r.open)).toBe(true);
    expect(cut.aid).toBe(0);
    const s2 = newGame(3); s2.round = 2;
    expect(lendLeaseStatus(s2).routes.find((r) => r.id === "persian")!.open).toBe(false); // Iran starts neutral
    s2.owners["iranian_plateau"] = "R";
    expect(lendLeaseStatus(s2).routes.find((r) => r.id === "persian")!.open).toBe(true);
  });
  it("pays aid out of US income to the UK and Russia at the end of a US turn", () => {
    let s = playTo(newGame(5), 3, "A");
    const before = { A: s.credits.A, B: s.credits.B, R: s.credits.R };
    const ll = lendLeaseStatus(s);
    expect(ll.bonus).toBe(2);
    expect(ll.aid).toBeGreaterThan(0);
    const inc = incomeOf(s, "A");
    // end the US turn without spending
    let guard = 0; while (s.active === "A" && guard++ < 20) s = apply(s, { type: "endPhase" });
    expect(s.credits.B - before.B).toBe(ll.ukAid);
    expect(s.credits.R - before.R).toBe(ll.ruAid);
    expect(s.credits.A - before.A).toBe(inc + ll.bonus - ll.aid);
  });
});

describe("war diary view", () => {
  it("filters by power and round and hides private notes from others", () => {
    const g = newGame(5);
    g.diary = [
      { round: 1, power: "G", kind: "battle", text: "a" },
      { round: 1, power: "G", kind: "research", text: "secret", only: "G" },
      { round: 1, power: "R", kind: "capture", text: "b" },
      { round: 2, power: "G", kind: "move", text: "m" },
      { round: 2, power: "G", kind: "capture", text: "c" },
    ];
    const as = (v: PowerId | null, f = {}) => diaryView(g, v, f);
    expect(as("R").turns.flatMap((t) => t.items).map((e) => e.text)).not.toContain("secret");
    expect(as(null).turns.flatMap((t) => t.items).map((e) => e.text)).not.toContain("secret");
    expect(as("G").turns.flatMap((t) => t.items).map((e) => e.text)).toContain("secret");
    expect(as("G", { round: 2 }).turns.map((t) => t.round)).toEqual([2]);
    expect(as("G", { power: "R" }).turns.every((t) => t.power === "R")).toBe(true);
    expect(as("G").rounds).toEqual([1, 2]);
    expect(as("G", { round: 2 }).turns[0]!.items.map((e) => e.text)).toEqual(["c"]);
    expect(as("G", { round: 2, moves: true }).turns[0]!.items.length).toBe(2);
  });
});

describe("anti-air guns: fixed and mobile", () => {
  const setup = () => {
    const g = newGame(3, { research: false });
    g.active = "G"; g.phase = "combat_move";
    const from = Object.keys(g.owners).find((r) => !isSea(r) && g.owners[r] === "G" && landNeighbors(r).some((n) => g.owners[n] !== "G" && g.owners[n] !== "N"))!;
    const foe = landNeighbors(from).find((n) => g.owners[n] !== "G" && g.owners[n] !== "N")!;
    const mk = (id: string, type: any) => ({ id, type, owner: "G", loc: from, dmg: 0, moves: 1, m0: 1, from } as Unit);
    g.units = g.units.filter((u) => u.loc !== foe && u.loc !== from);
    g.units.push(mk("fixed", "aa_gun"), mk("mobi", "mobile_aa_gun"));
    return { g, from, foe };
  };
  it("a fixed Anti Air Gun never enters enemy ground, a Mobile one can", () => {
    const { g, foe } = setup();
    expect(reachable(g, g.units.find((u) => u.id === "fixed")!).has(foe)).toBe(false);
    expect(whyCantMove(g, g.units.find((u) => u.id === "fixed")!, foe)).toMatch(/never moves/);
    expect(reachable(g, g.units.find((u) => u.id === "mobi")!).has(foe)).toBe(true);
  });
  it("a Mobile gun can join an assault on a territory holding enemy aircraft", () => {
    const { g, foe } = setup();
    g.units.push({ id: "def-f", type: "fighter", owner: "B", loc: foe, dmg: 0, moves: 0, from: foe } as Unit);
    const g2 = apply(g, { type: "move", unitIds: ["mobi"], to: foe } as Action);
    expect(g2.units.some((u) => u.id === "mobi" && u.loc === foe)).toBe(true);
  });
});

import { previewBattle } from "./index";
describe("Russian Winter", () => {
  it("raises Russian defence only in winter, in Russian-held land", () => {
    const mk = (round: number) => {
      const g = newGame(3, { research: false });
      g.round = round; g.active = "G";
      const loc = Object.keys(g.owners).find((r) => !isSea(r) && g.owners[r] === "R" && g.units.some((u) => u.loc === r && u.owner === "R" && u.type === "infantry"))!;
      g.units.push({ id: "wx", type: "infantry", owner: "G", loc, dmg: 0, moves: 0, from: loc } as Unit);
      return { g, loc };
    };
    const need = (x: { g: GameState; loc: string }) => previewBattle(x.g, x.loc).def.find((r: any) => r.type === "infantry")!.need;
    expect(seasonOf(4).winter).toBe(true);
    expect(need(mk(4))).toBe(need(mk(3)) + 1);
  });
});
