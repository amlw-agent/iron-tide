import { describe, expect, it } from "vitest";
import { lobbyDeadline, lobbyFull, startLobby, POWERS, botTurn, buildGroups, decodeMatch, encodeMatch, groupLabels, handoff, newMatch, ownerIndex, reminderTimes, roles, softDeadline, MatchError, turnSummary, type MatchSetup } from "./index";

const HOUR = 3_600_000;
const setup = (players: number, turnHours = 24): MatchSetup => ({ seed: 1942, toggles: {}, turnHours, groups: buildGroups(players, 0) });

describe("online match groups", () => {
  it("covers every power exactly once for 2 to 5 players", () => {
    for (let n = 2; n <= 5; n++) {
      const g = buildGroups(n, 0);
      expect(g.length).toBe(n);
      expect(g.flat().sort()).toEqual([...POWERS].sort());
      expect(groupLabels(n).length).toBe(n);
    }
    expect(() => buildGroups(1)).toThrow(MatchError);
    expect(() => buildGroups(6)).toThrow(MatchError);
  });
  it("keeps the UK alone and pairs the US with Russia in 3 and 4 player games", () => {
    for (const n of [3, 4]) {
      const g = buildGroups(n, 0);
      expect(g.find((x) => x.includes("B"))).toEqual(["B"]);
      expect(g.find((x) => x.includes("A"))).toEqual(["A", "R"]);
    }
    expect(buildGroups(3, 0).find((x) => x.includes("J"))).toEqual(["J", "G"]);
    expect(buildGroups(4, 0).find((x) => x.includes("J"))).toEqual(["J"]);
    expect(buildGroups(4, 0).find((x) => x.includes("G"))).toEqual(["G"]);
  });
  it("puts the host's chosen side first", () => {
    expect(buildGroups(2, 1)[0]).toEqual(POWERS.filter((p) => p === "J" || p === "G"));
    expect(buildGroups(5, 3)[0]).toEqual(["J"]);
  });
});

describe("online match data", () => {
  it("round-trips and rejects other data", () => {
    const env = newMatch(setup(3), 1000);
    const back = decodeMatch(encodeMatch(env));
    expect(back.state.active).toBe(env.state.active);
    expect(back.setup.groups).toEqual(env.setup.groups);
    expect(() => decodeMatch("nonsense")).toThrow(MatchError);
    expect(() => decodeMatch(JSON.stringify({ ...env, v: 99 }))).toThrow(/different version/);
    expect(() => decodeMatch(JSON.stringify({ ...env, app: "other" }))).toThrow(MatchError);
    expect(() => newMatch({ ...setup(2), groups: [["J"], ["J", "G", "B", "A", "R"]] }, 0)).toThrow(MatchError);
    expect(() => newMatch(setup(2, 0), 0)).toThrow(MatchError);
  });
  it("stays far under Game Center's 512 KB cap at the start", () => {
    expect(encodeMatch(newMatch(setup(5), 0)).length).toBeLessThan(200_000);
  });
});

describe("who plays what", () => {
  it("a seat nobody has joined is a bot only for the player holding the turn", () => {
    const s = setup(3);
    const joined = [true, false, false];
    const mine = roles(s, 0, joined, true), other = roles(s, 0, joined, false);
    for (const p of POWERS) {
      if (ownerIndex(s, p) === 0) { expect(mine[p]).toBe("human"); expect(other[p]).toBe("human"); }
      else { expect(mine[p]).toBe("bot"); expect(other[p]).toBe("remote"); }
    }
    expect(roles(s, 0, [true, true, false], true)[s.groups[1]![0]!]).toBe("remote");
  });
  it("hands the turn to the next joined player, and keeps playing for bots and itself", () => {
    const s = setup(5);
    const env = newMatch(s, 0);
    const first = env.state.active;
    const owner = ownerIndex(s, first);
    expect(handoff(s, env.state, owner, [true, true, true, true, true])).toBeNull();
    const other = owner === 0 ? 1 : 0;
    expect(handoff(s, env.state, other, [true, true, true, true, true])).toEqual({ over: false, to: owner });
    const alone = [false, false, false, false, false]; alone[other] = true;
    expect(handoff(s, env.state, other, alone)).toBeNull(); // the owner has not joined: a bot plays it
    expect(handoff(s, { ...env.state, winner: "Axis" }, other, alone)).toEqual({ over: true });
  });
  it("automatch games pass the turn to an open seat instead of using a bot", () => {
    const s = { ...setup(2), auto: true };
    const env = newMatch(s, 0);
    const owner = ownerIndex(s, env.state.active);
    const me = owner === 0 ? 1 : 0;
    const alone = [false, false]; alone[me] = true;
    expect(handoff(s, env.state, me, alone)).toEqual({ over: false, to: owner });
    expect(roles(s, me, alone, true)[env.state.active]).toBe("remote");
    expect(handoff({ ...s, auto: false }, env.state, me, alone)).toBeNull();
  });
  it("two devices can play rounds alternately through hand-offs", () => {
    const s = setup(2);
    let env = newMatch(s, 0);
    const joined = [true, true];
    let holder = ownerIndex(s, env.state.active), passes = 0;
    while (env.state.round < 2 && passes < 20) {
      // the holder's device plays (bot stands in for the human here) until the turn must pass
      let guard = 0, h = handoff(s, env.state, holder, joined);
      while (!h && guard++ < 12) { env = { ...env, state: botTurn(env.state) }; h = handoff(s, env.state, holder, joined); }
      expect(h && !h.over).toBe(true);
      if (h && !h.over) { holder = h.to; env = { ...env, turnNo: env.turnNo + 1 }; passes++; }
    }
    expect(env.state.round).toBe(2);
    expect(passes).toBeGreaterThan(2);
  });
});

describe("soft deadline and reminders", () => {
  const env = (hours: number) => newMatch(setup(2, hours), 1_000_000);
  it("reminds 12, 6 and 1 hours before the deadline", () => {
    const e = env(24);
    expect(softDeadline(e)).toBe(1_000_000 + 24 * HOUR);
    expect(reminderTimes(e, 1_000_000).map((t) => (softDeadline(e) - t) / HOUR)).toEqual([12, 6, 1]);
  });
  it("skips reminders longer than the limit and ones already past", () => {
    expect(reminderTimes(env(6), 1_000_000).map((t) => (softDeadline(env(6)) - t) / HOUR)).toEqual([1]);
    const e = env(24);
    expect(reminderTimes(e, softDeadline(e) - 5 * HOUR).length).toBe(1);
    expect(reminderTimes(e, softDeadline(e) + 1)).toEqual([]);
  });
  it("summarises the turn", () => { expect(turnSummary(env(24))).toMatch(/round 1/); });
});

describe("pre-game lobby", () => {
  it("holds everyone back (no bots) until it starts, and starting clears it", () => {
    const st = setup(3);
    const env = newMatch(st, 1000, { joinHours: 12 });
    expect(env.lobby).toEqual({ openedAt: 1000, joinHours: 12 });
    expect(lobbyDeadline(env.lobby!)).toBe(1000 + 12 * HOUR);
    expect(Object.values(roles(st, 0, [true, false, false], true, true)).every((r) => r === "remote")).toBe(true);
    expect(Object.values(roles(st, 0, [true, false, false], true, false)).includes("bot")).toBe(true);
    expect(lobbyFull([true, true, false], st)).toBe(false);
    expect(lobbyFull([true, true, true], st)).toBe(true);
    const go = startLobby(env, 5000);
    expect(go.lobby).toBeUndefined();
    expect(go.turnStartedAt).toBe(5000);
    expect(go.turnNo).toBe(1);
  });
  it("automatch games never have a lobby", () => {
    expect(newMatch({ ...setup(2), auto: true }, 0, { joinHours: 24 }).lobby).toBeUndefined();
  });
});
