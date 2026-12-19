// Gameplay sharing for solo (local) games: when a war ends, upload its seed, settings, who played each power (human or
// CPU), every move (never chat) and the result, so balance and the bots can be studied (server: apps/server/src/analytics.ts).
// Each upload also carries the platform ("web") and the app version. Signed out, it carries a random install id made on
// this device; signed in, the server files it under the account's random gameplay id instead. No name or email is sent.
//
// Nothing is uploaded until the player chooses. The choice is per device (`soloChoice`): undecided, share or don't share.
// An upload happens only when this device says Share AND, when signed in, the account's "Share gameplay data" is on.
// Only wars that finished while Share was on (or that were waiting for the first answer when Share was chosen) are ever
// sent. Turning sharing off deletes the install id and drops every waiting upload for good. iOS twin: SoloSharing.swift.
import { stateDigest } from "@game/scenarios";
import type { Action, GameState } from "@game/engine";
import { api, ApiError, getToken } from "./api";

export type SoloChoice = "share" | "dont" | null;
/** Per war: "ask" waits for the first answer, "pending" may upload (and retries), "never" and "done" never upload. */
export type WarShare = "ask" | "pending" | "never" | "done";

const CHOICE = "ironTide.soloSharing";
/** Before the ask-first change: "0" (off, from the account panel) or "1". Only an explicit "0" is carried over. */
const LEGACY = "ironTide.shareGameplay";
const INSTALL = "ironTide.installId";
const WARS = "ironTide.soloShareWars";
/** Before the ask-first change: `ironTide.uploaded.<war id>` marked a war already uploaded. */
const UPLOADED = "ironTide.uploaded.";

const get = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const put = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* storage full or blocked */ } };
const del = (k: string) => { try { localStorage.removeItem(k); } catch { /* blocked */ } };
function keys(): string[] { try { return Array.from({ length: localStorage.length }, (_, i) => localStorage.key(i)!).filter(Boolean); } catch { return []; } }

function wars(): Record<string, WarShare> { try { return JSON.parse(get(WARS) ?? "{}") ?? {}; } catch { return {}; } }
const saveWars = (w: Record<string, WarShare>) => put(WARS, JSON.stringify(w));

let migrated = false;
/** One-time move from the old keys: an explicit old "0" stays off; "1" or nothing counts as not chosen yet. */
function migrate() {
  if (migrated) return;
  migrated = true;
  const w = wars();
  for (const k of keys()) if (k.startsWith(UPLOADED)) { const id = k.slice(UPLOADED.length); w[id] ??= "done"; del(k); }
  const old = get(LEGACY);
  if (old !== null) {
    del(LEGACY);
    // no change event here: this runs inside reads, possibly while React renders
    if (old === "0" && get(CHOICE) === null) { put(CHOICE, "dont"); del(INSTALL); for (const id of Object.keys(w)) w[id] = "never"; }
  }
  saveWars(w);
}

const listeners = new Set<() => void>();
/** Called whenever the choice or a war's state changes (the setup screen, settings, account panel and prompt follow it). */
export function onSoloSharing(f: () => void) { listeners.add(f); return () => { listeners.delete(f); }; }
const changed = () => listeners.forEach((f) => f());

/** This device's answer: null until the player has chosen. */
export function soloChoice(): SoloChoice {
  migrate();
  const c = get(CHOICE);
  return c === "share" || c === "dont" ? c : null;
}

/**
 * The player chose. Share releases the war waiting for the first answer (if any). Don't share deletes the install id and
 * turns every waiting or retrying upload into "never", so those wars are never sent, even if sharing is turned on again.
 */
export function setSoloChoice(c: "share" | "dont") {
  migrate();
  put(CHOICE, c);
  const w = wars();
  if (c === "dont") {
    del(INSTALL);
    for (const id of Object.keys(w)) w[id] = "never";
  } else {
    for (const id of Object.keys(w)) if (w[id] === "ask") w[id] = "pending";
  }
  saveWars(w);
  changed();
}

/**
 * The account's "Share gameplay data" switch changed (Account.tsx). Off also turns this device's solo sharing off, so a
 * later sign-out doesn't start uploading; on never turns this device on (the account panel shows when they disagree).
 */
export function setSharing(accountOn: boolean) {
  if (!accountOn && soloChoice() !== "dont") setSoloChoice("dont");
}

export function warShare(id: string): WarShare | undefined { migrate(); return wars()[id]; }

/**
 * A finished war, seen for the first time, takes its state from the choice at that moment: share → pending,
 * don't → never, not chosen → ask. Only the latest war waits for an answer (an older unanswered one becomes never),
 * and wars that can no longer come back (web keeps one save) are forgotten.
 */
export function noteFinished(id: string): WarShare {
  const w = wars();
  if (w[id]) return w[id];
  const c = soloChoice();
  const s: WarShare = c === "share" ? "pending" : c === "dont" ? "never" : "ask";
  saveWars({ [id]: s });
  changed();
  return s;
}

function installId() {
  let id = get(INSTALL);
  if (!id) { id = crypto.randomUUID(); put(INSTALL, id); }
  return id;
}

export type LogEntry = Action | { type: "$controllers"; controllers: Record<string, "human" | "bot"> };
export const playDigest = (g: GameState) => stateDigest({ ...g, chat: undefined } as GameState);

export interface SoloRecord { id: string; seed: number; toggles: Record<string, boolean | number>; controllers: Record<string, "human" | "bot">; log: LogEntry[]; game: GameState }

const setWar = (id: string, s: WarShare) => { const w = wars(); if (w[id] === "pending") { w[id] = s; saveWars(w); changed(); } };
let inFlight: string | null = null;

/**
 * Upload a finished solo war if it may go: this device says Share, the war is pending, and (signed in) the account shares.
 * Signed in with the account's sharing off, the war becomes "never". A failure leaves it pending, to try again the next
 * time the war is loaded or the choice changes, but only while Share stays on. Failures are quiet: sharing must never get
 * in the way of playing. Returns what happened, for tests.
 */
export async function uploadSolo(r: SoloRecord): Promise<"sent" | "held" | "failed"> {
  if (soloChoice() !== "share" || warShare(r.id) !== "pending" || inFlight === r.id) return "held";
  inFlight = r.id;
  try {
    const signedIn = !!getToken();
    if (signedIn) {
      const me = await api<{ user: { share_analytics?: boolean } }>("GET", "/me");
      if (me.user.share_analytics === false) { setWar(r.id, "never"); return "held"; }
    }
    // the choice may have changed while waiting for the account
    if (soloChoice() !== "share" || warShare(r.id) !== "pending") return "held";
    await api("POST", "/telemetry/games", {
      id: r.id, platform: "web", appVersion: import.meta.env.VITE_APP_VERSION ?? "web", ...(signedIn ? {} : { installId: installId() }),
      seed: r.seed, toggles: r.toggles, controllers: r.controllers, actions: r.log, finalDigest: playDigest(r.game), finished: !!r.game.winner,
    });
    setWar(r.id, "done");
    return "sent";
  } catch (e) {
    // the server turned this war down for good (it didn't replay, say): stop trying
    if (e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 401 && e.status !== 429) setWar(r.id, "done");
    return "failed"; // offline or no server here: stays pending
  }
  finally { inFlight = null; }
}

/** Tests only: forget the one-time migration so a test can start from old keys. */
export function resetForTests() { migrated = false; inFlight = null; listeners.clear(); }
