// Drives the iOS bridge (the same code the app runs in JavaScriptCore) through an online Game Center match.
import { describe, expect, it } from "vitest";
import { buildGroups, encodeMatch, newMatch } from "@game/engine";
import { dispatch } from "../../ios/bridge/bridge";

const send = (e: object) => JSON.parse(dispatch(JSON.stringify(e)));
const names = ["Host", "Guest"];
const envFor = () => newMatch({ seed: 7, toggles: {}, turnHours: 24, groups: buildGroups(2, 0) }, Date.now()); // host: Allies, guest: Axis

describe("online match through the bridge", () => {
  it("creates a match: no single-player save, chat note, reminders, unjoined seats are bots", () => {
    const v = send({ kind: "onlineNew", matchId: "m1", seed: 1942, toggles: {}, players: 2, hostGroup: 1, turnHours: 24 });
    expect(v.save).toBeUndefined();
    const o = v.game.online;
    expect(o.holdsTurn).toBe(true);
    expect([...o.mine].sort()).toEqual(["G", "J"]);
    expect(o.reminders.length).toBe(3);
    expect(v.game.chat.note).toMatch(/end-of-turn messaging system/);
    expect(v.game.controllers.B).toBe("bot");
  });

  /** Presses "next phase", and answers the confirmation an idle phase asks for. */
  const next = () => { let r = send({ kind: "endPhase" }); if (r.game.panel.advanceAsk) r = send({ kind: "advanceConfirm" }); return r; };

  it("passes the turn to the other player, then only watches, then the other device continues", () => {
    const env = envFor();
    // Guest's device (participant 1) holds the turn; Japan, an Axis power, moves first.
    let v = send({ kind: "onlineLoad", matchId: "m2", data: encodeMatch(env), me: 1, joined: [true, true], holdsTurn: true, names });
    expect(v.game.header.active).toBe("J");
    expect(v.game.header.human).toBe(true);
    let guard = 0;
    while (!v.game.online.handoff && guard++ < 40) v = next();
    const h = v.game.online.handoff;
    expect(h).toBeTruthy();
    expect(h.over).toBe(false);
    expect(h.to).toBe(0); // the next power (Britain) belongs to the host
    expect(h.message).toMatch(/United Kingdom, round 1/);
    expect(v.save).toBeUndefined();

    // Game Center took the data: this device now only watches.
    v = send({ kind: "onlineSent" });
    expect(v.game.online.holdsTurn).toBe(false);
    expect(v.game.online.waitingFor).toEqual({ player: "Host", power: "United Kingdom" });
    const before = v.game.header.phase;
    v = send({ kind: "endPhase" });
    expect(v.game.header.phase).toBe(before);
    v = send({ kind: "chatSend", text: "hello", channel: "all" });
    expect(v.toast).toMatch(/when it's your turn/);

    // The host's device opens the data the bridge produced and carries on.
    v = send({ kind: "onlineLoad", matchId: "m2", data: h.data, me: 0, joined: [true, true], holdsTurn: true, names });
    expect(v.game.header.active).toBe("B");
    expect(v.game.header.human).toBe(true);
    expect(v.game.online.deadline).toBeGreaterThan(Date.now());
    const phase = v.game.header.phase;
    v = next();
    expect(v.game.header.phase).not.toBe(phase);
  });

  it("uploads the state after each committed action mid-turn (no chat), and a watcher can read it", () => {
    const env = envFor();
    let v = send({ kind: "onlineLoad", matchId: "live", data: encodeMatch(env), me: 1, joined: [true, true], holdsTurn: true, names });
    expect(v.game.online.live).toBeFalsy();
    v = send({ kind: "chatSend", text: "secret plan", channel: "team" });
    expect(v.game.online.live).toBeFalsy(); // talk is not an action
    const phase = v.game.header.phase;
    v = send({ kind: "endPhase" });
    const live = v.game.online.live;
    expect(live).toBeTruthy();
    expect(v.game.online.liveSeq).toBe(1);
    expect(live).not.toMatch(/secret plan/);
    expect(send({ kind: "pick", id: "none" }).game.online.live).toBeFalsy(); // only sent once per action
    // the waiting player's device opens it read-only and sees the new phase
    const w = send({ kind: "onlineLoad", matchId: "live", data: live, me: 0, joined: [true, true], holdsTurn: false, names });
    expect(w.game.online.holdsTurn).toBe(false);
    expect(w.game.header.phase).not.toBe(phase);
    expect(w.game.header.active).toBe("J");
  });

  it("automatch: passes the turn to the open seat straight away", () => {
    const v = send({ kind: "onlineNew", matchId: "auto", seed: 5, toggles: {}, players: 2, hostGroup: 0, turnHours: 24, auto: true, joined: [true, false], names });
    expect(v.game.header.bot).toBe(false);
    expect(v.game.online.handoff).toMatchObject({ over: false, to: 1 }); // Japan moves first and belongs to the open seat
    const sent = send({ kind: "onlineSent" });
    expect(sent.game.online.waitingFor.power).toBe("Japan");
  });

  it("refuses data from something else", () => {
    const v = send({ kind: "onlineLoad", matchId: "x", data: "{}", me: 0, joined: [true], holdsTurn: true, names });
    expect(v.toast).toMatch(/could not be read/);
  });
});
