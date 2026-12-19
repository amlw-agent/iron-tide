// The suspended-account screen's copy, flow and error handling, kept apart from React so they can be tested without a
// browser. The iOS app (SuspendedViews.swift) uses the same wording.

export const SUPPORT_EMAIL = "support@irontide1942.com";

export const COPY = {
  title: "Account suspended",
  body: "This account has been suspended for breaking the Iron Tide community rules. To ask about it, email support@irontide1942.com.",
  deleteButton: "Delete my account",
  back: "Back to sign-in",
  explainTitle: "Deleting your account",
  deletedHeading: "What is deleted",
  deleted: [
    "Your account, name, handle, avatar and email address",
    "Your sign-ins and push tokens",
    "Your friends, invitations and blocks",
    "Your record of wars",
  ],
  keptHeading: "What we keep",
  kept: [
    "The suspension record, to enforce the suspension: its category, its dates and one-way hashes of your sign-in ids",
    "Your chat messages in past games, shown under your power",
    "Game results",
    "Chat reports about messages, without the link to your account",
    "Gameplay data, under its random id",
    "Backups, for up to 89 days until they expire",
  ],
  finality: "Deletion happens straight away and can't be undone.",
  notLifted: "Deleting your account doesn't lift the suspension: the same Apple ID, Google account or email address still can't sign in.",
  continue: "Continue",
  cancel: "Cancel",
  confirmTitle: "Delete permanently?",
  confirmBody: { apple: "Type DELETE, then confirm it's you with Apple.", google: "Type DELETE, then confirm it's you with Google.", email: "Type DELETE, then we'll email a code to confirm it's you." },
  typeLabel: "Type DELETE to confirm",
  deletePermanently: "Delete permanently",
  sendCode: "Email me a code",
  codeSent: (email: string) => `We emailed a 6-digit code to ${email}. It works for 10 minutes.`,
  codeLabel: "6-digit code",
  googleHint: "Confirm with Google to delete permanently.",
  doneTitle: "Your account was deleted",
  doneBody: "Your account and its data were deleted as described. The suspension still applies.",
  done: "Done",
  retry: "Try again",
  checkStatus: "Check status",
  unknownTitle: "We couldn't confirm whether your account was deleted",
  unknownBody: "The request may have gone through before the connection dropped. Check status to find out; you'll confirm it's you again first.",
  statusTitle: "Check whether your account was deleted",
  statusBody: { apple: "Confirm it's you with Apple to check.", google: "Confirm it's you with Google to check.", email: "We'll email a code to confirm it's you, then check." },
  notDeleted: "Your account was not deleted. You can try again.",
  // Check status found no account and no suspension record: it never existed, or it was deleted and the record has since
  // been removed. True in both cases, and says no more.
  noRecord: "We don't have an account for that sign-in. If you deleted it before, it has been deleted.",
} as const;

export type Method = { kind: "apple" } | { kind: "google" } | { kind: "email"; email: string };

/** The confirmation word. Typing it (rather than holding a button) works with a keyboard, screen readers and switch control. */
export const CONFIRM_WORD = "DELETE";
export const confirmed = (typed: string) => typed.trim() === CONFIRM_WORD;

export type Step = "notice" | "explain" | "confirm" | "working" | "deleted" | "failed" | "unknown" | "status";
export type Event = "delete" | "continue" | "cancel" | "submit" | "succeeded" | "failed" | "unknown" | "check" | "retry" | "back";
/** Where each step goes. Anything not listed keeps the step. */
export function next(step: Step, ev: Event): Step {
  switch (step) {
    case "notice": return ev === "delete" ? "explain" : step;
    case "explain": return ev === "continue" ? "confirm" : ev === "cancel" ? "notice" : step;
    case "confirm": return ev === "submit" ? "working" : ev === "cancel" ? "explain" : step;
    case "working": return ev === "succeeded" ? "deleted" : ev === "failed" ? "failed" : ev === "unknown" ? "unknown" : step;
    case "failed": return ev === "retry" ? "confirm" : ev === "cancel" ? "notice" : step;
    // the outcome is unknown: the only way on is to check (or leave); never retry blindly
    case "unknown": return ev === "check" ? "status" : ev === "cancel" ? "notice" : step;
    case "status": return ev === "submit" ? "working" : ev === "cancel" ? "unknown" : step;
    case "deleted": return step;
  }
}

export interface Failure { message: string; retry: boolean }
/**
 * What to tell the player when a request is refused, and whether trying again is safe (it always re-proves). Only for
 * answers the server gives BEFORE its deletion transaction (400, 401, 404, 409, 429) and for a request that was never
 * sent: those may say nothing was deleted. A lost answer or a 5xx can come after the deletion committed, so they are
 * outcomes, not failures (see attemptDelete).
 */
export function failure(status: number, code?: string): Failure {
  if (status === -1) return { message: "You're offline, so nothing was sent and nothing was deleted. Check your connection and try again.", retry: true };
  if (status === 404) return { message: "There's no account for that sign-in, so there's nothing to delete.", retry: false };
  if (status === 409 && code === "in_progress") return { message: "A deletion for this account is already under way. Wait a moment, then check again.", retry: true };
  if (status === 409) return { message: "This account isn't suspended. Sign in and use Account > Delete account instead.", retry: false };
  if (status === 429) return { message: "Too many attempts, so nothing was sent. Wait a minute, then try again.", retry: true };
  if (status === 401 || status === 400) return { message: "We couldn't confirm it was you, so nothing was deleted. Try again.", retry: true };
  return { message: COPY.unknownTitle, retry: false };
}

export type Outcome = { kind: "deleted" } | { kind: "failed"; failure: Failure } | { kind: "unknown" };
type Post = (path: string, body: Record<string, string>) => Promise<unknown>;
const statusOf = (e: unknown) => (e && typeof e === "object" && "status" in e ? Number((e as any).status) : 0);
const codeOf = (e: unknown) => (e && typeof e === "object" && "data" in e ? (e as any).data?.code : undefined);

/**
 * Send the deletion and say what is known about the result. A dropped connection after sending (status 0) or a 5xx can
 * happen after the server committed, so both are "unknown", never "nothing was deleted". "Already deleted" counts as
 * deleted. Offline before sending (`online` false) never sends at all.
 */
export async function attemptDelete(post: Post, body: Record<string, string>, online = true): Promise<Outcome> {
  if (!online) return { kind: "failed", failure: failure(-1) };
  try { await post("/auth/delete-suspended", body); return { kind: "deleted" }; }
  catch (e) {
    const status = statusOf(e), code = codeOf(e);
    if (status === 0 || status >= 500) return { kind: "unknown" };
    if (status === 404 && code === "already_deleted") return { kind: "deleted" };
    return { kind: "failed", failure: failure(status, code) };
  }
}

/** Check status (read-only, with a fresh proof): deleted, still there (not deleted), or still unknown. */
export async function checkStatus(post: Post, body: Record<string, string>, online = true): Promise<Outcome> {
  if (!online) return { kind: "unknown" };
  try {
    const r = (await post("/auth/delete-suspended/status", body)) as { status?: string };
    if (r?.status === "deleted") return { kind: "deleted" };
    if (r?.status === "exists") return { kind: "failed", failure: { message: COPY.notDeleted, retry: true } };
    return { kind: "failed", failure: { message: COPY.noRecord, retry: false } };
  } catch {
    // whatever went wrong with the check (connection, rate limit, the proof), the deletion's outcome is still unknown
    return { kind: "unknown" };
  }
}

/** Keyboard handling inside the confirmation dialog: Escape cancels, Tab and Shift+Tab stay inside it. */
export function dialogKey(key: string, shift: boolean, index: number, count: number): { cancel?: true; focus?: number } {
  if (key === "Escape") return { cancel: true };
  if (key !== "Tab" || count === 0) return {};
  if (shift) return index <= 0 ? { focus: count - 1 } : {};
  return index >= count - 1 || index < 0 ? { focus: 0 } : {};
}
