import { useCallback, useEffect, useRef, useState } from "react";
import { apply, POWERS, type Action, type GameState, type PowerId } from "@game/engine";
import { api, ApiError, NetworkError } from "./api";
import { clearGameOutboxes, loadOutbox, saveOutbox, type StoredOrder } from "./outboxStore";
import { firstUnsent, offlineText } from "./offlineText";
import { connected, watchGame, watchStatus, watchUser } from "./live";
import { seatAuthor, type ChatSafety } from "./safety";
import type { GameApi, RemoteInfo, Session, Controller } from "./store";

export interface GameView {
  id: string; name: string; status: "lobby" | "active" | "finished"; version: number; winner: string | null;
  inviteCode?: string; hostId: string; deadline: string | null; mine: PowerId[]; canUndo: boolean;
  config: { turnHours: number; toggles: Record<string, boolean | number>; players?: number; groups?: PowerId[][]; public?: boolean };
  seats: { power: PowerId; kind: "open" | "human" | "bot"; userName: string | null; handle?: string | null; userId?: string | null; cpuFill?: boolean;
    /** A player you have blocked (only ever your own blocks; P1). */ blockedByYou?: boolean }[];
  state: GameState | null;
  /** Public lobbies only: "expired" once its time for joining ran out (no longer in Open games or Find a game). */
  publicListing?: "listed" | "expired";
}
const RANDOM = new Set(["fight", "retreat", "raid", "research"]);
/** Orders that move the game to its next phase. iOS: bridge.ts ADVANCE. */
const ADVANCE = new Set(["endPhase", "research"]);
/** Where the game was when an advance was given; the server ignores the advance if the game has left that phase. */
export type ExpectPhase = Pick<GameState, "phase" | "round" | "active">;
/**
 * After an advance, further advances are ignored until the server answers (or fails, or `timeout` ms pass, so nothing
 * stays stuck) and for at least `gap` ms: a double click or Enter pressed twice moves on once, even when the second
 * press lands on the next phase's button, which takes the first one's place. Purchases are never held back.
 * Mutable for tests.
 */
export const advanceTiming = { gap: 600, timeout: 8000 };

/** Online play: the server is authoritative; deterministic actions are applied optimistically, dice are rolled server-side. */
export function useRemoteGame(id: string, onExit: () => void): { api: GameApi; remote: RemoteInfo; view: GameView | null; reload: () => Promise<void> } {
  const [view, setView] = useState<GameView | null>(null);
  const [game, setGame] = useState<GameState | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const known = useRef(-1);
  const busy = useRef(0);
  const [pending, setPending] = useState(0); // orders sent or queued and not yet answered, for "Waiting for server…"
  const chain = useRef<Promise<unknown>>(Promise.resolve());
  /** Orders not yet accepted by the server, in order. Each keeps its request id, so sending one again is applied once. */
  const outbox = useRef<StoredOrder[]>([]);
  /** This player's account id (from the game's seats) and the latest server state, for the kept outbox (outboxStore.ts). */
  const uid = useRef<string | null>(null);
  const restored = useRef(false);
  const latest = useRef<GameState | null>(null);
  /** The advance waiting for its answer (see advanceTiming). */
  const adv = useRef<{ id: string; at: number; timer: ReturnType<typeof setTimeout> } | null>(null);
  const [advancing, setAdvancing] = useState(false);
  const stalled = useRef(false);
  /** The newest game version the server announced while orders were in flight (those notes are not acted on then). */
  const heard = useRef(-1);
  const [offline, setOffline] = useState(false);
  const [live, setLive] = useState(true);
  useEffect(() => watchStatus(setLive), []);

  const say = useCallback((m: string) => { setToast(m); setTimeout(() => setToast((t) => (t === m ? null : t)), 3200); }, []);
  /** Keeps the orders (and undos) not yet answered in this tab, so a reload sends them again with the same request ids. */
  const persist = useCallback(() => { if (uid.current) saveOutbox(uid.current, id, outbox.current); }, [id]);
  const adopt = useCallback((v: GameView) => {
    known.current = v.version; latest.current = v.state; setView(v); setGame(v.state);
    uid.current = v.seats.find((s) => v.mine.includes(s.power) && s.userId)?.userId ?? uid.current;
    if (v.status === "finished" || v.state?.winner) clearGameOutboxes(id); // nothing left to send in a finished war
  }, [id]);
  const reload = useCallback(async () => {
    try { adopt(await api<GameView>("GET", `/games/${id}`)); }
    catch (e: any) {
      if (e instanceof ApiError && (e.status === 403 || e.status === 404)) clearGameOutboxes(id); // left, or gone
      say(e.message);
    }
  }, [id, adopt, say]);

  // Live: the server pushes a note when the game changes. While the socket is down, poll every 15 s instead.
  useEffect(() => {
    // While orders are in flight a note is remembered, not acted on: the outbox reloads once it is idle (see pump).
    // A note without a version (a block or unblock reloads every open game, realtime.ts refreshUserGames) or a poll can't
    // be compared yet: it is remembered as "load once idle" (Infinity), so nothing heard in flight is lost.
    const check = async (version?: number) => {
      if (busy.current) { heard.current = version === undefined ? Infinity : Math.max(heard.current, version); return; }
      try {
        const v = version ?? (await api<{ version: number }>("GET", `/games/${id}/version`)).version;
        if (v !== known.current) { if (busy.current) heard.current = Math.max(heard.current, v); else await reload(); }
      } catch { /* offline: try again later */ }
    };
    const stop = watchGame(id, (v) => void check(v));
    const t = setInterval(() => { if (!connected()) void check(); }, 15000);
    return () => { stop(); clearInterval(t); };
  }, [id, reload]);
  // A block or unblock made on any of this player's devices changes which messages the server sends: fetch again.
  // While orders are in flight (or stalled offline) it is remembered and loaded once the outbox is idle, or after Retry.
  useEffect(() => watchUser((what) => { if (what === "blocks") { if (busy.current) heard.current = Infinity; else void reload(); } }), [reload]);

  /** Takes advances again: at once (timeout), or once the minimum gap since the advance has passed (answer, failure). */
  const release = useCallback((id: string, now = false) => {
    const a = adv.current;
    if (!a || a.id !== id) return;
    clearTimeout(a.timer);
    const end = () => { if (adv.current?.id === id) { adv.current = null; setAdvancing(false); } };
    const wait = now ? 0 : a.at + advanceTiming.gap - Date.now();
    if (wait > 0) a.timer = setTimeout(end, wait); else end();
  }, []);
  useEffect(() => () => { if (adv.current) clearTimeout(adv.current.timer); }, []);

  // Sends the outbox one order at a time. With no connection it stops and keeps the orders (the board keeps the moves
  // already shown) until the player taps Retry: the same request ids go again, so nothing is applied twice.
  const pump = useCallback(() => {
    chain.current = chain.current.then(async () => {
      while (outbox.current.length && !stalled.current) {
        const next = outbox.current[0]!;
        try {
          adopt(await api<GameView>("POST", next.undo ? `/games/${id}/undo` : `/games/${id}/action`, next.undo ? { requestId: next.requestId } : { action: next.action, requestId: next.requestId, ...(next.expect ? { expect: next.expect } : {}) }));
          outbox.current.shift(); persist();
          release(next.requestId);
        } catch (e: any) {
          // an undo is kept for Retry like any order: it carries a request id, so the server undoes once however often it is sent
          // a failure never leaves the advance buttons waiting, even for an advance queued behind this order
          if (adv.current) release(adv.current.id);
          if (e instanceof NetworkError) { stalled.current = true; setOffline(true); break; }
          outbox.current.shift(); persist();
          say(e.message); await reload();
        }
      }
      // Idle again: if the game changed after the last answer was made (another player's chat, a hide), load it now. Orders queued meanwhile skip this: their own answers bring the game.
      if (!outbox.current.length && !stalled.current && heard.current > known.current) {
        try { const v = await api<GameView>("GET", `/games/${id}`); if (!outbox.current.length) { heard.current = -1; adopt(v); } }
        catch { /* still unreachable: the next note, poll or Retry tries again */ }
      }
      busy.current = outbox.current.length; setPending(outbox.current.length);
    });
  }, [id, adopt, say, reload, release, persist]);
  const send = useCallback((o: { action?: Action; undo?: true; expect?: ExpectPhase }) => {
    const requestId = crypto.randomUUID();
    outbox.current.push({ ...o, requestId, at: Date.now() });
    persist();
    busy.current = outbox.current.length; setPending(outbox.current.length);
    if (o.action && ADVANCE.has(o.action.type)) { // marked before pump runs, so its answer always finds it
      adv.current = { id: requestId, at: Date.now(), timer: setTimeout(() => release(requestId, true), advanceTiming.timeout) };
      setAdvancing(true);
    }
    pump();
  }, [pump, release, persist]);
  const retry = useCallback(() => { stalled.current = false; setOffline(false); pump(); }, [pump]);

  // Opening the game: load it, then send again (same request ids, in order) what this tab had not had answered before a
  // reload. The server applies each request id once, so orders it already has change nothing.
  useEffect(() => {
    void (async () => {
      await reload();
      if (restored.current || !uid.current) return;
      restored.current = true;
      const kept = loadOutbox(uid.current, id);
      if (!kept.length) return;
      let shown = latest.current;
      for (const o of kept) if (shown && o.action && !RANDOM.has(o.action.type)) { try { shown = apply(shown, o.action); } catch { /* the server already has it */ } }
      if (shown && shown !== latest.current) setGame(shown);
      outbox.current = [...kept, ...outbox.current];
      busy.current = outbox.current.length; setPending(outbox.current.length);
      pump();
    })();
  }, [reload, id, pump]);

  const act = useCallback((a: Action, quiet = false): boolean => {
    if (!game) return false;
    const advance = ADVANCE.has(a.type);
    if (advance && adv.current) return false; // pressed again while the last advance is on its way: once is enough
    if (!RANDOM.has(a.type)) {
      try { setGame(apply(game, a)); } catch (e: any) { if (!quiet) say(e.message); return false; }
    }
    send(advance ? { action: a, expect: { phase: game.phase, round: game.round, active: game.active } } : { action: a });
    return true;
  }, [game, say, send]);

  const undo = useCallback(() => send({ undo: true }), [send]);

  // name plus handle, so two players with the same display name can be told apart ("Ann (@ann_1234)"); iOS: bridge seatName
  const seatName = (s?: GameView["seats"][number]) => !s?.userName ? null : s.handle ? `${s.userName} (@${s.handle})` : s.userName;
  const names = Object.fromEntries(POWERS.map((p) => [p, seatName(view?.seats.find((s) => s.power === p))])) as Record<PowerId, string | null>;
  const controllers = Object.fromEntries(POWERS.map((p) => [p, (view?.seats.find((s) => s.power === p)?.kind === "bot" ? "bot" : "human") as Controller])) as Record<PowerId, Controller>;
  const session: Session | null = game ? { game, history: view?.canUndo ? [game] : [], controllers } : null;
  const gameApi: GameApi = { session, act, undo, quit: onExit, toast, say, setController: () => {}, isBot: false };
  // Report and block: only another human player's seat (never yours, the CPU's or an empty one)
  const safety: ChatSafety | undefined = view ? { gameId: id, authorOf: (p) => seatAuthor(view.seats, view.mine, p), reload } : undefined;
  const remote: RemoteInfo = { mine: view?.mine ?? [], names, deadline: view?.deadline ?? null, inviteCode: view?.inviteCode, onExit, pending, advancing, live, offline: offline ? { retry, ...offlineText(firstUnsent(outbox.current[0]), outbox.current.length) } : null, safety };
  return { api: gameApi, remote, view, reload };
}
