// The online outbox survives a reload of this tab: orders not yet answered are kept in sessionStorage, per account and
// game, and sent again in order with the SAME request ids, so the server applies each one once (it dedupes by id).
// Only actions, request ids and the advance's `expect` are stored: never tokens or anything else about the account.
import type { Action } from "@game/engine";
import type { ExpectPhase } from "./remote";

export interface StoredOrder { action?: Action; undo?: true; requestId: string; expect?: ExpectPhase; at: number }
const PREFIX = "ironTide.outbox.";
/** At most this many orders are kept; a longer queue keeps its oldest (they must go first). */
export const OUTBOX_CAP = 60;
/** Orders older than this are dropped: the game has surely moved on. */
export const OUTBOX_MAX_AGE_MS = 24 * 3_600_000;

const key = (userId: string, gameId: string) => `${PREFIX}${userId}.${gameId}`;
const store = (): Storage | null => { try { return typeof sessionStorage === "undefined" ? null : sessionStorage; } catch { return null; } };

/** Orders still to send for this account and game (expired ones dropped). */
export function loadOutbox(userId: string, gameId: string, now = Date.now()): StoredOrder[] {
  const s = store();
  if (!s) return [];
  try {
    const raw = JSON.parse(s.getItem(key(userId, gameId)) ?? "[]");
    if (!Array.isArray(raw)) return [];
    const fresh = raw.filter((o: any) => o && typeof o.requestId === "string" && (o.action || o.undo === true) && typeof o.at === "number" && now - o.at < OUTBOX_MAX_AGE_MS);
    return fresh.slice(0, OUTBOX_CAP);
  } catch { return []; }
}

/** Keeps the orders still to send (an empty queue removes the entry). */
export function saveOutbox(userId: string, gameId: string, orders: StoredOrder[]) {
  const s = store();
  if (!s) return;
  try {
    const keep = orders.slice(0, OUTBOX_CAP).map(({ action, undo, requestId, expect, at }) => ({ action, undo, requestId, expect, at }));
    if (keep.length) s.setItem(key(userId, gameId), JSON.stringify(keep)); else s.removeItem(key(userId, gameId));
  } catch { /* storage full or blocked: the in-memory queue still works */ }
}

export const clearOutbox = (userId: string, gameId: string) => saveOutbox(userId, gameId, []);

/** Forgets the kept outbox of a game for every account (the game ended, or this player is no longer in it). */
export function clearGameOutboxes(gameId: string) {
  const s = store();
  if (!s) return;
  try {
    const all: string[] = [];
    for (let i = 0; i < s.length; i++) { const k = s.key(i); if (k?.startsWith(PREFIX) && k.endsWith(`.${gameId}`)) all.push(k); }
    for (const k of all) s.removeItem(k);
  } catch { /* nothing to clear */ }
}

/** Forgets every kept outbox in this tab, or every one not belonging to `keepUser` (sign-out, another account signing in). */
export function clearOutboxes(keepUser?: string) {
  const s = store();
  if (!s) return;
  try {
    const all: string[] = [];
    for (let i = 0; i < s.length; i++) { const k = s.key(i); if (k?.startsWith(PREFIX)) all.push(k); }
    for (const k of all) if (!keepUser || !k.startsWith(`${PREFIX}${keepUser}.`)) s.removeItem(k);
  } catch { /* nothing to clear */ }
}
