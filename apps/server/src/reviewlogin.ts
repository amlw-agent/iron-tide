import crypto from "node:crypto";

/**
 * Demo accounts for App Review (and nothing else). John sets two Railway variables; without both it's off:
 *   REVIEW_LOGIN        "<email>=<code>;<email>=<code>"  (a secret: the codes are the reviewers' passwords)
 *   REVIEW_LOGIN_UNTIL  an ISO date; after it the accounts stop working, whatever REVIEW_LOGIN says
 * Only @irontide1942.com addresses are accepted (so a mistake can't open someone else's account), and only 6-digit codes
 * (both apps' code fields take exactly 6 digits). Five wrong codes in an hour lock that account for the rest of the hour,
 * even against the right code, so guessing has well under a 1% chance over a month. Such an address gets no email:
 * /auth/email/start answers as usual without sending, and /auth/email/verify takes the fixed code.
 * Remove both variables after review (docs/RELEASE.md).
 */
const DOMAIN = "@irontide1942.com";
const CODE_RE = /^\d{6}$/;
const MAX_WRONG = 5, WINDOW_MS = 3_600_000;
const wrong = new Map<string, { n: number; since: number }>(); // in memory only

function entries(): Map<string, string> {
  const until = Date.parse(process.env.REVIEW_LOGIN_UNTIL ?? "");
  if (!Number.isFinite(until) || Date.now() > until) return new Map();
  const out = new Map<string, string>();
  for (const part of (process.env.REVIEW_LOGIN ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const email = part.slice(0, i).trim().toLowerCase(), code = part.slice(i + 1).trim();
    if (email.endsWith(DOMAIN) && CODE_RE.test(code)) out.set(email, code);
  }
  return out;
}

/** True when `email` (already trimmed and lower-cased) is an active review account. */
export const isReviewAccount = (email: string) => entries().has(email);

/** True when `code` is the review account's fixed code (constant-time). */
export function reviewCodeMatches(email: string, code: string): boolean {
  const want = entries().get(email);
  if (!want) return false;
  const now = Date.now();
  let w = wrong.get(email);
  if (w && now - w.since > WINDOW_MS) { wrong.delete(email); w = undefined; }
  if (w && w.n >= MAX_WRONG) return false;
  const a = crypto.createHash("sha256").update(want).digest(), b = crypto.createHash("sha256").update(code.trim()).digest();
  if (crypto.timingSafeEqual(a, b)) return true;
  wrong.set(email, { n: (w?.n ?? 0) + 1, since: w?.since ?? now });
  return false;
}
/** Tests only. */
export const resetReviewLockouts = () => wrong.clear();
