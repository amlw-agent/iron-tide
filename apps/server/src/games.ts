import crypto from "node:crypto";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type pg from "pg";
import { POWERS, RULES, apply, botTurn, newGame, pendingBattles, EngineError, type Action, type GameState, type PowerId } from "@game/engine";
import { pool } from "./db";
import { createSession, hashPassword, userFromRequest, verifyPassword, type User } from "./auth";
import { mailer } from "./mailer";

const NO_UNDO = new Set(["fight", "retreat", "submerge", "raid", "research", "policy"]);
/** Tighter per-client limit for sign-in, joining by code and sending invite emails (brute force and spam). */
const AUTH_LIMIT = { max: Number(process.env.AUTH_RATE_LIMIT_PER_MIN ?? 10), timeWindow: "1 minute" };
const APP_URL = () => process.env.APP_URL ?? "http://localhost:5173";
type Db = pg.PoolClient;

interface GameRow {
  id: string; name: string; status: "lobby" | "active" | "finished"; host_id: string; invite_code: string;
  config: { seed: number; toggles: Record<string, boolean | number>; turnHours: number };
  state: GameState | null; version: number; history: GameState[]; turn_deadline: Date | null; warned: boolean; winner: string | null;
}
interface SeatRow { power: PowerId; kind: "open" | "human" | "bot"; user_id: string | null; name: string | null; email: string | null; notify: boolean | null }

const publicState = (s: GameState | null): GameState | null => (s ? ({ ...s, rng: 0 } as GameState) : null);

async function loadSeats(db: Pool | Db, gameId: string): Promise<SeatRow[]> {
  const { rows } = await db.query(
    "select s.power, s.kind, s.user_id, u.name, u.email, u.notify from seats s left join users u on u.id = s.user_id where s.game_id = $1", [gameId]);
  return POWERS.map((p) => rows.find((r) => r.power === p) ?? { power: p, kind: "open", user_id: null, name: null, email: null, notify: null });
}
type Pool = pg.Pool;

/** Alliance chat is only sent to players on that side (spectators see the world channel only). */
function filterChat<T extends { chat?: { from: PowerId; channel: string }[] } | null>(state: T, mine: PowerId[]): T {
  if (!state || !state.chat) return state;
  const teams = new Set(mine.map((p) => RULES.factions[p].team));
  return { ...state, chat: state.chat.filter((m) => m.channel === "all" || teams.has(RULES.factions[m.from].team)) };
}

function view(g: GameRow, seats: SeatRow[], me: User) {
  const mine = seats.filter((s) => s.user_id === me.id).map((s) => s.power);
  return {
    id: g.id, name: g.name, status: g.status, version: g.version, config: g.config, winner: g.winner,
    inviteCode: mine.length || g.host_id === me.id ? g.invite_code : undefined, hostId: g.host_id,
    deadline: g.turn_deadline, mine,
    seats: seats.map((s) => ({ power: s.power, kind: s.kind, userName: s.name })),
    state: filterChat(publicState(g.state), mine),
    canUndo: g.history.length > 0,
  };
}

async function notifyTurn(g: GameRow, seats: SeatRow[]) {
  if (!g.state || g.state.winner) return;
  const seat = seats.find((s) => s.power === g.state!.active);
  if (!seat || seat.kind !== "human" || !seat.email || seat.notify === false) return;
  const f = RULES.factions[g.state.active];
  await mailer.send({
    to: seat.email,
    subject: `Your turn as ${f.name} in "${g.name}"`,
    text: `It's your turn (${f.name}, round ${g.state.round}) in "${g.name}".\n\nPlay: ${APP_URL()}/?game=${g.id}\n${g.turn_deadline ? `You have until ${g.turn_deadline.toUTCString()} before your turn is passed automatically.` : ""}`,
  }).catch((e) => console.error("mail failed", e));
}
async function notifyFinished(g: GameRow, seats: SeatRow[]) {
  for (const s of seats) {
    if (s.kind !== "human" || !s.email || s.notify === false) continue;
    await mailer.send({ to: s.email, subject: `"${g.name}" is over: ${g.state!.winner} win`, text: `${g.state!.winReason ?? ""}\n\nSee the final map: ${APP_URL()}/?game=${g.id}` }).catch(() => {});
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
function runBots(s: GameState, seats: SeatRow[]): GameState {
  let guard = 0;
  while (!s.winner && guard++ < 10) {
    const seat = seats.find((x) => x.power === s.active);
    if (seat?.kind !== "bot") break;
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
  if (turnChanged) { await (state.winner ? notifyFinished(ng, seats) : notifyTurn(ng, seats)); }
  return ng;
}

async function withGame<T>(id: string, fn: (db: Db, g: GameRow, seats: SeatRow[]) => Promise<T>): Promise<T> {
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
class HttpError extends Error { constructor(public status: number, m: string) { super(m); } }
const httpError = (s: number, m: string) => new HttpError(s, m);

export async function advance(db: Db, g: GameRow, seats: SeatRow[], state: GameState, history: GameState[], kind: string, userId: string | null) {
  const before = g.state;
  let s = state;
  let saved = await save(db, g, s, history, kind, userId, seats);
  void before;
  if (saved.state && !saved.state.winner) {
    const after = runBots(saved.state, seats);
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
          await mailer.send({ to: seat.email, subject: `Your turn in "${g.name}" was passed`, text: `Time ran out, so ${RULES.factions[g.state.active].name}'s turn was skipped.` }).catch(() => {});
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
        await mailer.send({ to: seat.email, subject: `Reminder: your turn in "${g.name}"`, text: `Your turn passes automatically at ${g.turn_deadline!.toUTCString()}.\n${APP_URL()}/?game=${g.id}` }).catch(() => {});
      n++;
    });
  }
  return n;
}

export function registerRoutes(app: FastifyInstance) {
  app.setErrorHandler((err: any, _req, reply) => {
    if (err instanceof HttpError) return reply.code(err.status).send({ error: err.message });
    if (err instanceof EngineError) return reply.code(422).send({ error: err.message });
    if (err.validation) return reply.code(400).send({ error: "Invalid request" });
    app.log.error(err);
    return reply.code(err.statusCode ?? 500).send({ error: err.statusCode && err.statusCode < 500 ? err.message : "Server error" });
  });
  const need = async (req: FastifyRequest): Promise<User> => { const u = await userFromRequest(req); if (!u) throw httpError(401, "Sign in first"); return u; };

  app.post("/auth/register", { config: { rateLimit: AUTH_LIMIT }, schema: { body: { type: "object", required: ["email", "password", "name"], properties: { email: { type: "string", maxLength: 254 }, password: { type: "string", maxLength: 200 }, name: { type: "string", maxLength: 40 } } } } }, async (req: FastifyRequest<{ Body: { email: string; password: string; name: string } }>, reply: FastifyReply) => {
    const { email, password, name } = req.body ?? ({} as any);
    if (!email || !/^\S+@\S+\.\S+$/.test(email)) throw httpError(400, "Enter a valid email");
    if (!password || password.length < 8) throw httpError(400, "Password must be at least 8 characters");
    if (!name?.trim()) throw httpError(400, "Enter a display name");
    try {
      const { rows } = await pool.query("insert into users (email, name, pass_hash) values ($1,$2,$3) returning id, email, name, notify", [email.toLowerCase(), name.trim(), hashPassword(password)]);
      return reply.send({ token: await createSession(rows[0].id), user: rows[0] });
    } catch (e: any) { if (e.code === "23505") throw httpError(409, "That email is already registered"); throw e; }
  });
  app.post("/auth/login", { config: { rateLimit: AUTH_LIMIT }, schema: { body: { type: "object", required: ["email", "password"], properties: { email: { type: "string", maxLength: 254 }, password: { type: "string", maxLength: 200 } } } } }, async (req: FastifyRequest<{ Body: { email: string; password: string } }>) => {
    const { email, password } = req.body ?? ({} as any);
    const { rows } = await pool.query("select * from users where email=$1", [String(email ?? "").toLowerCase()]);
    if (!rows[0] || !verifyPassword(String(password ?? ""), rows[0].pass_hash)) throw httpError(401, "Wrong email or password");
    return { token: await createSession(rows[0].id), user: { id: rows[0].id, email: rows[0].email, name: rows[0].name, notify: rows[0].notify } };
  });
  app.get("/me", async (req) => ({ user: await need(req) }));
  app.patch("/me", async (req: FastifyRequest<{ Body: { notify?: boolean; name?: string } }>) => {
    const u = await need(req);
    const { rows } = await pool.query("update users set notify=coalesce($2,notify), name=coalesce($3,name) where id=$1 returning id,email,name,notify", [u.id, req.body?.notify ?? null, req.body?.name?.trim() || null]);
    return { user: rows[0] };
  });

  app.get("/games", async (req) => {
    const u = await need(req);
    const { rows } = await pool.query(
      `select g.id, g.name, g.status, g.version, g.turn_deadline, g.winner, g.config, g.state->>'active' as active, g.state->>'round' as round,
              array_agg(s.power) filter (where s.user_id = $1) as mine
         from games g join seats s on s.game_id = g.id
        where g.id in (select game_id from seats where user_id = $1) group by g.id order by g.updated_at desc`, [u.id]);
    return { games: rows };
  });

  app.post("/games", async (req: FastifyRequest<{ Body: { name: string; power: PowerId; turnHours?: number; toggles?: Record<string, boolean | number>; seats?: Record<string, "open" | "bot"> } }>) => {
    const u = await need(req);
    const b = req.body ?? ({} as any);
    if (!b.name?.trim()) throw httpError(400, "Name the game");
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

  app.post("/games/join", { config: { rateLimit: AUTH_LIMIT }, schema: { body: { type: "object", required: ["code"], properties: { code: { type: "string", maxLength: 32 }, power: { type: "string", maxLength: 8 } } } } }, async (req: FastifyRequest<{ Body: { code: string; power?: PowerId } }>) => {
    const u = await need(req);
    const { rows } = await pool.query("select id from games where invite_code=$1", [String(req.body?.code ?? "")]);
    if (!rows[0]) throw httpError(404, "That invite code doesn't match a game");
    return withGame(rows[0].id, async (db, g, seats) => {
      if (g.status !== "lobby") throw httpError(409, "That game has already started");
      if (seats.some((s) => s.user_id === u.id)) return { id: g.id };
      const open = seats.filter((s) => s.kind === "open");
      const want = req.body?.power ? open.find((s) => s.power === req.body!.power) : open[0];
      if (!want) throw httpError(409, "No seat is available");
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
    return view(rows[0], seats, u);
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
      g.state = null;
      const state = newGame(g.config.seed, g.config.toggles as any);
      const ng = await advance(db, { ...g, status: "active" }, seats, state, [], "start", u.id);
      return view(ng, seats, u);
    });
  });

  app.post("/games/:id/action", async (req: FastifyRequest<{ Params: { id: string }; Body: { action: Action; version?: number } }>) => {
    const u = await need(req);
    return withGame(req.params.id, async (db, g, seats) => {
      if (g.status !== "active" || !g.state) throw httpError(409, "The game isn't running");
      if (req.body.version !== undefined && req.body.version !== g.version) throw httpError(409, "The game has moved on; refreshing");
      const a = req.body.action;
      if (!a || typeof a !== "object") throw httpError(400, "Missing action");
      if (a.type === "chat") {
        // chat is allowed any time, from any seat the user holds; it never advances the game
        if (seats.find((s) => s.power === a.from)?.user_id !== u.id) throw httpError(403, "You can only speak as your own power");
        const nextState = apply(g.state, a);
        const { rows } = await db.query("update games set state=$2, version=version+1, updated_at=now() where id=$1 returning *", [g.id, JSON.stringify(nextState)]);
        return view(rows[0], seats, u);
      }
      const seat = seats.find((s) => s.power === g.state!.active);
      if (seat?.user_id !== u.id) throw httpError(403, "It isn't your turn");
      const next = apply(g.state, a);
      const history = NO_UNDO.has(a.type) ? [] : [...g.history.slice(-60), g.state];
      const ng = await advance(db, g, seats, next, history, a.type, u.id);
      return view(ng, seats, u);
    });
  });

  app.post("/games/:id/undo", async (req: FastifyRequest<{ Params: { id: string } }>) => {
    const u = await need(req);
    return withGame(req.params.id, async (db, g, seats) => {
      const seat = seats.find((s) => s.power === g.state?.active);
      if (g.status !== "active" || seat?.user_id !== u.id) throw httpError(403, "It isn't your turn");
      if (!g.history.length) throw httpError(409, "Nothing to undo");
      const prev = { ...g.history[g.history.length - 1]!, chat: g.state?.chat }; // keep chat across undo
      const { rows } = await db.query("update games set state=$2, history=$3, version=version+1, updated_at=now() where id=$1 returning *", [g.id, JSON.stringify(prev), JSON.stringify(g.history.slice(0, -1))]);
      return view(rows[0], seats, u);
    });
  });

  app.post("/games/:id/invite", { config: { rateLimit: AUTH_LIMIT }, schema: { body: { type: "object", required: ["email"], properties: { email: { type: "string", maxLength: 254 } } } } }, async (req: FastifyRequest<{ Params: { id: string }; Body: { email: string } }>) => {
    const u = await need(req);
    const { rows } = await pool.query("select * from games where id=$1 and host_id=$2", [req.params.id, u.id]);
    if (!rows[0]) throw httpError(403, "Only the host can invite");
    const to = String(req.body?.email ?? "");
    if (!/^\S+@\S+\.\S+$/.test(to)) throw httpError(400, "Enter a valid email");
    await mailer.send({ to, subject: `${u.name} invited you to "${rows[0].name}"`, text: `${u.name} invited you to play Iron Tide.\n\nJoin: ${APP_URL()}/?join=${rows[0].invite_code}` });
    return { ok: true };
  });
}
