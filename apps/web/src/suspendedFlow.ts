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
} as const;

export type Method = { kind: "apple" } | { kind: "google" } | { kind: "email"; email: string };

/** The confirmation word. Typing it (rather than holding a button) works with a keyboard, screen readers and switch control. */
export const CONFIRM_WORD = "DELETE";
export const confirmed = (typed: string) => typed.trim() === CONFIRM_WORD;

export type Step = "notice" | "explain" | "confirm" | "working" | "deleted" | "failed";
export type Event = "delete" | "continue" | "cancel" | "submit" | "succeeded" | "failed" | "retry" | "back";
/** Where each step goes. Anything not listed keeps the step. */
export function next(step: Step, ev: Event): Step {
  switch (step) {
    case "notice": return ev === "delete" ? "explain" : step;
    case "explain": return ev === "continue" ? "confirm" : ev === "cancel" ? "notice" : step;
    case "confirm": return ev === "submit" ? "working" : ev === "cancel" ? "explain" : step;
    case "working": return ev === "succeeded" ? "deleted" : ev === "failed" ? "failed" : step;
    case "failed": return ev === "retry" ? "confirm" : ev === "cancel" ? "notice" : step;
    case "deleted": return step;
  }
}

export interface Failure { message: string; retry: boolean }
/** What to tell the player for each way a deletion can fail, and whether trying again is safe (it always re-proves). */
export function failure(status: number, code?: string): Failure {
  if (status === 0) return { message: "Can't reach the Iron Tide server, so nothing was deleted. Check your connection and try again.", retry: true };
  if (status === 404) return { message: "There's no account for that sign-in, so nothing was deleted. It may have been deleted already.", retry: false };
  if (status === 409 && code === "in_progress") return { message: "A deletion for this account is already under way. Wait a moment, then try again.", retry: true };
  if (status === 409) return { message: "This account isn't suspended. Sign in and use Account > Delete account instead.", retry: false };
  if (status === 429) return { message: "Too many attempts. Wait a minute, then try again.", retry: true };
  if (status === 401 || status === 400) return { message: "We couldn't confirm it was you, so nothing was deleted. Try again.", retry: true };
  return { message: "Something went wrong on our side, and nothing was deleted. Try again in a moment.", retry: true };
}

/** Keyboard handling inside the confirmation dialog: Escape cancels, Tab and Shift+Tab stay inside it. */
export function dialogKey(key: string, shift: boolean, index: number, count: number): { cancel?: true; focus?: number } {
  if (key === "Escape") return { cancel: true };
  if (key !== "Tab" || count === 0) return {};
  if (shift) return index <= 0 ? { focus: count - 1 } : {};
  return index >= count - 1 || index < 0 ? { focus: 0 } : {};
}
