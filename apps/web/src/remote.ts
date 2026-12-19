import { useCallback, useEffect, useRef, useState } from "react";
import { apply, POWERS, type Action, type GameState, type PowerId } from "@game/engine";
import { api, NetworkError } from "./api";
import { connected, watchGame, watchStatus } from "./live";
import type { GameApi, RemoteInfo, Session, Controller } from "./store";

export interface GameView {
  id: string; name: string; status: "lobby" | "active" | "finished"; version: number; winner: string | null;
  inviteCode?: string; hostId: string; deadline: string | null; mine: PowerId[]; canUndo: boolean;
  config: { turnHours: number; toggles: Record<string, boolean | number>; players?: number; groups?: PowerId[][]; public?: boolean };
  seats: { power: PowerId; kind: "open" | "human" | "bot"; userName: string | null; handle?: string | null; userId?: string | null; cpuFill?: boolean }[];
  state: GameState | null;
}
const RANDOM = new Set(["fight", "retreat", "raid", "research"]);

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
  const outbox = useRef<{ action?: Action; undo?: true; requestId: string }[]>([]);
  const stalled = useRef(false);
  /** The newest game version the server announced while orders were in flight (those notes are not acted on then). */
  const heard = useRef(-1);
  const [offline, setOffline] = useState(false);
  const [live, setLive] = useState(true);
  useEffect(() => watchStatus(setLive), []);

  const say = useCallback((m: string) => { setToast(m); setTimeout(() => setToast((t) => (t === m ? null : t)), 3200); }, []);
  const adopt = useCallback((v: GameView) => { known.current = v.version; setView(v); setGame(v.state); }, []);
  const reload = useCallback(async () => { try { adopt(await api<GameView>("GET", `/games/${id}`)); } catch (e: any) { say(e.message); } }, [id, adopt, say]);

  useEffect(() => { void reload(); }, [reload]);
  // Live: the server pushes a note when the game changes. While the socket is down, poll every 15 s instead.
  useEffect(() => {
    // While orders are in flight a note is remembered, not acted on: the outbox reloads once it is idle (see pump).
    const check = async (version?: number) => {
      if (busy.current) { if (version !== undefined) heard.current = Math.max(heard.current, version); return; }
      try {
        const v = version ?? (await api<{ version: number }>("GET", `/games/${id}/version`)).version;
        if (v !== known.current) { if (busy.current) heard.current = Math.max(heard.current, v); else await reload(); }
      } catch { /* offline: try again later */ }
    };
    const stop = watchGame(id, (v) => void check(v));
    const t = setInterval(() => { if (!connected()) void check(); }, 15000);
    return () => { stop(); clearInterval(t); };
  }, [id, reload]);

  // Sends the outbox one order at a time. With no connection it stops and keeps the orders (the board keeps the moves
  // already shown) until the player taps Retry: the same request ids go again, so nothing is applied twice.
  const pump = useCallback(() => {
    chain.current = chain.current.then(async () => {
      while (outbox.current.length && !stalled.current) {
        const next = outbox.current[0]!;
        try {
          adopt(await api<GameView>("POST", next.undo ? `/games/${id}/undo` : `/games/${id}/action`, next.undo ? undefined : { action: next.action, requestId: next.requestId }));
          outbox.current.shift();
        } catch (e: any) {
          // an undo has no request id, so it is never sent twice: a lost one is dropped and the player undoes again
          // (it may still have been applied, so the game is reloaded once the player taps Retry, before they undo again)
          if (e instanceof NetworkError) { if (next.undo) { outbox.current.shift(); heard.current = Infinity; } stalled.current = true; setOffline(true); break; }
          outbox.current.shift();
          say(e.message); await reload();
        }
      }
      // Idle again: if the game changed after the last answer was made (another player's chat, a hide) or a lost undo
      // leaves the game unknown, load it now. Orders queued meanwhile skip this: their own answers bring the game.
      if (!outbox.current.length && !stalled.current && heard.current > known.current) {
        try { const v = await api<GameView>("GET", `/games/${id}`); if (!outbox.current.length) { heard.current = -1; adopt(v); } }
        catch { /* still unreachable: the next note, poll or Retry tries again */ }
      }
      busy.current = outbox.current.length; setPending(outbox.current.length);
    });
  }, [id, adopt, say, reload]);
  const send = useCallback((o: { action?: Action; undo?: true }) => {
    outbox.current.push({ ...o, requestId: crypto.randomUUID() });
    busy.current = outbox.current.length; setPending(outbox.current.length);
    pump();
  }, [pump]);
  const retry = useCallback(() => { stalled.current = false; setOffline(false); pump(); }, [pump]);

  const act = useCallback((a: Action, quiet = false): boolean => {
    if (!game) return false;
    if (!RANDOM.has(a.type)) {
      try { setGame(apply(game, a)); } catch (e: any) { if (!quiet) say(e.message); return false; }
    }
    send({ action: a });
    return true;
  }, [game, say, send]);

  const undo = useCallback(() => send({ undo: true }), [send]);

  // name plus handle, so two players with the same display name can be told apart ("Ann (@ann_1234)"); iOS: bridge seatName
  const seatName = (s?: GameView["seats"][number]) => !s?.userName ? null : s.handle ? `${s.userName} (@${s.handle})` : s.userName;
  const names = Object.fromEntries(POWERS.map((p) => [p, seatName(view?.seats.find((s) => s.power === p))])) as Record<PowerId, string | null>;
  const controllers = Object.fromEntries(POWERS.map((p) => [p, (view?.seats.find((s) => s.power === p)?.kind === "bot" ? "bot" : "human") as Controller])) as Record<PowerId, Controller>;
  const session: Session | null = game ? { game, history: view?.canUndo ? [game] : [], controllers } : null;
  const gameApi: GameApi = { session, act, undo, quit: onExit, toast, say, setController: () => {}, isBot: false };
  const remote: RemoteInfo = { mine: view?.mine ?? [], names, deadline: view?.deadline ?? null, inviteCode: view?.inviteCode, onExit, pending, live, offline: offline ? { retry } : null };
  return { api: gameApi, remote, view, reload };
}
