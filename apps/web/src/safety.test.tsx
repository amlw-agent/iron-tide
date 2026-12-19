// Report and block in the web chat: who gets actions, the wording, the reason sent, and what each failure says.
// The dialogs' focus, Escape, live region and the 400px / 1440px layouts run in a real browser (scripts/check-chat-safety.mjs).
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { newGame, type ChatMessage, type PowerId } from "@game/engine";
import { ApiError, NetworkError } from "./api";
import { Chat } from "./Chat";
import { COPY, REPORT_REASON_MAX, REPORT_REASONS, authorLabel, reportDetailMax, reportReason, safetyFailure, seatAuthor, type ChatSafety } from "./safety";

const seats = [
  { power: "J" as PowerId, kind: "human", userName: "Ann", handle: "ann_1", userId: "u-ann" },
  { power: "G" as PowerId, kind: "human", userName: "Ann", handle: "ann_1", userId: "u-ann" },
  { power: "B" as PowerId, kind: "human", userName: "Ben", handle: "ben_2", userId: "u-ben" },
  { power: "A" as PowerId, kind: "human", userName: "Noh", handle: null, userId: "u-noh" },
  { power: "R" as PowerId, kind: "bot", userName: null, handle: null, userId: null },
];

describe("who can be reported or blocked", () => {
  it("only another human player's seat", () => {
    expect(seatAuthor(seats, ["J"], "B")).toEqual({ power: "B", userId: "u-ben", handle: "ben_2", name: "Ben", powerName: "United Kingdom" });
    expect(seatAuthor(seats, ["J"], "J")).toBeNull(); // yourself
    expect(seatAuthor(seats, ["J"], "G")).toBeNull(); // another power of your own account
    expect(seatAuthor(seats, ["J"], "R")).toBeNull(); // the CPU
    expect(seatAuthor([{ ...seats[2]!, kind: "bot", userId: null }], ["J"], "B")).toBeNull(); // the CPU holding a left player's seat
    expect(seatAuthor([], ["J"], "B")).toBeNull();
  });
  it("is named by handle, or by the power when there is none", () => {
    expect(authorLabel(seatAuthor(seats, ["J"], "B")!)).toBe("@ben_2");
    expect(authorLabel(seatAuthor(seats, ["J"], "A")!)).toBe("United States");
  });
});

describe("the reason sent with a report", () => {
  it("follows the community rules, as '<label>: <detail>' within the server's 500 characters", () => {
    expect(REPORT_REASONS.map((r) => r.label)).toEqual(["Harassment, hate or threats", "Sexual content", "Spam or cheating", "Sharing personal information", "Pretending to be someone else", "Something else"]);
    expect(reportReason("spam")).toBe("Spam or cheating");
    expect(reportReason("harassment", "  called me\nnames ")).toBe("Harassment, hate or threats: called me names");
    const long = reportReason("other", "x".repeat(900));
    expect(long.length).toBe(REPORT_REASON_MAX);
    expect(reportDetailMax("other")).toBe(REPORT_REASON_MAX - "Something else: ".length);
  });
});

describe("what a failure says", () => {
  it("409, 429, 401, offline and 5xx each have their own words and next step", () => {
    expect(safetyFailure(new ApiError(409, "You've already reported this message"), "report")).toMatchObject({ retry: false, signIn: false, message: expect.stringMatching(/already been reported/) });
    expect(safetyFailure(new ApiError(429, "Rate limit exceeded"), "report")).toMatchObject({ retry: false, message: expect.stringMatching(/Too many reports/) });
    expect(safetyFailure(new ApiError(401, "Sign in first"), "block")).toMatchObject({ signIn: true, message: "Your sign-in has expired. Sign in again to block them." });
    expect(safetyFailure(new NetworkError(), "report")).toMatchObject({ retry: true, message: expect.stringMatching(/Couldn't reach the Iron Tide server/) });
    expect(safetyFailure(new ApiError(503, "Service unavailable"), "block")).toMatchObject({ retry: true });
    expect(safetyFailure(new ApiError(404, "That message is gone"), "report")).toMatchObject({ retry: false, message: "That message is gone" });
  });
  it("promises no response time", () => {
    const all = [COPY.reported, COPY.reportBody("@ben_2"), ...COPY.blockPoints, COPY.blockWhere, COPY.blockedListNote].join(" ");
    expect(COPY.reported).toBe("Reported. Our moderator will review it.");
    expect(all).not.toMatch(/\b(hours?|days?|minutes?|soon|quickly|within)\b/i);
  });
  it("the block explanation names what the server does", () => {
    const p = COPY.blockPoints.join(" ");
    for (const s of ["hidden", "every game", "all your devices", "friendship ends", "friend request", "join a game the other hosts", "Find a game"]) expect(p).toContain(s);
  });
});

describe("chat messages", () => {
  const game = { ...newGame(3), chat: [
    { id: 1, round: 1, from: "J", channel: "all", text: "My own line", at: 0 },
    { id: 2, round: 1, from: "B", channel: "all", text: "From Ben", at: 0 },
    { id: 3, round: 1, from: "R", channel: "all", text: "CPU chatter", at: 0 },
    { id: 4, round: 1, from: "A", channel: "all", text: "No handle", at: 0 },
  ] as ChatMessage[] };
  const safety: ChatSafety = { gameId: "g-1", authorOf: (p) => seatAuthor(seats, ["J"], p), reload: async () => {} };
  const render = (s?: ChatSafety) => renderToStaticMarkup(<Chat game={game} speakers={["J"]} as="J" setAs={() => {}} act={() => true} seen={() => {}} safety={s} />);
  const rowOf = (html: string, id: number) => html.split(`data-mid="${id}"`)[1]!.split("data-mid=")[0]!;

  it("give another player's message a focusable row and an actions button, not yours or the CPU's", () => {
    const html = render(safety);
    expect(rowOf(html, 2)).toContain('tabindex="0"');
    expect(rowOf(html, 2)).toContain('role="group"');
    expect(rowOf(html, 2)).toContain('aria-label="Message from United Kingdom, @ben_2, round 1"');
    expect(rowOf(html, 2)).toContain('aria-label="Actions for message from @ben_2"');
    expect(rowOf(html, 2)).toContain('aria-expanded="false"');
    expect(rowOf(html, 4)).toContain('aria-label="Actions for message from United States"');
    for (const id of [1, 3]) { expect(rowOf(html, id)).not.toContain("mact"); expect(rowOf(html, id)).toContain('tabindex="-1"'); }
  });
  it("have no actions in solo and hotseat games", () => {
    expect(render()).not.toContain("mact");
  });
  it("is wired to the game's safety in the online game", async () => {
    const fs = await import("node:fs");
    const app = fs.readFileSync(new URL("./App.tsx", import.meta.url), "utf8");
    expect(app).toContain("safety={remote?.safety}");
    const remote = fs.readFileSync(new URL("./remote.ts", import.meta.url), "utf8");
    expect(remote).toMatch(/what === "blocks"/);
  });
});
