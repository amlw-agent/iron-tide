// Report and Block host in Open games: the buttons and their accessible names, and that they use #194's dialogs (on
// #183's a11y/modal.ts) with #194's words, so a repeat report reads and behaves like a repeated chat report. The
// dialogs' focus, Escape and inert page run in a real browser (scripts/check-chat-safety.mts, Open games section).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { renderToStaticMarkup } from "react-dom/server";
import { ApiError } from "./api";
import { COPY, NOTE_MAX, REPORT_REASONS, SafetyButtons, blockLabel, hostLabel, reportLabel } from "./OpenGameSafety";
import { COPY as SAFETY, safetyFailure } from "./safety";
import { REMOVED_FROM_LOBBY, blockedInLobbyNote } from "./lobbyCopy";

const lobby = { id: "g1", name: "Open war (4 players)", hostHandle: "ann_1" };

describe("Open games safety buttons", () => {
  it("are real buttons named for the game and the host", () => {
    expect(reportLabel(lobby)).toBe("Report game Open war (4 players)");
    expect(blockLabel(lobby)).toBe("Block host @ann_1");
    expect(blockLabel({ ...lobby, hostHandle: null })).toBe("Block the host of Open war (4 players)");
    expect(hostLabel({ ...lobby, hostHandle: null })).toBe("this host");
    const html = renderToStaticMarkup(<SafetyButtons target={lobby} onBlocked={() => {}} />);
    expect(html).toContain('<button type="button" class="linkish" aria-label="Report game Open war (4 players)" aria-haspopup="dialog">Report</button>');
    expect(html).toContain('<button type="button" class="linkish" aria-label="Block host @ann_1" aria-haspopup="dialog">Block host</button>');
    expect(html).not.toContain('role="dialog"'); // no dialog until asked
  });

  it("use #194's dialogs and words, and no dialog code of their own", () => {
    const src = readFileSync(new URL("./OpenGameSafety.tsx", import.meta.url), "utf8");
    expect(src).toContain('from "./SafetyDialogs"');
    expect(src).not.toMatch(/dialogFocus|role="dialog"|aria-modal/);
    const dialogs = readFileSync(new URL("./SafetyDialogs.tsx", import.meta.url), "utf8");
    expect(dialogs).toContain('from "./a11y/modal"');
    expect(COPY.reported).toBe(SAFETY.reported);
    expect(COPY.blockPoints).toBe(SAFETY.blockPoints);
    expect(COPY.blockWhere).toBe("You can unblock them in Account.");
    expect(COPY.reportBody).toContain("the host isn't told who reported it");
    expect(REPORT_REASONS.map((r) => r.id)).toEqual(["player_name", "game_name", "game_other"]); // the server's enum
    expect(NOTE_MAX).toBe(300);
  });

  it("a repeat report ends as 'already' with the server's words, like a repeated chat report", () => {
    const game = safetyFailure(new ApiError(409, "You've already reported this game"), "report", "game");
    expect(game).toEqual({ message: "You've already reported this game. There's nothing more to do.", retry: false, signIn: false });
    expect(safetyFailure(new ApiError(409, "You've already reported this player's name"), "report", "game").message).toBe("You've already reported this player's name. There's nothing more to do.");
    const chat = safetyFailure(new ApiError(409, "You've already reported this message"), "report");
    expect(chat.message).toMatch(/already been reported.*nothing more to do/);
    expect(safetyFailure(new ApiError(429, "x"), "report", "game").message).toBe("Too many reports in a short time. Wait a while, then try again.");
    expect(safetyFailure(new ApiError(0, "x"), "report", "game")).toMatchObject({ retry: true });
  });
});

describe("[0.3.0 candidate 2] P1: a block in a lobby both players are in", () => {
  it("tells only the blocker what they can do, in the same words as iOS; the removed player hears only that", () => {
    expect(blockedInLobbyNote(false, "@ben_2")).toBe("You've blocked @ben_2. You can leave this lobby; leaving costs you nothing.");
    expect(blockedInLobbyNote(true, "@ben_2")).toBe("You've blocked @ben_2. They stay in this lobby unless you remove them; if you do, they're only told they were removed.");
    expect(REMOVED_FROM_LOBBY).toBe("You were removed from the lobby.");
    expect(REMOVED_FROM_LOBBY).not.toMatch(/block/i);
    const src = readFileSync(new URL("./Online.tsx", import.meta.url), "utf8");
    expect(src).toContain('call("/remove-seat", { power: s.power })');
    expect(src).toContain('what === "removed"');
  });
});
