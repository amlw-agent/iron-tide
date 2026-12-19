import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type pg from "pg";
import { POWERS, RULES, apply, botTurn, filterText, newGame, pendingBattles, EngineError, type Action, type ChatMessage, type GameState, type PowerId } from "@game/engine";
import { pool } from "./db";
import { AuthError, userFromRequest, type User } from "./auth";
import { recordOnlineWar } from "./accounts";
import { blockedBy, blockedWithAny } from "./safety";
import { viewerRef } from "./refs";
import { pushEnabled, pushLater, pushUser } from "./push";
import { analyticsAction, analyticsBotTurn, analyticsFinish, analyticsStart, analyticsUndo } from "./analytics";
import { mailer } from "./mailer";
import { joinOpen } from "./listing";
import { NameNotAllowed, allowedName, masked, shown, shownGame, shownGameSql, shownHandleSql, shownName, shownNameSql } from "./names";

const NO_UNDO = new Set(["fight", "retreat", "submerge", "raid", "research", "policy"]);
/** Actions that move the game to its next phase (research also leaves the research phase). */
const ADVANCE = new Set(["endPhase", "research"]);
/** Where the client thought the game was when it sent an advance. */
export interface ExpectPhase { phase?: string; round?: number; active?: string }
/**
 * An advance sent for a phase the game has already left (a double click, a second tap, a replay) is a no-op: the client
 * gets the current view instead of the game moving on twice. Only fields the client sent are compared, and a request
 * without `expect` (older clients) is never held back.
 */
export function staleAdvance(state: GameState, a: Action, expect: unknown): boolean {
  if (!ADVANCE.has(a.type) || !expect || typeof expect !== "object") return false;
  const e = expect as ExpectPhase;
  return (typeof e.phase === "string" && e.phase !== state.phase)
    || (typeof e.round === "number" && e.round !== state.round)
    || (typeof e.active === "string" && e.active !== state.active);
}
/** Tighter per-client limit for sign-in, joining by code and sending invite emails (brute force and spam). */
const authLimit = () => ({ max: Number(process.env.AUTH_RATE_LIMIT_PER_MIN ?? 10), timeWindow: "1 minute" });
const APP_URL = () => process.env.APP_URL ?? "http://localhost:5173";
type Db = pg.PoolClient;

export interface GameRow {
  id: string; name: string; status: "lobby" | "active" | "finished"; host_id: string; invite_code: string;
  /** groups: the powers each player plays (engine buildGroups), host first; absent in per-power games. */
  config: { seed: number; toggles: Record<string, boolean | number>; turnHours: number; players?: number; groups?: PowerId[][]; public?: boolean; joinHours?: number };
  state: GameState | null; version: number; history: GameState[]; turn_deadline: Date | null; warned: boolean; winner: string | null;
  created_at?: Date;
  /** A moderator's neutral name in force (name-overrides.ts); `name` stays the original. Show it with shownGame(g). */
  shown_name?: string | null;
}
export interface SeatRow {
  power: PowerId; kind: "open" | "human" | "bot"; user_id: string | null; name: string | null; email: string | null; notify: boolean | null; cpu_fill?: boolean; handle?: string | null;
  push_team_chat?: boolean | null; push_global_chat?: boolean | null;
}

/**
 * What a viewer may see of the game: never the dice state, and of other powers' research only the breakthroughs
 * already revealed in use (the owner always sees their own). The last research result is shown only to its power.
 */
export function viewerState(s: GameState | null, mine: PowerId[]): GameState | null {
  if (!s) return null;
  const tech = Object.fromEntries(POWERS.map((p) => [p, mine.includes(p) ? s.tech[p] ?? [] : (s.tech[p] ?? []).filter((t) => s.revealed?.[p]?.includes(t))])) as GameState["tech"];
  return { ...s, rng: 0, tech, lastResearch: s.lastResearch && mine.includes(s.lastResearch.power) ? s.lastResearch : undefined } as GameState;
}

/**
 * The game settings a client may see. The dice seed stays on the server: the engine's dice are a deterministic
 * stream from it, so the seed plus the public move history would let a client predict every roll.
 */
export function publicConfig(c: GameRow["config"]): Omit<GameRow["config"], "seed"> {
  const { seed: _seed, ...rest } = c;
  return rest;
}

export async function loadSeats(db: Pool | Db, gameId: string): Promise<SeatRow[]> {
  const { rows } = await db.query(
    `select s.power, s.kind, s.user_id, s.cpu_fill, ${shownNameSql()} as name, ${shownHandleSql()} as handle, u.email, u.notify, u.push_team_chat, u.push_global_chat
       from seats s left join users u on u.id = s.user_id where s.game_id = $1`, [gameId]);
  return POWERS.map((p) => rows.find((r) => r.power === p) ?? { power: p, kind: "open", user_id: null, name: null, email: null, notify: null });
}
type Pool = pg.Pool;

/** Alliance chat is only sent to players on that side (spectators see the world channel only). */
function muteChat(state: GameState | null, muted: Set<PowerId>): GameState | null {
  return state && muted.size && state.chat ? { ...state, chat: state.chat.filter((m) => !muted.has(m.from)) } : state;
}
/** Who may read a message: the world channel ("all") is for everyone at the table, alliance messages only for that side. */
function canRead(m: { from: PowerId; channel: string }, mine: PowerId[]): boolean {
  return m.channel === "all" || mine.some((p) => RULES.factions[p].team === RULES.factions[m.from].team);
}
function filterChat<T extends { chat?: { from: PowerId; channel: string }[] } | null>(state: T, mine: PowerId[]): T {
  if (!state || !state.chat) return state;
  return { ...state, chat: state.chat.filter((m) => canRead(m, mine)) };
}

/** The view with blocked players' chat removed. Every response that carries a game goes through this. */
export async function viewFor(g: GameRow, seats: SeatRow[], me: User) { return view(g, seats, me, await blockedBy(me.id)); }

function view(g: GameRow, seats: SeatRow[], me: User, blocked: Set<string> = new Set()) {
  const mine = seats.filter((s) => s.user_id === me.id).map((s) => s.power);
  const muted = new Set(seats.filter((s) => s.user_id && blocked.has(s.user_id)).map((s) => s.power));
  return {
    // The override first (shownGame), then the filter for everyone but the host (shown).
    id: g.id, name: shown(shownGame(g), g.host_id, me.id), status: g.status, version: g.version, config: publicConfig(g.config), winner: g.winner,
    // hostId and seats' userId: your own account id, anyone else's as a per-viewer reference (refs.ts)
    inviteCode: mine.length || g.host_id === me.id ? g.invite_code : undefined, hostId: viewerRef(me.id, g.host_id),
    deadline: g.turn_deadline, mine,
    // Other players' names and handles go through the name filter; your own come back as stored.
    seats: seats.map((s) => ({ power: s.power, kind: s.kind, userName: shown(s.name, s.user_id, me.id), handle: shown(s.handle ?? null, s.user_id, me.id), userId: viewerRef(me.id, s.user_id), cpuFill: !!s.cpu_fill,
      // P1: a player you have blocked (only your own blocks: nobody learns who blocked them)
      ...(s.user_id && blocked.has(s.user_id) ? { blockedByYou: true } : {}) })),
    state: muteChat(filterChat(viewerState(g.state, mine), mine), muted),
    canUndo: g.history.length > 0,
    // A public lobby is listed under Open games (and offered by Find a game) only while it is open for joining.
    publicListing: g.status === "lobby" && g.config.public ? (joinOpen(g) ? "listed" : "expired") : undefined,
  };
}

async function notifyTurn(g: GameRow, seats: SeatRow[]) {
  if (!g.state || g.state.winner) return;
  const seat = seats.find((s) => s.power === g.state!.active);
  if (!seat || seat.kind !== "human" || !seat.user_id) return;
  const f = RULES.factions[g.state.active];
  const name = shown(shownGame(g), g.host_id, seat.user_id);
  await pushUser(seat.user_id, { kind: "turn", game: g.id, title: "Your turn", body: `${f.name}, round ${g.state.round} in "${name}"` }).catch(() => {});
  if (!seat.email || seat.notify === false) return;
  await mailer.send({
    to: seat.email,
    subject: `Your turn as ${f.name} in "${name}"`,
    text: `It's your turn (${f.name}, round ${g.state.round}) in "${name}".\n\nPlay: ${APP_URL()}/?game=${g.id}\n${g.turn_deadline ? `You have until ${g.turn_deadline.toUTCString()} before your turn is passed automatically.` : ""}`,
  }).catch((e) => console.error("mail failed", e));
}
async function notifyFinished(g: GameRow, seats: SeatRow[]) {
  const told = new Set<string>();
  for (const s of seats) {
    if (s.kind !== "human" || !s.user_id || told.has(s.user_id)) continue;
    told.add(s.user_id);
    const name = shown(shownGame(g), g.host_id, s.user_id);
    await pushUser(s.user_id, { kind: "finished", game: g.id, title: "The war is over", body: `"${name}": ${g.state!.winner} win` }).catch(() => {});
    if (!s.email || s.notify === false) continue;
    await mailer.send({ to: s.email, subject: `"${name}" is over: ${g.state!.winner} win`, text: `${g.state!.winReason ?? ""}\n\nSee the final map: ${APP_URL()}/?game=${g.id}` }).catch(() => {});
  }
}

/** A player gets at most one chat push per game and channel in this many seconds; the rest of a burst is skipped. */
export const CHAT_PUSH_GAP_S = 30;
const CHAT_PUSH_CHARS = 180;

/**
 * Push a new chat message to the players who may read it and turned that channel on (team chat on by default, global
 * chat off). Never to the sender (any of their seats), the CPU, empty seats, or anyone who has blocked the sender.
 * Called after the message is committed, outside the game lock.
 */
export async function notifyChat(g: GameRow, seats: SeatRow[], senderId: string, m: ChatMessage) {
  if (!pushEnabled()) return;
  const players = new Map<string, { mine: PowerId[]; team: boolean; global: boolean }>();
  for (const s of seats) {
    if (s.kind !== "human" || !s.user_id || s.user_id === senderId) continue;
    const p = players.get(s.user_id) ?? { mine: [], team: s.push_team_chat !== false, global: s.push_global_chat === true };
    p.mine.push(s.power);
    players.set(s.user_id, p);
  }
  const channel = m.channel === "all" ? "Global chat" : "Team chat";
  const head = `${RULES.factions[m.from].name} · ${channel}`;
  const titleFor = (userId: string) => { const name = shown(shownGame(g), g.host_id, userId); return head.length + name.length <= 60 ? `${head} · ${name}` : head; };
  const text = filterText(m.text).masked;
  const body = text.length > CHAT_PUSH_CHARS ? `${text.slice(0, CHAT_PUSH_CHARS - 1).trimEnd()}…` : text;
  // A moderator may hide the message while these pushes are still going out: checked before each one is claimed and sent.
  const hidden = async () => !!(await pool.query("select 1 from hidden_messages where game_id = $1 and message_id = $2", [g.id, m.id])).rowCount;
  for (const [userId, p] of players) {
    if (!canRead(m, p.mine) || !(m.channel === "all" ? p.global : p.team)) continue;
    if ((await blockedBy(userId)).has(senderId)) continue;
    if (await hidden()) return;
    // Claims the slot only if the last chat push for this game and channel is older than the gap (one statement, so
    // two messages at once can't both claim it).
    const { rowCount } = await pool.query(
      `insert into chat_push_log (user_id, game_id, channel) values ($1, $2, $3)
       on conflict (user_id, game_id, channel) do update set sent_at = now() where chat_push_log.sent_at < now() - make_interval(secs => $4)`,
      [userId, g.id, m.channel, CHAT_PUSH_GAP_S]);
    if (!rowCount) continue;
    await pushUser(userId, { kind: "chat", game: g.id, title: titleFor(userId), body });
  }
}

/** Auto-pass for an unresponsive player: resolve open fights, then skip through every phase. */
export function autoPass(state: GameState): GameState {
  let s = state;
  const who = s.active;
  let guard = 0;
  while (!s.winner && s.active === who && guard++ < 80) {
    if (s.phase === "combat") {
      const b = pendingBattles(s)[0];
      if (b) { try { s = apply(s, { type: "fight", loc: b, mode: "all" }); } catch { s = apply(s, { type: "retreat", loc: b }); } continue; }
    }
    s = apply(s, { type: "endPhase" });
  }
  return s;
}

/** Let server-side bots play until a human is up (or the game ends). */
function runBots(s: GameState, seats: SeatRow[], turns: GameState[] = []): GameState {
  let guard = 0;
  while (!s.winner && guard++ < 10) {
    const seat = seats.find((x) => x.power === s.active);
    if (seat?.kind !== "bot") break;
    turns.push(s);
    s = botTurn(s);
  }
  return s;
}

async function save(db: Db, g: GameRow, state: GameState, history: GameState[], kind: string, userId: string | null, seats: SeatRow[], hoursOverride?: number) {
  const turnChanged = g.state ? g.state.active !== state.active || g.state.round !== state.round || !!state.winner : true;
  const deadline = state.winner ? null : turnChanged ? new Date(Date.now() + (hoursOverride ?? g.config.turnHours) * 3600_000) : g.turn_deadline;
  const status = state.winner ? "finished" : "active";
  const { rows } = await db.query(
    `update games set state=$2, version=version+1, history=$3, turn_deadline=$4, status=$5, winner=$6, warned=$7, updated_at=now() where id=$1 returning *`,
    [g.id, JSON.stringify(state), JSON.stringify(turnChanged ? [] : history), deadline, status, state.winner ? String(state.winner) : null, turnChanged ? false : g.warned]);
  await db.query("insert into game_events (game_id, version, user_id, kind, payload) values ($1,$2,$3,$4,$5)", [g.id, rows[0].version, userId, kind, JSON.stringify({ active: state.active, round: state.round, phase: state.phase })]);
  const ng = rows[0] as GameRow;
  if (state.winner && !g.state?.winner) { await recordOnlineWar(db, g.id, state, seats); await analyticsFinish(db, g.id, state); }
  if (turnChanged) { await (state.winner ? notifyFinished(ng, seats) : notifyTurn(ng, seats)); }
  return ng;
}

export async function withGame<T>(id: string, fn: (db: Db, g: GameRow, seats: SeatRow[]) => Promise<T>): Promise<T> {
  const db = await pool.connect();
  try {
    await db.query("begin");
    const { rows } = await db.query("select * from games where id=$1 for update", [id]);
    if (!rows[0]) throw httpError(404, "No such game");
    const seats = await loadSeats(db, id);
    const out = await fn(db, rows[0] as GameRow, seats);
    await db.query("commit");
    return out;
  } catch (e) { await db.query("rollback"); throw e; } finally { db.release(); }
}
export class HttpError extends Error { constructor(public status: number, m: string) { super(m); } }
export const httpError = (s: number, m: string) => new HttpError(s, m);

/** Deal the opening position and hand the first turn out (bots move first if they hold it). Caller holds the game lock. */
export async function startGame(db: Db, g: GameRow, seats: SeatRow[], userId: string | null) {
  const state = newGame(g.config.seed, g.config.toggles as any);
  await analyticsStart(db, g.id, g.config.seed, g.config.toggles, seats);
  return advance(db, { ...g, state: null, status: "active" }, seats, state, [], "start", userId);
}

export async function advance(db: Db, g: GameRow, seats: SeatRow[], state: GameState, history: GameState[], kind: string, userId: string | null) {
  const before = g.state;
  let s = state;
  let saved = await save(db, g, s, history, kind, userId, seats);
  void before;
  if (saved.state && !saved.state.winner) {
    const turns: GameState[] = [];
    const after = runBots(saved.state, seats, turns);
    for (const t of turns) await analyticsBotTurn(db, g.id, t);
    if (after !== saved.state) saved = await save(db, saved, after, [], "bots", null, seats);
  }
  return saved;
}

/** Called by the timer: pass every overdue turn. */
export async function passOverdue(): Promise<number> {
  const { rows } = await pool.query("select id from games where status='active' and turn_deadline < now()");
  let n = 0;
  for (const r of rows) {
    try {
      await withGame(r.id, async (db, g, seats) => {
        if (g.status !== "active" || !g.state || !g.turn_deadline || g.turn_deadline.getTime() > Date.now()) return;
        const seat = seats.find((x) => x.power === g.state!.active);
        if (seat?.kind === "human" && seat.email && seat.notify !== false)
          await mailer.send({ to: seat.email, subject: `Your turn in "${shown(shownGame(g), g.host_id, seat.user_id)}" was passed`, text: `Time ran out, so ${RULES.factions[g.state.active].name}'s turn was skipped.` }).catch(() => {});
        await advance(db, g, seats, autoPass(g.state), [], "timeout", null);
        n++;
      });
    } catch (e) { console.error("auto-pass failed", r.id, e); }
  }
  return n;
}
/** Warn players whose deadline is within a quarter of the turn length. */
export async function warnSoon(): Promise<number> {
  const { rows } = await pool.query(
    "select id from games where status='active' and not warned and turn_deadline is not null and turn_deadline - now() < (interval '1 hour' * (config->>'turnHours')::float) / 4");
  let n = 0;
  for (const r of rows) {
    await withGame(r.id, async (db, g, seats) => {
      await db.query("update games set warned=true where id=$1", [g.id]);
      const seat = seats.find((x) => x.power === g.state?.active);
      if (seat?.kind === "human" && seat.email && seat.notify !== false)
        await mailer.send({ to: seat.email, subject: `Reminder: your turn in "${shown(shownGame(g), g.host_id, seat.user_id)}"`, text: `Your turn passes automatically at ${g.turn_deadline!.toUTCString()}.\n${APP_URL()}/?game=${g.id}` }).catch(() => {});
      n++;
    });
  }
  return n;
}

export function registerRoutes(app: FastifyInstance) {
  app.setErrorHandler((err: any, _req, reply) => {
    if (err instanceof NameNotAllowed) return reply.code(400).send(err.body());
    if (err instanceof HttpError || err instanceof AuthError) return reply.code(err.status).send({ error: err.message, ...(err instanceof AuthError ? err.extra : undefined) });
    if (err instanceof EngineError) return reply.code(422).send({ error: err.message });
    if (err.validation) return reply.code(400).send({ error: "Invalid request" });
    app.log.error(err);
    return reply.code(err.statusCode ?? 500).send({ error: err.statusCode && err.statusCode < 500 ? err.message : "Server error" });
  });
  const need = async (req: FastifyRequest): Promise<User> => { const u = await userFromRequest(req); if (!u) throw httpError(401, "Sign in first"); return u; };

  app.get("/games", async (req) => {
    const u = await need(req);
    const { rows } = await pool.query(
      `select g.id, ${shownGameSql()} as name, g.host_id, g.status, g.version, g.turn_deadline, g.updated_at, g.winner, g.config - 'seed' as config, g.state->>'active' as active, g.state->>'round' as round,
              array_agg(s.power) filter (where s.user_id = $1) as mine
         from games g join seats s on s.game_id = g.id
        where g.id in (select game_id from seats where user_id = $1) group by g.id order by g.updated_at desc`, [u.id]);
    return { games: rows.map(({ host_id, ...r }) => ({ ...r, name: shown(r.name, host_id, u.id) })) };
  });

  app.post("/games", async (req: FastifyRequest<{ Body: { name: string; power: PowerId; turnHours?: number; toggles?: Record<string, boolean | number>; seats?: Record<string, "open" | "bot"> } }>) => {
    const u = await need(req);
    const b = req.body ?? ({} as any);
    if (!b.name?.trim()) throw httpError(400, "Name the game");
    allowedName(b.name.trim(), "gameName");
    if (!POWERS.includes(b.power)) throw httpError(400, "Pick your power");
    const config = { seed: crypto.randomInt(1, 2 ** 31), toggles: b.toggles ?? {}, turnHours: Math.min(168, Math.max(0.05, Number(b.turnHours ?? 24))) };
    const code = crypto.randomBytes(5).toString("hex");
    const db = await pool.connect();
    try {
      await db.query("begin");
      const { rows } = await db.query("insert into games (name, host_id, invite_code, config) values ($1,$2,$3,$4) returning id", [b.name.trim(), u.id, code, JSON.stringify(config)]);
      for (const p of POWERS) {
        const kind = p === b.power ? "human" : b.seats?.[p] === "bot" ? "bot" : "open";
        await db.query("insert into seats (game_id, power, kind, user_id) values ($1,$2,$3,$4)", [rows[0].id, p, kind, p === b.power ? u.id : null]);
      }
      await db.query("commit");
      return { id: rows[0].id, inviteCode: code };
    } catch (e) { await db.query("rollback"); throw e; } finally { db.release(); }
  });

  app.post("/games/join", { config: { rateLimit: authLimit() }, schema: { body: { type: "object", required: ["code"], properties: { code: { type: "string", maxLength: 32 }, power: { type: "string", maxLength: 8 } } } } }, async (req: FastifyRequest<{ Body: { code: string; power?: PowerId } }>) => {
    const u = await need(req);
    const { rows } = await pool.query("select id from games where invite_code=$1", [String(req.body?.code ?? "")]);
    if (!rows[0]) throw httpError(404, "That invite code doesn't match a game");
    return withGame(rows[0].id, async (db, g, seats) => {
      if (g.status !== "lobby") throw httpError(409, "That game has already started");
      if (seats.some((s) => s.user_id === u.id)) return { id: g.id };
      const open = seats.filter((s) => s.kind === "open");
      const want = req.body?.power ? open.find((s) => s.power === req.body!.power) : open[0];
      // the same block rule as group lobbies (lobby.ts seatPlayer), with the same answer as a full game
      if (!want || (await blockedWithAny(u.id, [g.host_id, ...seats.map((s) => s.user_id)], db))) throw httpError(409, "No seat is available");
      await db.query("update seats set kind='human', user_id=$3 where game_id=$1 and power=$2", [g.id, want.power, u.id]);
      return { id: g.id };
    });
  });

  app.get("/games/:id", async (req: FastifyRequest<{ Params: { id: string } }>) => {
    const u = await need(req);
    const { rows } = await pool.query("select * from games where id=$1", [req.params.id]);
    if (!rows[0]) throw httpError(404, "No such game");
    const seats = await loadSeats(pool, req.params.id);
    if (!seats.some((s) => s.user_id === u.id)) throw httpError(403, "You're not in this game");
    return await viewFor(rows[0], seats, u);
  });
  app.get("/games/:id/version", async (req: FastifyRequest<{ Params: { id: string } }>) => {
    await need(req);
    const { rows } = await pool.query("select version, status from games where id=$1", [req.params.id]);
    if (!rows[0]) throw httpError(404, "No such game");
    return rows[0];
  });

  app.post("/games/:id/seat", async (req: FastifyRequest<{ Params: { id: string }; Body: { power: PowerId; kind: "open" | "bot" } }>) => {
    const u = await need(req);
    return withGame(req.params.id, async (db, g, seats) => {
      if (g.host_id !== u.id) throw httpError(403, "Only the host can change seats");
      if (g.status !== "lobby") throw httpError(409, "Game already started");
      const s = seats.find((x) => x.power === req.body.power);
      if (!s || s.kind === "human") throw httpError(409, "That seat is taken by a player");
      await db.query("update seats set kind=$3 where game_id=$1 and power=$2", [g.id, req.body.power, req.body.kind === "bot" ? "bot" : "open"]);
      return { ok: true };
    });
  });

  app.post("/games/:id/start", async (req: FastifyRequest<{ Params: { id: string } }>) => {
    const u = await need(req);
    return withGame(req.params.id, async (db, g, seats) => {
      if (g.host_id !== u.id) throw httpError(403, "Only the host can start the game");
      if (g.status !== "lobby") throw httpError(409, "Already started");
      if (seats.some((s) => s.kind === "open")) throw httpError(409, "Fill or bot every open seat first");
      if (!seats.some((s) => s.kind === "human")) throw httpError(409, "Need at least one human");
      return await viewFor(await startGame(db, g, seats, u.id), seats, u);
    });
  });

  app.post("/games/:id/action", async (req: FastifyRequest<{ Params: { id: string }; Body: { action: Action; version?: number; requestId?: string; expect?: ExpectPhase } }>) => {
    const u = await need(req);
    const afterCommit: (() => Promise<void>)[] = [];
    const out = await withGame(req.params.id, async (db, g, seats) => {
      if (g.status !== "active" || !g.state) throw httpError(409, "The game isn't running");
      const a = req.body.action;
      if (!a || typeof a !== "object") throw httpError(400, "Missing action");
      // A retried request (same requestId) is applied once; the retry just gets the current view. Checked before the
      // version: the game has moved on since the first try (by that very move, or a moderator hiding a message), so a
      // retry of an applied move must get the view, not a 409. A refused request rolls back, so its id stays unused.
      if (typeof req.body.requestId === "string" && req.body.requestId) {
        const { rowCount } = await db.query("insert into action_requests (game_id, request_id) values ($1, $2) on conflict do nothing", [g.id, req.body.requestId.slice(0, 64)]);
        if (!rowCount) return await viewFor(g, seats, u);
      }
      if (req.body.version !== undefined && req.body.version !== g.version) throw httpError(409, "The game has moved on; refreshing");
      if (a.type === "chat") {
        // chat is allowed any time, from any seat the user holds; it never advances the game
        if (seats.find((s) => s.power === a.from)?.user_id !== u.id) throw httpError(403, "You can only speak as your own power");
        const nextState = apply(g.state, a);
        const { rows } = await db.query("update games set state=$2, version=version+1, updated_at=now() where id=$1 returning *", [g.id, JSON.stringify(nextState)]);
        const sent = nextState.chat![nextState.chat!.length - 1]!;
        afterCommit.push(() => notifyChat(rows[0], seats, u.id, sent));
        return await viewFor(rows[0], seats, u);
      }
      const seat = seats.find((s) => s.power === g.state!.active);
      // An advance for a phase (round, power) the game has already left changes nothing: it gets the current view.
      // Checked before the turn: a double "End turn" arrives when the turn has already passed to someone else.
      if (seats.some((s) => s.user_id === u.id) && staleAdvance(g.state, a, req.body.expect)) return await viewFor(g, seats, u);
      if (seat?.user_id !== u.id) throw httpError(403, "It isn't your turn");
      const next = apply(g.state, a);
      const turnStart = g.turn_deadline ? new Date(g.turn_deadline.getTime() - g.config.turnHours * 3_600_000) : null;
      await analyticsAction(db, g.id, g.state, a, "human", u.id, turnStart);
      const history = NO_UNDO.has(a.type) ? [] : [...g.history.slice(-60), g.state];
      const ng = await advance(db, g, seats, next, history, a.type, u.id);
      return await viewFor(ng, seats, u);
    });
    for (const f of afterCommit) pushLater(f());
    return out;
  });

  app.post("/games/:id/undo", async (req: FastifyRequest<{ Params: { id: string }; Body?: { requestId?: string } | null }>) => {
    const u = await need(req);
    return withGame(req.params.id, async (db, g, seats) => {
      // A retried undo (same requestId) is applied once: the retry gets the current view, even if the turn has passed
      // or nothing is left to undo since. Undos without a requestId (older clients) work as before.
      const requestId = req.body && typeof req.body === "object" && typeof req.body.requestId === "string" ? req.body.requestId : "";
      if (requestId && seats.some((s) => s.user_id === u.id)) {
        const { rowCount } = await db.query("insert into action_requests (game_id, request_id) values ($1, $2) on conflict do nothing", [g.id, `undo:${requestId}`.slice(0, 64)]);
        if (!rowCount) return await viewFor(g, seats, u);
      }
      const seat = seats.find((s) => s.power === g.state?.active);
      if (g.status !== "active" || seat?.user_id !== u.id) throw httpError(403, "It isn't your turn");
      if (!g.history.length) throw httpError(409, "Nothing to undo");
      // Chat is kept across undo, always from the current state: a message a moderator hid (chat-moderation.ts) can't come back.
      const prev = { ...g.history[g.history.length - 1]!, chat: g.state?.chat };
      await analyticsUndo(db, g.id);
      const { rows } = await db.query("update games set state=$2, history=$3, version=version+1, updated_at=now() where id=$1 returning *", [g.id, JSON.stringify(prev), JSON.stringify(g.history.slice(0, -1))]);
      return await viewFor(rows[0], seats, u);
    });
  });

  app.post("/games/:id/invite", { config: { rateLimit: authLimit() }, schema: { body: { type: "object", required: ["email"], properties: { email: { type: "string", maxLength: 254 } } } } }, async (req: FastifyRequest<{ Params: { id: string }; Body: { email: string } }>) => {
    const u = await need(req);
    const { rows } = await pool.query("select * from games where id=$1 and host_id=$2", [req.params.id, u.id]);
    if (!rows[0]) throw httpError(403, "Only the host can invite");
    const to = String(req.body?.email ?? "");
    if (!/^\S+@\S+\.\S+$/.test(to)) throw httpError(400, "Enter a valid email");
    // The address may be anyone's, so both names go through the filter (after any override).
    const from = masked(shownName(u)), game = masked(shownGame(rows[0]));
    await mailer.send({ to, subject: `${from} invited you to "${game}"`, text: `${from} invited you to play Iron Tide.\n\nJoin: ${APP_URL()}/?join=${rows[0].invite_code}` });
    return { ok: true };
  });
}
