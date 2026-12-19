// One WebSocket to the server for live updates (see apps/server/src/realtime.ts). It reconnects with backoff, signs in
// with the current access token, and re-subscribes to the games that are open. Callers fall back to slow polling
// while `connected()` is false.
import { apiBase, getToken } from "./api";

type GameListener = (version?: number) => void;
type UserListener = (what: string) => void;
const games = new Map<string, Set<GameListener>>();
const users = new Set<UserListener>();
let ws: WebSocket | null = null;
let ready = false;
let retry = 0;
let timer: ReturnType<typeof setTimeout> | null = null;

function url() {
  const base = apiBase();
  const abs = base.startsWith("http") ? base : `${location.origin}${base}`;
  return abs.replace(/^http/, "ws") + "/ws";
}
const send = (m: unknown) => { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };

function connect() {
  if (ws || !getToken() || (!games.size && !users.size)) return;
  const sock = new WebSocket(url());
  ws = sock;
  sock.onopen = () => send({ type: "auth", token: getToken() });
  sock.onmessage = (e) => {
    let m: any; try { m = JSON.parse(e.data); } catch { return; }
    if (m.type === "ready") { setReady(true); retry = 0; for (const id of games.keys()) send({ type: "subscribe", game: id }); }
    else if (m.type === "game") for (const f of games.get(m.id) ?? []) f(m.version);
    else if (m.type === "user") for (const f of users) f(m.what);
  };
  sock.onclose = () => {
    if (ws === sock) { ws = null; setReady(false); }
    if (!games.size && !users.size) return;
    // The access token may have expired: the next api() call refreshes it; reconnect with backoff either way.
    timer = setTimeout(connect, Math.min(30_000, 1000 * 2 ** retry++));
  };
}
function maybeClose() {
  if (games.size || users.size) return;
  if (timer) clearTimeout(timer);
  ws?.close(); ws = null; setReady(false);
}

export const connected = () => ready;
const statusL = new Set<(up: boolean) => void>();
const setReady = (up: boolean) => { if (ready === up) return; ready = up; for (const f of statusL) f(up); };
/** Called when the live connection comes up or drops (the header shows "Reconnecting…" while it is down). */
export function watchStatus(f: (up: boolean) => void): () => void { statusL.add(f); return () => { statusL.delete(f); }; }

/** Call `f` whenever the game changes on the server. Returns the unsubscribe function. */
export function watchGame(id: string, f: GameListener): () => void {
  let set = games.get(id);
  if (!set) { games.set(id, (set = new Set())); send({ type: "subscribe", game: id }); }
  set.add(f);
  connect();
  return () => {
    set!.delete(f);
    if (!set!.size) { games.delete(id); send({ type: "unsubscribe", game: id }); }
    maybeClose();
  };
}

/** Call `f` on account events (invites, friend requests, games list changes). */
export function watchUser(f: UserListener): () => void {
  users.add(f);
  connect();
  return () => { users.delete(f); maybeClose(); };
}
