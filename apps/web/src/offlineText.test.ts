// The offline bar's words for each state (web App.tsx and iOS, through the bridge).
import { describe, expect, it } from "vitest";
import { firstUnsent, offlineText } from "./offlineText";

describe("offline bar wording", () => {
  it("a lost undo says so, not 'Your move wasn't sent'", () => {
    expect(offlineText("undo", 1)).toEqual({ title: "You're offline.", body: "Your undo may not have reached the server. Retry sends it again; it is undone only once." });
  });
  it("an undo with orders queued behind it", () => {
    expect(offlineText("undo", 2).body).toBe("Your undo and 1 more order may not have reached the server. Retry sends them again; each is applied only once.");
    expect(offlineText("undo", 4).body).toBe("Your undo and 3 more orders may not have reached the server. Retry sends them again; each is applied only once.");
  });
  it("one move, several moves", () => {
    expect(offlineText("move", 1).body).toBe("Your move may not have reached the server. Retry sends it again; it is applied only once.");
    expect(offlineText("move", 3).body).toBe("Your last 3 orders may not have reached the server. Retry sends them again; each is applied only once.");
  });
  it("a chat message", () => {
    expect(offlineText("chat", 1).body).toBe("Your message may not have reached the server. Retry sends it again; it is applied only once.");
    expect(offlineText("chat", 2).body).toBe("Your message and 1 more order may not have reached the server. Retry sends them again; each is applied only once.");
  });
  it("nothing queued: no claim that a move wasn't sent", () => {
    for (const t of [offlineText(null, 0), offlineText("move", 0)]) {
      expect(t.body).toBe("Nothing is waiting to be sent. Reconnect, then Retry.");
      expect(t.body).not.toMatch(/move|undo/i);
    }
  });
  it("reads the first order of either outbox (web entries, bridge entries)", () => {
    expect(firstUnsent(undefined)).toBeNull();
    expect(firstUnsent({ undo: true })).toBe("undo");
    expect(firstUnsent({ kind: "undo", action: null })).toBe("undo");
    expect(firstUnsent({ kind: "action", action: { type: "chat" } })).toBe("chat");
    expect(firstUnsent({ action: { type: "buy" } })).toBe("move");
  });
});
