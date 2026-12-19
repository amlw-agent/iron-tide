// A moderator hides a chat message (apps/server/src/chat-moderation.ts) while an iOS player has moves queued: the bridge
// (the code the app runs) must keep the queued moves, then show the placeholder once the server has answered them.
// It never pins a move to a game version, so the hide's version bump can't make the server refuse a queued move.
import { beforeEach, describe, expect, it } from "vitest";
import { apply, newGame, POWERS, type ChatMessage, type GameState, type PowerId } from "@game/engine";
import { dispatch } from "../../../packages/bridge/src/bridge";

const REMOVED = "[message removed by a moderator]";
const send = (e: object) => JSON.parse(dispatch(JSON.stringify(e)));
const seats = (mine: PowerId[]) => POWERS.map((p) => ({ power: p, kind: "human", userName: mine.includes(p) ? "Me" : "Rival", handle: null, userId: mine.includes(p) ? "u-me" : "u-rival", cpuFill: false }));
const viewOf = (state: GameState, version: number) => ({
  id: "g-mod", name: "Moderated war", status: "active", version, winner: null, deadline: new Date(Date.now() + 86_400_000).toISOString(),
  mine: ["J", "G"], canUndo: false, config: { turnHours: 24, groups: [["J", "G"], ["B", "A", "R"]] }, seats: seats(["J", "G"]), state,
});
const msg: ChatMessage = { id: 1, round: 1, from: "B", channel: "all", text: "zebra original", at: 1 };
const hide = (s: GameState): GameState => ({ ...s, chat: (s.chat ?? []).map((m) => (m.id === 1 ? { ...m, text: REMOVED, removed: true } as ChatMessage : m)) });
const texts = (v: any) => v.game.chat.messages.map((m: any) => m.text);

describe("a hidden message on iOS (bridge)", () => {
  const start: GameState = { ...newGame(7, { research: false }), chat: [msg] };
  beforeEach(() => { send({ kind: "quit" }); });

  it("shows the placeholder as soon as nothing is queued", () => {
    expect(texts(send({ kind: "serverView", view: viewOf(start, 1) }))).toEqual(["zebra original"]);
    // the live refresh after the hide (ack 0: not the answer to a move)
    expect(texts(send({ kind: "serverView", view: viewOf(hide(start), 2), ack: 0 }))).toEqual([REMOVED]);
  });

  it("keeps a queued move through the hide, sends it without a version, then shows the placeholder", () => {
    send({ kind: "serverView", view: viewOf(start, 1) });
    let v = send({ kind: "buy", unit: "infantry" });
    expect(v.game.online.outbox).toHaveLength(1);
    const queued = v.game.online.outbox[0];
    expect(Object.keys(queued).sort()).toEqual(["action", "expect", "kind", "requestId", "seq"]); // no game version to go stale (expect: the phase, #196)
    // the hide's refresh arrives while the move is on its way: the move stays queued and on screen
    v = send({ kind: "serverView", view: viewOf(hide(start), 2), ack: 0 });
    expect(v.game.online.outbox).toEqual([queued]);
    expect(v.game.online.version).toBe(2);
    // the server applies the move on top of the hidden state and answers it: now the placeholder shows, the move kept
    const after = apply(hide(start), { type: "buy", unit: "infantry", n: 1 });
    v = send({ kind: "serverView", view: viewOf(after, 3), ack: queued.seq });
    expect(v.game.online.outbox).toEqual([]);
    expect(texts(v)).toEqual([REMOVED]);
    expect(v.toast ?? null).toBeNull(); // nothing to tell the player
  });
});

describe("[0.3.0 candidate 2] a block notice on iOS (bridge) while moves are queued or stalled", () => {
  const start: GameState = { ...newGame(7, { research: false }), chat: [msg, { id: 2, round: 1, from: "R", channel: "all", text: "from the Soviets", at: 2 }] };
  const blocked = (s: GameState): GameState => ({ ...s, chat: (s.chat ?? []).filter((m) => m.from !== "B") }); // the server leaves B out (muteChat)
  beforeEach(() => { send({ kind: "quit" }); });

  it("R4's reload after the queue drains drops the blocked player's chat; unblock brings it back; the move is sent once", () => {
    send({ kind: "serverView", view: viewOf(start, 1) });
    let v = send({ kind: "buy", unit: "infantry" });
    const queued = v.game.online.outbox[0];
    // the move is answered (v2) without the block, which landed after the server built the answer
    const after = apply(start, { type: "buy", unit: "infantry", n: 1 });
    v = send({ kind: "serverView", view: viewOf(after, 2), ack: queued.seq });
    expect(v.game.online.outbox).toEqual([]);
    expect(texts(v)).toEqual(["zebra original", "from the Soviets"]);
    // OnlineService.sync then reloads (heardInFlight = Int.max from the version-less note): ack 0, the blocked view
    v = send({ kind: "serverView", view: viewOf(blocked(after), 2), ack: 0 });
    expect(texts(v)).toEqual(["from the Soviets"]);
    expect(v.game.online.outbox).toEqual([]); // nothing re-queued: the move went once
    v = send({ kind: "serverView", view: viewOf(after, 2), ack: 0 }); // unblock: reloaded again
    expect(texts(v)).toEqual(["zebra original", "from the Soviets"]);
  });

  it("stalled offline: the unsent move is kept through a reload; Retry's answer then shows the block", () => {
    send({ kind: "serverView", view: viewOf(start, 1) });
    let v = send({ kind: "buy", unit: "infantry" });
    const queued = v.game.online.outbox[0];
    send({ kind: "serverOffline" });
    // a reload while stalled (ack 0): the queued move stays queued and on screen (#186: iOS keeps its own moves shown)
    v = send({ kind: "serverView", view: viewOf(blocked(start), 1), ack: 0 });
    expect(v.game.online.outbox).toEqual([queued]);
    // Retry: the same request id; the server applies it once and answers with the blocked view
    v = send({ kind: "serverView", view: viewOf(blocked(apply(start, { type: "buy", unit: "infantry", n: 1 })), 2), ack: queued.seq });
    expect(v.game.online.outbox).toEqual([]);
    expect(texts(v)).toEqual(["from the Soviets"]);
  });
});
