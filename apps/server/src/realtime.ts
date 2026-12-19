// Live updates over a WebSocket at /ws. Postgres raises an event on every game or seat change (migration 4) and on
// user events (invites, friends: notifyUser); each server instance LISTENs and forwards them to its own sockets.
// Messages only say *what* changed; clients fetch the new view over REST, so per-viewer filtering lives in one place.
//
// Client -> server: {type:"auth", token} first (within 10 s), then {type:"subscribe", game} / {type:"unsubscribe", game} / {type:"ping"}
// Server -> client: {type:"ready", user}, {type:"game", id, version?}, {type:"user", what}, {type:"pong"}, {type:"error", error}
import type { FastifyInstance } from "fastify";
import websocket from "@fastify/websocket";
import pg from "pg";
import { pool } from "./db";
import { sessionFromToken } from "./auth";

interface Conn { send(msg: unknown): void; userId: string | null; games: Set<string>; close(): void }

const byGame = new Map<string, Set<Conn>>();
const byUser = new Map<string, Set<Conn>>();
const add = (m: Map<string, Set<Conn>>, k: string, c: Conn) => { let s = m.get(k); if (!s) m.set(k, (s = new Set())); s.add(c); };
const drop = (m: Map<string, Set<Conn>>, k: string, c: Conn) => { const s = m.get(k); if (s) { s.delete(c); if (!s.size) m.delete(k); } };

/** Users with at least one open socket on this instance (presence for the friends list). */
export const onlineHere = (userId: string) => byUser.has(userId);

/** Tell a user's devices something changed for them (invite, friend request, games list). */
export async function notifyUser(userId: string, what: string, db: pg.Pool | pg.PoolClient = pool) {
  await db.query("select pg_notify('it_events', $1)", [JSON.stringify({ k: "user", id: userId, what })]);
}

/**
 * Ask every device of one user to fetch the games it has open again, because what they may see changed without the
 * game changing (a block or unblock: games.ts leaves blocked players' chat out of the view). Sent as the usual
 * {type:"game", id} with no version, which clients treat as "reload" (iOS gameChanged; the web also reloads on the
 * user event "blocks"). Only that user's sockets get it; the other players in those games hear nothing.
 */
export async function refreshUserGames(userId: string, db: pg.Pool | pg.PoolClient = pool) {
  await db.query("select pg_notify('it_events', $1)", [JSON.stringify({ k: "usergames", id: userId })]);
}

function dispatch(ev: { k: string; id: string; v?: number; what?: string }) {
  if (ev.k === "game") for (const c of byGame.get(ev.id) ?? []) c.send({ type: "game", id: ev.id, version: ev.v });
  if (ev.k === "user") for (const c of byUser.get(ev.id) ?? []) c.send({ type: "user", what: ev.what });
  if (ev.k === "usergames") for (const c of byUser.get(ev.id) ?? []) for (const g of c.games) c.send({ type: "game", id: g });
}

let listener: pg.Client | null = null;
let stopping = false;
async function listen(log: (m: string, e?: unknown) => void) {
  if (stopping) return;
  const client = new pg.Client({ connectionString: process.env.DATABASE_URL ?? "postgres://game:game@localhost:5432/game_dev" });
  client.on("notification", (n) => { try { dispatch(JSON.parse(n.payload ?? "{}")); } catch { /* malformed: ignore */ } });
  client.on("error", (e) => { log("event listener lost; reconnecting", e); listener = null; client.end().catch(() => {}); setTimeout(() => void listen(log), 2000); });
  try {
    await client.connect();
    await client.query("listen it_events");
    listener = client;
  } catch (e) { log("event listener failed to start; retrying", e); setTimeout(() => void listen(log), 2000); }
}

export async function registerRealtime(app: FastifyInstance) {
  await app.register(websocket, { options: { maxPayload: 4096 } });
  stopping = false;
  await listen((m, e) => app.log.warn({ err: e }, m));
  app.addHook("onClose", async () => { stopping = true; await listener?.end().catch(() => {}); listener = null; });

  app.get("/ws", { websocket: true }, (socket) => {
    const conn: Conn = {
      userId: null, games: new Set(),
      send: (msg) => { if (socket.readyState === 1) socket.send(JSON.stringify(msg)); },
      close: () => socket.close(),
    };
    const authTimer = setTimeout(() => { if (!conn.userId) { conn.send({ type: "error", error: "Sign in first" }); socket.close(4401); } }, 10_000);
    const cleanup = () => {
      clearTimeout(authTimer);
      if (conn.userId) drop(byUser, conn.userId, conn);
      for (const g of conn.games) drop(byGame, g, conn);
    };
    socket.on("close", cleanup);
    socket.on("message", async (raw: Buffer) => {
      let msg: any;
      try { msg = JSON.parse(raw.toString()); } catch { return conn.send({ type: "error", error: "Bad message" }); }
      if (msg?.type === "ping") return conn.send({ type: "pong" });
      if (msg?.type === "auth") {
        const s = typeof msg.token === "string" ? await sessionFromToken(msg.token) : null;
        if (!s) { conn.send({ type: "error", error: "Sign in again" }); return socket.close(4401); }
        if (conn.userId) drop(byUser, conn.userId, conn);
        conn.userId = s.user.id;
        add(byUser, s.user.id, conn);
        clearTimeout(authTimer);
        return conn.send({ type: "ready", user: s.user.id });
      }
      if (!conn.userId) return conn.send({ type: "error", error: "Sign in first" });
      if (msg?.type === "subscribe" && typeof msg.game === "string" && /^[0-9a-f-]{36}$/.test(msg.game)) {
        const { rowCount } = await pool.query("select 1 from seats where game_id = $1 and user_id = $2", [msg.game, conn.userId]);
        if (!rowCount) return conn.send({ type: "error", error: "You're not in this game", game: msg.game });
        if (conn.games.size >= 50) return conn.send({ type: "error", error: "Too many games open" });
        conn.games.add(msg.game);
        add(byGame, msg.game, conn);
        return conn.send({ type: "subscribed", game: msg.game });
      }
      if (msg?.type === "unsubscribe" && typeof msg.game === "string") {
        conn.games.delete(msg.game);
        drop(byGame, msg.game, conn);
        return;
      }
      conn.send({ type: "error", error: "Unknown message" });
    });
  });
}
