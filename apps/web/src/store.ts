import { useCallback, useEffect, useRef, useState } from "react";
import type { ChatSafety } from "./safety";
import { isCinematicBusy } from "./combat3d/busy";
import { recordFinishedWar, humansOf } from "./profileStore";
import { flushSolo, noteFinished, onSoloSharing, type LogEntry, type SoloRecord } from "./telemetry";
import { apply, botDefenderDive, botAction, cancelOrder, cancelOrders, droppedSummary, newGame, EngineError, POWERS, type Action, type GameState, type PowerId } from "@game/engine";

export type Controller = "human" | "bot";
export interface Session {
  /** Identifies this war in the profile. Old saves get one when they finish. */ id?: string; game: GameState; history: GameState[];
  /** acts[i] is the action applied on history[i]; lets a single planned move be cancelled */ acts?: Action[]; controllers: Record<PowerId, Controller>;
  /** For gameplay sharing (telemetry.ts): how the war began and every move since (no chat). Absent in old saves. */
  seed?: number; toggles?: NewGameConfig["toggles"]; startControllers?: Record<PowerId, Controller>; log?: LogEntry[];
  /** False once the log can no longer replay the game exactly (a cancelled order rewrote the turn). */ logOk?: boolean;
}
export interface NewGameConfig {
  seed: number; controllers: Record<PowerId, Controller>;
  toggles: { research: boolean; power_abilities: boolean; loot: boolean; neutral_penalty: boolean; panama_canal: boolean; suez_canal: boolean; impassable_borders?: boolean; arctic_winter?: boolean };
}
const KEY = "ironTide.save.v1";
/** Bump whenever starting setup or rules change so older saves prompt for a new game. */
export const SAVE_REV = 3;
export let staleSave = false;

export function load(): Session | null {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as Session & { rev?: number };
    if (s.game?.version !== 1) return null;
    if (s.rev !== SAVE_REV) { staleSave = true; return null; }
    return s;
  } catch { return null; }
}
export function create(cfg: NewGameConfig): Session {
  return { id: `w${Date.now().toString(36)}${cfg.seed}`, game: newGame(cfg.seed, cfg.toggles), history: [], controllers: cfg.controllers,
    seed: cfg.seed, toggles: cfg.toggles, startControllers: cfg.controllers, log: [], logOk: true };
}
export const defaultConfig = (): NewGameConfig => ({
  seed: Math.floor(Math.random() * 1e9),
  controllers: Object.fromEntries(POWERS.map((p) => [p, "human"])) as Record<PowerId, Controller>,
  toggles: { research: true, power_abilities: true, loot: true, neutral_penalty: true, panama_canal: true, suez_canal: true, impassable_borders: true, arctic_winter: true },
});

/** A finished war that can be shared (its log still replays exactly), or null. */
export function soloRecordOf(s: Session | null): SoloRecord | null {
  if (!s?.game.winner || !s.id || !s.log || !s.logOk || s.seed === undefined || !s.toggles || !s.startControllers) return null;
  return { id: s.id, seed: s.seed, toggles: s.toggles, controllers: s.startControllers, log: s.log, game: s.game };
}

const NO_UNDO = new Set(["fight", "retreat", "raid", "research"]);
/** Undo takes back the latest move (never a controller change: those stay in effect). */
function dropLast(log?: LogEntry[]): LogEntry[] | undefined {
  if (!log) return log;
  for (let i = log.length - 1; i >= 0; i--) if (log[i]!.type !== "$controllers") return [...log.slice(0, i), ...log.slice(i + 1)];
  return log;
}

export function useGame() {
  const [session, setSession] = useState<Session | null>(() => load());
  const [toast, setToast] = useState<string | null>(null);
  const ref = useRef(session);
  ref.current = session;

  useEffect(() => {
    if (session) { try { localStorage.setItem(KEY, JSON.stringify({ ...session, history: [], acts: [], rev: SAVE_REV })); } catch { /* quota */ } }
    else localStorage.removeItem(KEY);
  }, [session]);

  // a finished war goes into the profile (on this device only) the moment it ends
  const warId = session?.id ?? (session?.game.winner ? `legacy-${session.game.round}-${session.game.winner}-${session.game.log.length}` : undefined);
  useEffect(() => {
    if (session?.game.winner && warId) { try { recordFinishedWar(session.game, humansOf(session.controllers), warId); } catch { /* the profile is a nicety; never break the game */ } }
    // gameplay sharing asks first (telemetry.ts): the war gets its sharing state now, from the choice at this moment
    const rec = soloRecordOf(session);
    if (rec) { noteFinished(rec); void flushSolo(); }
  }, [session?.game.winner, warId]); // eslint-disable-line react-hooks/exhaustive-deps

  // queued wars (kept apart from the save) go when they may: at launch, back online, after an answer, and on retry times
  useEffect(() => {
    const send = () => { void flushSolo(); };
    send();
    window.addEventListener("online", send);
    const off = onSoloSharing(send);
    const t = setInterval(send, 60_000);
    return () => { off(); clearInterval(t); window.removeEventListener("online", send); };
  }, []);

  const say = useCallback((m: string) => { setToast(m); setTimeout(() => setToast((t) => (t === m ? null : t)), 3200); }, []);

  const act = useCallback((a: Action, quiet = false): boolean => {
    const cur = ref.current;
    if (!cur) return false;
    try {
      let game = apply(cur.game, a);
      game = botDefenderDive(game, a, (p) => cur.controllers[p] === "bot");
      const history = a.type === "chat" ? cur.history : NO_UNDO.has(a.type) ? [] : [...cur.history.slice(-80), cur.game];
      const finalHist = a.type === "endPhase" && game.active !== cur.game.active ? [] : history;
      const acts = a.type === "chat" ? cur.acts ?? [] : finalHist.length ? [...(cur.acts ?? []), a].slice(-finalHist.length) : [];
      const log = a.type === "chat" || !cur.log ? cur.log : [...cur.log, a];
      const next = { ...cur, game, acts, history: finalHist, log };
      ref.current = next; setSession(next);
      return true;
    } catch (e) {
      if (!quiet) say(e instanceof EngineError ? e.message : "Something went wrong");
      return false;
    }
  }, [say]);

  const undo = useCallback(() => {
    const cur = ref.current;
    if (!cur || !cur.history.length) return;
    const game = { ...cur.history[cur.history.length - 1]!, chat: cur.game.chat }; // chat survives undo
    const next = { ...cur, game, history: cur.history.slice(0, -1), acts: (cur.acts ?? []).slice(0, cur.history.length - 1), log: dropLast(cur.log) };
    ref.current = next; setSession(next);
  }, []);

  /** Cancel one planned order; later orders that depend on it are cancelled too and the player is told which. */
  const cancelAt = useCallback((i: number | number[], onLoadCancelled?: (transportId: string, game: GameState) => void): boolean => {
    const cur = ref.current;
    if (!cur) return false;
    try {
      const r = Array.isArray(i) ? cancelOrders(cur.game, cur.history, cur.acts ?? [], i) : cancelOrder(cur.game, cur.history, cur.acts ?? [], i);
      const next = { ...cur, game: r.game, history: r.history, acts: r.acts, logOk: false };
      ref.current = next; setSession(next);
      if (r.dropped.length) say(droppedSummary(cur.game, r.dropped));
      if (r.returnTo) onLoadCancelled?.(r.returnTo, r.game);
      return true;
    } catch (e) { say(e instanceof EngineError ? e.message : "That order can't be cancelled"); return false; }
  }, [say]);

  const start = useCallback((cfg: NewGameConfig) => { staleSave = false; const s = create(cfg); ref.current = s; setSession(s); }, []);
  const quit = useCallback(() => { ref.current = null; setSession(null); }, []);
  const setController = useCallback((p: PowerId, c: Controller) => {
    const cur = ref.current; if (!cur) return;
    const next = { ...cur, controllers: { ...cur.controllers, [p]: c }, log: cur.log ? [...cur.log, { type: "$controllers" as const, controllers: { [p]: c } }] : cur.log };
    ref.current = next; setSession(next);
  }, []);

  // Bots take their turns one step at a time so you can watch.
  const game = session?.game;
  const isBot = !!session && !game!.winner && session.controllers[game!.active] === "bot";
  useEffect(() => {
    if (!isBot) return;
    let t: ReturnType<typeof setTimeout>;
    const step = () => {
      if (isCinematicBusy()) { t = setTimeout(step, 250); return; } // let a battle scene finish first
      const cur = ref.current; if (!cur) return;
      const a = botAction(cur.game);
      if (!act(a, true)) {
        if (!act({ type: "endPhase" }, true) && cur.game.phase === "combat") {
          const loc = cur.game.battles && Object.keys(cur.game.battles)[0];
          if (loc) act({ type: "retreat", loc }, true);
        }
      }
    };
    t = setTimeout(step, game!.phase === "combat" ? 450 : 90);
    return () => clearTimeout(t);
  }, [isBot, game, act]);

  return { session, act, undo, cancelAt, start, quit, toast, say, setController, isBot };
}

export interface RemoteInfo { mine: PowerId[]; names: Record<PowerId, string | null>; deadline: string | null; inviteCode?: string; onExit: () => void; /** Orders sent and not yet answered by the server. */ pending?: number;
  /** A phase advance is on its way to the server: further advances are ignored until it is answered (remote.ts advanceTiming). */ advancing?: boolean;
  /** False while the live connection is down (it reconnects by itself). */ live?: boolean;
  /** An order could not reach the server: it is kept, and `retry` sends it again (applied once on the server). `title` and
   * `body` say what is waiting (offlineText.ts, shared with iOS). */ offline?: { retry: () => void; title: string; body: string } | null
  /** Report and block in the chat (safety.ts). */ safety?: ChatSafety }
export interface GameApi {
  session: Session | null; act: (a: Action, quiet?: boolean) => boolean; undo: () => void; cancelAt?: (i: number | number[], onLoadCancelled?: (transportId: string, game: GameState) => void) => boolean; quit: () => void;
  toast: string | null; say: (m: string) => void; setController: (p: PowerId, c: Controller) => void; isBot: boolean;
}
