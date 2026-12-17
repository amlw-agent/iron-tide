// Regressions for computer-player mistakes seen in real games.
import { describe, expect, it } from "vitest";
import { apply, botAction, facilityMap, newGame, RULES, type GameState, type PowerId, type UnitType } from "./index";
import { nextPurchase, targetValue, threatTo, DEFAULT_STYLE } from "./ai";

function board(active: PowerId, phase: GameState["phase"]) {
  const s = newGame(1);
  s.units = [];
  s.active = active;
  s.phase = phase;
  s.heldHubs = Object.keys(facilityMap(s)).filter((id) => s.owners[id] === active);
  let n = 0;
  const add = (owner: PowerId, loc: string, type: UnitType, count = 1, loadedOn?: string) => {
    const ids: string[] = [];
    for (let i = 0; i < count; i++) {
      const id = `t${n++}`;
      s.units.push({ id, type, owner, loc, dmg: 0, moves: 4, from: loc, ...(loadedOn ? { loadedOn } : {}) } as GameState["units"][number]);
      ids.push(id);
    }
    return ids;
  };
  return { s, add };
}
/** Destinations of every attack the bot orders this combat move. */
function attacks(s: GameState): string[] {
  const out: string[] = [];
  for (let i = 0; i < 40 && s.phase === "combat_move"; i++) {
    const a = botAction(s);
    if (a.type === "move") out.push(a.to);
    s = apply(s, a);
  }
  return out;
}

describe("bot: an army next door", () => {
  const front = (tanks: number) => {
    const { s, add } = board("G", "combat_move");
    s.owners.ural_belt = "G";
    s.facilities = { ...s.facilities, ural_belt: { damage: 0 } };
    s.heldHubs = [...s.heldHubs, "ural_belt"];
    add("G", "ural_belt", "infantry", 24);
    add("G", "ural_belt", "artillery", 8);
    add("G", "ural_belt", "tank", tanks);
    add("R", "muscovy", "infantry", 20);
    add("R", "muscovy", "artillery", 10);
    add("R", "muscovy", "tank", 6);
    for (const u of s.units) u.moves = 1;
    return s;
  };
  it("the garrison facing it marches when that wins the battle", () => {
    expect(attacks(front(10))).toContain("muscovy");
  });
  it("but stays put when the attack would still be a poor bet", () => {
    expect(attacks(front(0))).not.toContain("muscovy");
  });
});

describe("bot: invasions", () => {
  it("counts troops on enemy transports off the coast as a threat", () => {
    const { s, add } = board("A", "noncombat");
    expect(threatTo(s, "atl_seaboard", "Allies")).toEqual([]);
    const [boat] = add("J", "nw_atl", "transport");
    add("J", "nw_atl", "infantry", 2, boat);
    expect(threatTo(s, "atl_seaboard", "Allies").map((u) => u.type)).toEqual(["infantry", "infantry"]);
  });
  it("ignores troops afloat far from the coast", () => {
    const { s, add } = board("A", "noncombat");
    const [boat] = add("J", "bengal", "transport");
    add("J", "bengal", "infantry", 2, boat);
    expect(threatTo(s, "atl_seaboard", "Allies")).toEqual([]);
  });
});

describe("bot: transports", () => {
  const britain = () => {
    const b = board("B", "purchase");
    b.s.owners.raj = "A"; // leave Britain as the only UK factory, so every enemy is over the water
    b.s.credits.B = 30;
    return b;
  };
  it("are bought when the launch waters are safe", () => {
    const { s } = britain();
    expect(nextPurchase(s, DEFAULT_STYLE)).toBe("transport");
  });
  it("are not bought into the reach of an enemy air force", () => {
    const { s, add } = britain();
    add("G", "gaulmark", "fighter", 6);
    expect(nextPurchase(s, DEFAULT_STYLE)).not.toBe("transport");
  });
});

describe("bot: air strikes on warships", () => {
  const strike = (fighters: number, bombers: number) => {
    const { s, add } = board("B", "combat_move");
    add("B", "brit_isles", "fighter", fighters);
    add("B", "brit_isles", "bomber", bombers);
    add("G", "n_sea", "battleship");
    return s;
  };
  it("are called off when the odds are only a little in their favour", () => {
    expect(attacks(strike(1, 1))).not.toContain("n_sea");
  });
  it("go ahead with a clear advantage", () => {
    expect(attacks(strike(5, 0))).toContain("n_sea");
  });
});

describe("bot: the victory-city clock", () => {
  const withAxisVp = (target: number) => {
    const { s } = board("A", "combat_move");
    const cities = Object.entries(RULES.regions).filter(([, g]) => g.vp > 0);
    for (const [id] of cities) s.owners[id] = "A";
    let vp = 0;
    for (const [id, g] of [...cities].sort(([a], [b]) => (a === "rhineland" ? -1 : b === "rhineland" ? 1 : a.localeCompare(b)))) {
      if (vp >= target) break;
      s.owners[id] = "G"; vp += g.vp;
    }
    s.toggles.victory_vp = 10;
    return s;
  };
  it("enemy cities are worth much more when the enemy is one short of winning", () => {
    expect(targetValue(withAxisVp(9), "rhineland")).toBeGreaterThan(targetValue(withAxisVp(5), "rhineland") + 15);
  });
});
