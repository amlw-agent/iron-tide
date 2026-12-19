// Report and block in online play (server: apps/server/src/safety.ts). The wording here is shared by the chat's message
// actions, the dialogs in SafetyDialogs.tsx and the Blocked players list, so every report and block reads the same way
// (iOS: ChatView.swift and BlockedPlayersView). Nothing here decides a rule: the server stores reports, applies blocks
// and filters every game view.
import { RULES, type PowerId } from "@game/engine";
import { api, ApiError } from "./api";

/** A player in an online game who can be reported or blocked (never yourself, the CPU or an empty seat). */
export interface Author { power: PowerId; userId: string; handle: string | null; name: string | null; powerName: string }
/** What the chat needs to offer Report and Block in an online game. Absent in solo and hotseat games. */
export interface ChatSafety {
  gameId: string;
  /** The other human player who speaks for `power` right now, or null (you, the CPU, an empty seat). */
  authorOf: (power: PowerId) => Author | null;
  /** Fetch the game view again (after a block the server leaves that player's messages out). */
  reload: () => Promise<void>;
}

/** Who speaks for `power` in an online game, if it is another human player: not one of `mine` (or another seat of
 * the same account), not the CPU (also a CPU holding an absent player's seat), not an empty seat. iOS: bridge `author`. */
export function seatAuthor(seats: readonly { power: PowerId; kind: string; userId?: string | null; handle?: string | null; userName: string | null }[],
  mine: readonly PowerId[], power: PowerId): Author | null {
  const s = seats.find((x) => x.power === power);
  if (!s || s.kind !== "human" || !s.userId || mine.includes(power)) return null;
  if (seats.some((x) => mine.includes(x.power) && x.userId === s.userId)) return null;
  return { power, userId: s.userId, handle: s.handle ?? null, name: s.userName, powerName: RULES.factions[power].name };
}

/** "@ben", or the power's name when the player has no handle (the label in "Block …"). */
export const authorLabel = (a: Pick<Author, "handle" | "powerName">) => (a.handle ? `@${a.handle}` : a.powerName);

/** Reasons follow the community rules (docs/COMMUNITY.md). The server takes the reason as free text (500 characters at
 * most); iOS asks for the same text without a list, so a reason is sent as "<label>: <detail>". */
export const REPORT_REASONS = [
  { id: "harassment", label: "Harassment, hate or threats" },
  { id: "sexual", label: "Sexual content" },
  { id: "spam", label: "Spam or cheating" },
  { id: "personal", label: "Sharing personal information" },
  { id: "impersonation", label: "Pretending to be someone else" },
  { id: "other", label: "Something else" },
] as const;
export type ReportReasonId = (typeof REPORT_REASONS)[number]["id"];
export const REPORT_REASON_MAX = 500;
/** Room left for the player's own words after the reason's label. */
export const reportDetailMax = (id: ReportReasonId) => REPORT_REASON_MAX - (REPORT_REASONS.find((r) => r.id === id)!.label.length + 2);
export function reportReason(id: ReportReasonId, detail = ""): string {
  const label = REPORT_REASONS.find((r) => r.id === id)!.label;
  const d = detail.trim().replace(/\s+/g, " ");
  return (d ? `${label}: ${d}` : label).slice(0, REPORT_REASON_MAX);
}

export const COPY = {
  reportTitle: "Report this message?",
  reportBody: (who: string) => `The message from ${who}, the game and your reason go to our moderator. ${who} isn't told who reported it.`,
  reported: "Reported. Our moderator will review it.",
  reportedShort: "Message reported",
  blockTitle: (who: string) => `Block ${who}?`,
  /** What a block does on the server (safety.ts, lobby.ts, games.ts). Keep it true to the code. */
  blockPoints: [
    "Their chat is hidden from you in every game, on all your devices.",
    "If you are friends, the friendship ends.",
    "Neither of you can find the other by handle, send a friend request or invite, or join a game the other hosts, including through Find a game.",
    "You could still meet in a game someone else hosts. Iron Tide doesn't tell them you blocked them.",
  ],
  blockWhere: "You can unblock them in Account.",
  blocked: (who: string) => `${who} blocked`,
  blockedListNote: "Blocked players' chat is hidden on all your devices. They can't find you by handle or send you friend requests, and neither of you can join a game the other hosts, including through Find a game. You could still meet in a game someone else hosts.",
} as const;

/** What went wrong, in words for players, and what they can do next. */
export interface SafetyFailure { message: string; retry: boolean; signIn: boolean }
/** `about`: a chat message (the default), or a game in Open games or the lobby (#192: its name or its host's). A repeat
 * report is 409 for both and ends the same way ("already", nothing more to do); only the words name what was reported. */
export function safetyFailure(e: unknown, what: "report" | "block" | "unblock", about: "message" | "game" = "message"): SafetyFailure {
  const status = e instanceof ApiError ? e.status : 0;
  const again = what === "report" ? "send the report" : what === "block" ? "block them" : "unblock them";
  if (status === 409) return { message: about === "message" || !(e instanceof ApiError) || !e.message
    ? "This message has already been reported, or a moderator has already removed it. There's nothing more to do."
    : `${e.message.replace(/\.?$/, ".")} There's nothing more to do.`, retry: false, signIn: false };
  // Chat reports are limited per minute; reports about names and games, 10 an hour (server safety.ts).
  if (status === 429) return { message: `Too many reports in a short time. Wait ${about === "message" ? "a minute" : "a while"}, then try again.`, retry: false, signIn: false };
  if (status === 401) return { message: `Your sign-in has expired. Sign in again to ${again}.`, retry: false, signIn: true };
  if (status === 404) return { message: e instanceof ApiError ? e.message : "That's gone.", retry: false, signIn: false };
  if (status === 0 || status >= 500) return { message: `Couldn't reach the Iron Tide server, so we couldn't ${again}. Check your connection and try again.`, retry: true, signIn: false };
  return { message: e instanceof ApiError ? e.message : "Something went wrong.", retry: false, signIn: false };
}

export const reportMessage = (gameId: string, messageId: number, reason: string) =>
  api<{ ok: true; id: number }>("POST", `/games/${gameId}/report`, { messageId, reason });
/** Blocks whoever plays `power` in the game (the same request iOS sends). */
export const blockPlayer = (gameId: string, power: PowerId) => api<{ ok: true }>("POST", "/blocks", { game: gameId, power });
export interface BlockedPlayer { id: string; handle: string; name: string }
export const listBlocked = () => api<{ blocks: BlockedPlayer[] }>("GET", "/blocks").then((r) => r.blocks);
export const unblockPlayer = (id: string) => api<{ ok: true }>("DELETE", `/blocks/${id}`);
