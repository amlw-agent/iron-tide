// Gameplay sharing for local games (solo and hotseat): when a war ends, upload its seed, settings, who played each power
// (human or CPU), every move (never chat) and the result, so balance and the bots can be studied
// (server: apps/server/src/analytics.ts). Each upload also carries the platform ("web") and the app version. Signed out,
// it carries a random install id made in this browser; signed in, the server files it under the account's random gameplay
// id instead (no install id is sent). No name or email is sent.
//
// Nothing is uploaded until the player chooses. The choice is per browser (`soloChoice`): not chosen, share or don't share.
// A war is uploaded only when this browser says Share AND, when signed in, the account's "Share gameplay data" is on.
// Consent is per war. A war is eligible only if it ended while this browser already said Share, or if the player chose
// Share for that same war (the question about it, which names it). An unanswered war (the question put off with Escape)
// is never sent because sharing was turned on generically or because another war's question was answered; Don't share
// for a war drops it.
//
// Wars that may be sent wait in a small queue kept apart from the save (so starting a new game doesn't lose them), are
// retried with backoff a bounded number of times, and are sent at most once. Turning sharing off deletes the install id
// and empties the queue for good. An upload already on its way when sharing is turned off may still finish, and turning
// sharing off doesn't delete games already uploaded. iOS twin: SoloSharing.swift.
import { stateDigest } from "@game/scenarios";
import { RULES, type Action, type GameState } from "@game/engine";
import { api, ApiError, getToken } from "./api";

export type SoloChoice = "share" | "dont" | null;
/** Per war: "ask" waits for the first answer, "pending" may upload (and retries), "never" and "done" never upload. */
export type WarShare = "ask" | "pending" | "never" | "done";

const CHOICE = "ironTide.soloSharing";
/** Before the ask-first change: "0" (off, from the account panel) or "1". Only an explicit "0" is carried over. */
const LEGACY = "ironTide.shareGameplay";
const INSTALL = "ironTide.installId";
const WARS = "ironTide.soloShareWars";
/** Finished wars that may still be sent (or wait for the first answer), with their records: { id: QueueEntry }. */
const QUEUE = "ironTide.soloShareQueue";
/** `ironTide.uploaded.<war id>` marks a war already uploaded (kept from before the ask-first change, and still written). */
const UPLOADED = "ironTide.uploaded.";

/** At most this many wars wait (the oldest pending one is dropped first); each gets this many tries. */
export const QUEUE_MAX = 5;
export const MAX_TRIES = 8;
/** Wait before try n+1: 30 s, 1 min, 2 min ... up to 6 h. */
export const backoffMs = (tries: number) => Math.min(30_000 * 2 ** Math.max(0, tries - 1), 6 * 3600_000);

const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k: string, v: string) => { try { localStorage.setItem(k, v); return true; } catch { return false; /* storage full or blocked */ } };
const del = (k: string) => { try { localStorage.removeItem(k); } catch { /* blocked */ } };
function keys(): string[] { try { return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).filter(Boolean); } catch { return []; } }

function wars(): Record<string, WarShare> { try { return JSON.parse(get(WARS) ?? "{}") ?? {}; } catch { return {}; } }
const saveWars = (w: Record<string, WarShare>) => put(WARS, JSON.stringify(w));

interface QueueEntry { record: SoloRecord; tries: number; next: number; at: number; label: string }
function queue(): Record<string, QueueEntry> { try { return JSON.parse(get(QUEUE) ?? "{}") ?? {}; } catch { return {}; } }
const saveQueue = (q: Record<string, QueueEntry>) => (Object.keys(q).length ? put(QUEUE, JSON.stringify(q)) : (del(QUEUE), true));
/** The wars waiting in the queue (tests and the account screen). */
export const queuedWars = () => Object.keys(queue());

/** How the question names a war: the human power(s), the result, the round and the day it ended. */
export function describeWar(r: SoloRecord, at: number): string {
  const humans = Object.entries(r.controllers).filter(([, c]) => c === "human").map(([p]) => RULES.factions[p as keyof typeof RULES.factions]?.name ?? p);
  const g = r.game;
  const result = g.winner === "draw" ? "a draw" : g.winner ? `${g.winner} won` : "unfinished";
  const day = new Date(at).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
  return `${humans.length ? humans.join(", ") : "CPU only"}, ${result} in round ${g.round}, ${day}`;
}
/** The name of a queued war, for the question and its reminder; undefined once it is no longer waiting. */
export const warLabel = (id: string) => queue()[id]?.label;

let migrated = false;
/** One-time move from the old keys: an explicit old "0" stays off; "1" or nothing counts as not chosen yet. */
function migrate() {
  if (migrated) return;
  migrated = true;
  const w = wars();
  for (const k of keys()) if (k.startsWith(UPLOADED)) { const id = k.slice(UPLOADED.length); w[id] ??= "done"; }
  const old = get(LEGACY);
  if (old !== null) {
    del(LEGACY);
    // no change event here: this runs inside reads, possibly while React renders
    if (old === "0" && get(CHOICE) === null) { put(CHOICE, "dont"); del(INSTALL); del(QUEUE); for (const id of Object.keys(w)) if (w[id] !== "done") w[id] = "never"; }
  }
  saveWars(w);
}

const listeners = new Set<() => void>();
/** Called whenever the choice or a war's state changes (the setup screen, settings, account panel and prompt follow it). */
export function onSoloSharing(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; }
const changed = () => listeners.forEach((f) => f());

/** This browser's answer: null until the player has chosen. */
export function soloChoice(): SoloChoice {
  migrate();
  const c = get(CHOICE);
  return c === "share" || c === "dont" ? c : null;
}

/**
 * The device-wide choice (the switch on the setup screen, in settings or in the account panel, and the first question).
 * Share applies only to wars that end from now on: a war still waiting for its own answer stays unanswered. Don't share
 * deletes the install id, empties the queue and marks every waiting war "never", so none is sent later, even if sharing
 * is turned on again.
 */
export function setSoloChoice(c: "share" | "dont") {
  migrate();
  put(CHOICE, c);
  const w = wars();
  if (c === "dont") {
    del(INSTALL);
    del(QUEUE);
    for (const id of Object.keys(w)) if (w[id] !== "done") w[id] = "never";
  }
  saveWars(w);
  changed();
}

/**
 * The answer for one war, from the question that names it. Share makes that war (and only it) eligible, if it is still
 * waiting; Don't share drops it. Leaves the device-wide choice alone.
 */
export function answerWar(id: string, c: "share" | "dont") {
  migrate();
  const w = wars();
  if (w[id] !== "ask") return;
  const q = queue();
  if (c === "share" && q[id]) w[id] = "pending";
  else { w[id] = "never"; delete q[id]; saveQueue(q); }
  saveWars(w);
  changed();
}

/**
 * The account's "Share gameplay data" switch changed (Account.tsx). Off also stops sharing from this browser, so a later
 * sign-out doesn't start uploading; on never turns this browser on (the account panel shows when they disagree).
 */
export function setSharing(accountOn: boolean) {
  if (!accountOn && soloChoice() !== "dont") setSoloChoice("dont");
}

export function warShare(id: string): WarShare | undefined { migrate(); return wars()[id]; }

/**
 * A finished war, seen for the first time, takes its state from the choice at that moment: share → pending (queued),
 * don't → never, not chosen → ask (queued, waiting for the answer). Only the latest war waits for an answer: an older
 * unanswered one becomes never. The queue keeps at most QUEUE_MAX wars; past that the oldest is dropped.
 */
export function noteFinished(r: SoloRecord, now = Date.now()): WarShare {
  const w = wars();
  if (w[r.id]) return w[r.id]!;
  const c = soloChoice();
  const s: WarShare = c === "share" ? "pending" : c === "dont" ? "never" : "ask";
  const q = queue();
  if (s === "ask") for (const id of Object.keys(w)) if (w[id] === "ask") { w[id] = "never"; delete q[id]; }
  if (s !== "never") {
    q[r.id] = { record: r, tries: 0, next: now, at: now, label: describeWar(r, now) };
    const ids = Object.keys(q).sort((a, b) => q[a]!.at - q[b]!.at);
    while (ids.length > QUEUE_MAX) { const old = ids.shift()!; delete q[old]; w[old] = "never"; }
  }
  w[r.id] = s;
  // forget finished wars that can't come back (not queued, not the one just seen), except the "already sent" marks
  for (const id of Object.keys(w)) if (id !== r.id && !q[id] && w[id] !== "done") delete w[id];
  if (!saveQueue(q)) { w[r.id] = "never"; } // too big for this browser's storage: it can't wait, so it is never sent
  saveWars(w);
  changed();
  return w[r.id]!;
}

function installId() {
  let id = get(INSTALL);
  if (!id) { id = crypto.randomUUID(); put(INSTALL, id); }
  return id;
}

export type LogEntry = Action | { type: "$controllers"; controllers: Record<string, "human" | "bot"> };
export const playDigest = (g: GameState) => stateDigest({ ...g, chat: undefined } as GameState);

export interface SoloRecord { id: string; seed: number; toggles: Record<string, boolean | number>; controllers: Record<string, "human" | "bot">; log: LogEntry[]; game: GameState }

/** A queued war is finished with: it was sent, given up on, or isn't allowed. Leaves it alone if it changed meanwhile. */
function settle(id: string, s: WarShare) {
  const w = wars();
  if (w[id] !== "pending") return;
  w[id] = s; saveWars(w);
  const q = queue(); delete q[id]; saveQueue(q);
  if (s === "done") put(UPLOADED + id, "1");
  changed();
}

let flushing: Promise<Record<string, string>> | null = null;

/**
 * Send every queued war that may go now: this browser says Share, the war is pending, its retry time has come and,
 * signed in, the account shares (if not, the war becomes "never"). A failure counts a try and waits (backoff); after
 * MAX_TRIES it is given up. A permanent refusal from the server ends it too. One flush at a time, so a war is never sent
 * twice at once; the server also replaces a repeat of the same war id rather than storing it twice. Failures are quiet:
 * sharing must never get in the way of playing. Returns what happened to each war, for tests.
 */
export function flushSolo(now = Date.now()): Promise<Record<string, string>> {
  const run = (flushing ?? Promise.resolve({})).then(() => flushNow(now));
  flushing = run.finally(() => { if (flushing === run) flushing = null; }) as Promise<Record<string, string>>;
  return run;
}

async function flushNow(now: number): Promise<Record<string, string>> {
  const out: Record<string, string> = {};
  if (soloChoice() !== "share") return out;
  for (const [id, e] of Object.entries(queue())) {
    if (warShare(id) !== "pending" || get(UPLOADED + id)) { if (get(UPLOADED + id)) settle(id, "done"); out[id] = "held"; continue; }
    if (e.next > now) { out[id] = "later"; continue; }
    try {
      const signedIn = !!getToken();
      if (signedIn) {
        const me = await api<{ user: { share_analytics?: boolean } }>("GET", "/me");
        if (me.user.share_analytics === false) { settle(id, "never"); out[id] = "held"; continue; }
      }
      // the choice may have changed while waiting for the account
      if (soloChoice() !== "share" || warShare(id) !== "pending") { out[id] = "held"; continue; }
      const r = e.record;
      await api("POST", "/telemetry/games", {
        id: r.id, platform: "web", appVersion: import.meta.env.VITE_APP_VERSION ?? "web", ...(signedIn ? {} : { installId: installId() }),
        seed: r.seed, toggles: r.toggles, controllers: r.controllers, actions: r.log, finalDigest: playDigest(r.game), finished: !!r.game.winner,
      });
      settle(id, "done");
      out[id] = "sent";
    } catch (err) {
      if (err instanceof ApiError && err.status >= 400 && err.status < 500 && err.status !== 401 && err.status !== 429) { settle(id, "done"); out[id] = "refused"; continue; }
      const q = queue();
      const cur = q[id];
      if (!cur) { out[id] = "held"; continue; } // emptied meanwhile (sharing turned off)
      cur.tries += 1;
      if (cur.tries >= MAX_TRIES) { settle(id, "never"); out[id] = "gave up"; continue; }
      cur.next = now + backoffMs(cur.tries);
      saveQueue(q);
      out[id] = "failed";
    }
  }
  return out;
}

/** Tests only: forget the one-time migration and any running flush. */
export function resetForTests() { migrated = false; flushing = null; listeners.clear(); }
