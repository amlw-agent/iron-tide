import { useCallback, useEffect, useRef, useState } from "react";
import { apply, POWERS, type Action, type GameState, type PowerId } from "@game/engine";
import { api } from "./api";
import { connected, watchGame } from "./live";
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
  /** A live change arrived while a move or undo was in flight (e.g. a moderator hid a message): check again after. */
  const missed = useRef(false);
  const chain = useRef<Promise<unknown>>(Promise.resolve());

  const say = useCallback((m: string) => { setToast(m); setTimeout(() => setToast((t) => (t === m ? null : t)), 3200); }, []);
  const adopt = useCallback((v: GameView) => { known.current = v.version; setView(v); setGame(v.state); }, []);
  const reload = useCallback(async () => { try { adopt(await api<GameView>("GET", `/games/${id}`)); } catch (e: any) { say(e.message); } }, [id, adopt, say]);

  useEffect(() => { void reload(); }, [reload]);
  // Live: the server pushes a note when the game changes. While the socket is down, poll every 15 s instead.
  useEffect(() => {
    const check = async (version?: number) => {
      if (busy.current) { missed.current = true; return; }
      try {
        const v = version ?? (await api<{ version: number }>("GET", `/games/${id}/version`)).version;
        if (v !== known.current) { if (busy.current) missed.current = true; else await reload(); }
      } catch { /* offline: try again later */ }
    };
    const stop = watchGame(id, (v) => void check(v));
    const t = setInterval(() => { if (!connected()) void check(); }, 15000);
    return () => { stop(); clearInterval(t); };
  }, [id, reload]);

  const act = useCallback((a: Action, quiet = false): boolean => {
    if (!game) return false;
    if (!RANDOM.has(a.type)) {
      try { setGame(apply(game, a)); } catch (e: any) { if (!quiet) say(e.message); return false; }
    }
    busy.current++;
    chain.current = chain.current.then(async () => {
      try { adopt(await api<GameView>("POST", `/games/${id}/action`, { action: a })); }
      catch (e: any) { say(e.message); missed.current = false; await reload(); }
      finally { busy.current--; }
      // The answer may predate a change made meanwhile (another player, or a moderator's hide): fetch it now.
      if (!busy.current && missed.current) { missed.current = false; await reload(); }
    });
    return true;
  }, [game, id, adopt, say, reload]);

  const undo = useCallback(() => {
    busy.current++;
    chain.current = chain.current.then(async () => {
      try { adopt(await api<GameView>("POST", `/games/${id}/undo`)); } catch (e: any) { say(e.message); }
      finally { busy.current--; }
      if (!busy.current && missed.current) { missed.current = false; await reload(); }
    });
  }, [id, adopt, say, reload]);

  const names = Object.fromEntries(POWERS.map((p) => [p, view?.seats.find((s) => s.power === p)?.userName ?? null])) as Record<PowerId, string | null>;
  const controllers = Object.fromEntries(POWERS.map((p) => [p, (view?.seats.find((s) => s.power === p)?.kind === "bot" ? "bot" : "human") as Controller])) as Record<PowerId, Controller>;
  const session: Session | null = game ? { game, history: view?.canUndo ? [game] : [], controllers } : null;
  const gameApi: GameApi = { session, act, undo, quit: onExit, toast, say, setController: () => {}, isBot: false };
  const remote: RemoteInfo = { mine: view?.mine ?? [], names, deadline: view?.deadline ?? null, inviteCode: view?.inviteCode, onExit };
  return { api: gameApi, remote, view, reload };
}
