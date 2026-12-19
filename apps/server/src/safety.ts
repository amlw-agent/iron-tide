// Chat safety: report a message (stored and emailed to the moderator) and block players (their messages are hidden
// from you, and they can't send you friend requests or invites). The language filter itself is the engine's.
import type { FastifyInstance, FastifyRequest } from "fastify";
import { REPORT_EMAIL, type GameState } from "@game/engine";
import { pool } from "./db";
import { masked, shownHandleSql, shownNameSql } from "./names";
import { resolveRef, viewerRef } from "./refs";
import { notifyUser, refreshUserGames } from "./realtime";
import { mailer } from "./mailer";
import { AuthError, sessionFromRequest } from "./auth";
import { backoffMin, later, safeError } from "./background";

const need = async (req: FastifyRequest) => { const s = await sessionFromRequest(req); if (!s) throw new AuthError(401, "Sign in first"); return s.user; };
const MODERATOR = () => process.env.MODERATOR_EMAIL ?? REPORT_EMAIL;
const UUID = /^[0-9a-f-]{36}$/;

/** What a report from Open games or the lobby is about: the host's name, the game's name, or something else. */
export const NAME_REPORT_REASONS = ["player_name", "game_name", "game_other"] as const;
type NameReportReason = (typeof NAME_REPORT_REASONS)[number];
/** Reports about names and games a player may file in an hour (across all targets). */
export const REPORTS_PER_HOUR = 10;

// ---------- telling the moderator about a report ----------

/** Attempts before a report's email is given up on (the waits between them are 1, 2, 4 ... 64 minutes, about 2 hours). */
export const REPORT_NOTIFY_MAX_ATTEMPTS = 8;
/** How long a claimed attempt holds the row before the timer may try it again (covers a crash mid-send). */
const CLAIM_MIN = 5;

/**
 * Email the moderator about one report, if it is due. The row is claimed (attempt counted, next try pushed back) in one
 * statement, so the request that filed it and the timer never send it at the same time. Returns the state it ends in,
 * or null when it was not due.
 */
export async function notifyReport(id: number | string): Promise<string | null> {
  const real = mailer.name !== "outbox";
  const { rows: [r] } = await pool.query(
    `update chat_reports c set notify_attempts = notify_attempts + 1, next_notify_at = now() + make_interval(mins => $2)
      where c.id = $1 and next_notify_at <= now()
        and (notify_state in ('pending', 'retrying') or (notify_state = 'no_provider' and $3))
      returning c.id, c.game_id, c.text, c.reason, c.notify_attempts, c.target_type,
        (select handle from users where id = c.reporter_id) as reporter, (select handle from users where id = c.reported_id) as sender,
        (select name from games where id = c.game_id) as game_name`,
    [id, CLAIM_MIN, real]);
  if (!r) return null;
  const mail = r.target_type && r.target_type !== "message" ? nameReportMail(r) : { to: MODERATOR(), subject: `Iron Tide chat report #${r.id}`,
    text: `Reported by ${r.reporter ? `@${r.reporter}` : "a deleted account"} in "${r.game_name ?? "a deleted game"}" (game ${r.game_id ?? "-"}).\n` +
      `Sender: ${r.sender ? `@${r.sender}` : "a CPU or former player"}.\nMessage: ${r.text}\nReason: ${r.reason || "(none given)"}\n\n` +
      `Look at it: railway run node server.mjs moderation show-report ${r.id}` };
  try {
    await mailer.send(mail);
  } catch (e) {
    const err = safeError(e);
    if (r.notify_attempts >= REPORT_NOTIFY_MAX_ATTEMPTS) {
      await pool.query("update chat_reports set notify_state = 'failed', next_notify_at = null, last_error = $2 where id = $1", [r.id, err]);
      console.error(`moderation: chat report #${r.id} could not be emailed to the moderator after ${r.notify_attempts} attempts (${err}). See it with: node server.mjs moderation list-reports`);
      return "failed";
    }
    await pool.query("update chat_reports set notify_state = 'retrying', next_notify_at = now() + make_interval(mins => $2), last_error = $3 where id = $1",
      [r.id, backoffMin(r.notify_attempts), err]);
    return "retrying";
  }
  if (!real) {
    // No mail provider: the outbox table has it, but nobody was told. It goes out for real once a provider is set.
    await pool.query("update chat_reports set notify_state = 'no_provider', notify_attempts = 0, next_notify_at = now(), last_error = 'no mail provider configured' where id = $1", [r.id]);
    return "no_provider";
  }
  await pool.query("update chat_reports set notify_state = 'sent', notified_at = now(), next_notify_at = null, last_error = null where id = $1", [r.id]);
  return "sent";
}

/** What a name or game report says to the moderator. The reporter's handle is for the moderator only: no player sees it. */
const REPORT_WHAT: Record<string, string> = { player_name: "the host's name is offensive", game_name: "the game name is offensive", game_other: "something else about the game" };
function nameReportMail(r: any) {
  const target = r.target_type === "player_name" ? `user ${r.sender ? `@${r.sender}` : "(deleted account)"}` : `game ${r.game_id ?? "-"}`;
  return { to: MODERATOR(), subject: `Iron Tide name report #${r.id}`,
    text: `Reported by ${r.reporter ? `@${r.reporter}` : "a deleted account"}: ${REPORT_WHAT[r.target_type] ?? r.target_type}.\n` +
      `Game: "${r.game_name ?? "a deleted game"}" (game ${r.game_id ?? "-"}). Host: ${r.sender ? `@${r.sender}` : "a former player"}.\n` +
      `Reported: ${r.text}\nNote: ${r.reason || "(none given)"}\n\nNothing has been hidden or changed. Look at it: railway run node server.mjs moderation show-report ${r.id}\n` +
      `To show a neutral name instead: node server.mjs moderation override-name ${target} --reason <category> --operator <you> --report ${r.id}` };
}

/** Timer job: retry every report email that is due (and, once a mail provider is set, the ones that had none). */
export async function retryReportNotifications(): Promise<number> {
  const real = mailer.name !== "outbox";
  const { rows } = await pool.query(
    `select id from chat_reports where next_notify_at <= now() and (notify_state in ('pending', 'retrying') or (notify_state = 'no_provider' and $1))
      order by id limit 50`, [real]);
  for (const r of rows) await notifyReport(r.id);
  return rows.length;
}

/** Ids of the players this user has blocked. */
export async function blockedBy(userId: string): Promise<Set<string>> {
  const { rows } = await pool.query("select blocked_id from blocks where user_id = $1", [userId]);
  return new Set(rows.map((r) => r.blocked_id as string));
}
/** True if `userId` has blocked, or been blocked by, any of `others` (the humans seated in a game, its host). */
export async function blockedWithAny(userId: string, others: (string | null | undefined)[], db: { query: typeof pool.query } = pool): Promise<boolean> {
  const ids = [...new Set(others.filter((x): x is string => !!x && x !== userId))];
  if (!ids.length) return false;
  const { rowCount } = await db.query("select 1 from blocks where (user_id = $1 and blocked_id = any($2)) or (user_id = any($2) and blocked_id = $1) limit 1", [userId, ids]);
  return !!rowCount;
}
/**
 * SQL for a `games g` row: no human seated in it, nor its host, has blocked the player `$param`, or been blocked by
 * them. Open games and Find a game use it, so a game with anyone on either side of a block is never offered.
 */
export const NO_BLOCK_IN_GAME = (param: string) => `not exists (select 1 from blocks b
            where (b.blocked_id = ${param} and (b.user_id = g.host_id or b.user_id in (select s2.user_id from seats s2 where s2.game_id = g.id and s2.user_id is not null)))
               or (b.user_id = ${param} and (b.blocked_id = g.host_id or b.blocked_id in (select s2.user_id from seats s2 where s2.game_id = g.id and s2.user_id is not null))))`;
/** True if either player has blocked the other. */
export async function eitherBlocked(a: string, b: string): Promise<boolean> {
  const { rowCount } = await pool.query("select 1 from blocks where (user_id = $1 and blocked_id = $2) or (user_id = $2 and blocked_id = $1)", [a, b]);
  return !!rowCount;
}

/** Every device of the player who blocked or unblocked: their blocked list (user event "blocks") and the games they
 * have open (fetched again, so the chat they see follows at once, on the web and on iOS). */
async function blocksChanged(userId: string) {
  await notifyUser(userId, "blocks");
  await refreshUserGames(userId);
}

export function registerSafetyRoutes(app: FastifyInstance) {
  app.post("/games/:id/report", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } }, schema: { body: { type: "object", required: ["messageId"], properties: { messageId: { type: "integer" }, reason: { type: "string", maxLength: 500 } } } } },
    async (req: FastifyRequest<{ Params: { id: string }; Body: { messageId: number; reason?: string } }>) => {
      const me = await need(req);
      const { rows: [g] } = await pool.query("select id, name, state from games where id = $1", [req.params.id]);
      const { rows: seats } = await pool.query("select power, user_id from seats where game_id = $1", [req.params.id]);
      if (!g || !seats.some((s) => s.user_id === me.id)) throw new AuthError(404, "No such game");
      // One report per message from each player: a second tap (or another device) gets 409, and the moderator one email.
      if ((await pool.query("select 1 from chat_reports where reporter_id = $1 and game_id = $2 and message_id = $3", [me.id, g.id, req.body.messageId])).rowCount)
        throw new AuthError(409, "You've already reported this message");
      const msg = ((g.state as GameState | null)?.chat ?? []).find((m) => m.id === req.body.messageId);
      if (!msg) throw new AuthError(404, "That message is gone");
      if ((msg as { removed?: boolean }).removed) throw new AuthError(409, "A moderator has already removed that message");
      const sender = seats.find((s) => s.power === msg.from)?.user_id ?? null;
      // Stored first: the reporter's answer depends only on the report being safe, not on the email going out.
      const { rows: [r] } = await pool.query(
        "insert into chat_reports (reporter_id, reported_id, game_id, message_id, text, reason, next_notify_at) values ($1,$2,$3,$4,$5,$6,now()) returning id",
        [me.id, sender, g.id, msg.id, msg.text, req.body.reason ?? ""]);
      later("report notify", () => notifyReport(r.id));
      return { ok: true, id: r.id };
    });

  // ---------- reports about a name or a game (Open games and the lobby) ----------

  /**
   * Report the host's name, the game's name or something else about a game you can see (a public lobby, or a game you
   * are in). Stored and emailed like a chat report. Nothing is hidden or changed by a report: a moderator decides. One
   * report per reporter per target (a repeat is 409), at most REPORTS_PER_HOUR an hour, never about your own game. The reported player is
   * never told who reported them.
   */
  app.post("/games/:id/report-name", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } }, schema: { body: { type: "object", required: ["reason"], properties: {
    reason: { type: "string", enum: [...NAME_REPORT_REASONS] }, note: { type: "string", maxLength: 300 } } } } },
    async (req: FastifyRequest<{ Params: { id: string }; Body: { reason: NameReportReason; note?: string } }>, reply) => {
      const me = await need(req);
      if (!UUID.test(req.params.id)) throw new AuthError(404, "No such game");
      const { rows: [g] } = await pool.query(
        `select g.id, g.name, g.host_id, h.name as host_name, h.handle as host_handle from games g left join users h on h.id = g.host_id
          where g.id = $1 and ((g.status = 'lobby' and coalesce((g.config->>'public')::boolean, false))
            or exists (select 1 from seats s where s.game_id = g.id and s.user_id = $2))`, [req.params.id, me.id]);
      if (!g) throw new AuthError(404, "No such game");
      if (g.host_id === me.id) throw new AuthError(400, "You can't report your own game");
      const kind = req.body.reason;
      if (kind === "player_name" && !g.host_id) throw new AuthError(404, "That player has left");
      // What was reported, as it is now (the original, for the moderator to judge): the host's name, or the game's.
      const text = kind === "player_name" ? `${g.host_name} (@${g.host_handle})` : g.name;
      const db = await pool.connect();
      let id: number | null = null;
      try {
        await db.query("begin");
        // One reporter at a time, so the hourly count and the insert can't race.
        await db.query("select pg_advisory_xact_lock(hashtext('name-report:' || $1))", [me.id]);
        const { rows: [dup] } = await db.query(kind === "player_name"
          ? "select id from chat_reports where reporter_id = $1 and target_type = 'player_name' and reported_id = $2"
          : "select id from chat_reports where reporter_id = $1 and target_type in ('game_name', 'game_other') and game_id = $2", [me.id, kind === "player_name" ? g.host_id : g.id]);
        // Same as a repeated chat report (#194): 409, stored once, one email to the moderator.
        if (dup) { await db.query("rollback"); throw new AuthError(409, kind === "player_name" ? "You've already reported this player's name" : "You've already reported this game"); }
        const { rows: [n] } = await db.query("select count(*)::int as n from chat_reports where reporter_id = $1 and target_type <> 'message' and created_at > now() - interval '1 hour'", [me.id]);
        if (n.n >= REPORTS_PER_HOUR) { await db.query("rollback"); return reply.code(429).send({ error: "You've sent a lot of reports in the last hour. Try again later." }); }
        id = (await db.query(
          `insert into chat_reports (reporter_id, reported_id, game_id, text, reason, target_type, next_notify_at)
           values ($1, $2, $3, $4, $5, $6, now()) returning id`,
          [me.id, g.host_id, g.id, text, (req.body.note ?? "").trim(), kind])).rows[0].id as number;
        await db.query("commit");
      } catch (e) { await db.query("rollback").catch(() => {}); throw e; } finally { db.release(); }
      later("report notify", () => notifyReport(id!));
      return { ok: true, id };
    });

  app.get("/blocks", async (req) => {
    const me = await need(req);
    const { rows } = await pool.query(`select u.id, ${shownHandleSql()} as handle, ${shownNameSql()} as name from blocks b join users u on u.id = b.blocked_id where b.user_id = $1 order by b.created_at desc`, [me.id]);
    return { blocks: rows.map((r) => ({ ...r, id: viewerRef(me.id, r.id as string), handle: masked(r.handle), name: masked(r.name) })) };
  });
  app.post("/blocks", { schema: { body: { type: "object", properties: { userId: { type: "string", maxLength: 36 }, handle: { type: "string", maxLength: 20 }, game: { type: "string", maxLength: 36 }, power: { type: "string", maxLength: 4 } } } } },
    async (req: FastifyRequest<{ Body: { userId?: string; handle?: string; game?: string; power?: string } }>) => {
      const me = await need(req);
      const b = req.body ?? {};
      let id: string | null = null;
      if (b.game && b.power) id = (await pool.query("select user_id from seats where game_id = $1 and power = $2", [b.game, b.power])).rows[0]?.user_id ?? null;
      // A game alone: its host ("Block host" in Open games and the lobby), for a public lobby or a game you're in.
      else if (b.game && UUID.test(b.game)) id = (await pool.query(
        `select g.host_id from games g where g.id = $1 and ((g.status = 'lobby' and coalesce((g.config->>'public')::boolean, false))
            or exists (select 1 from seats s where s.game_id = g.id and s.user_id = $2))`, [b.game, me.id])).rows[0]?.host_id ?? null;
      else if (b.handle) id = (await pool.query("select id from users where handle = $1", [b.handle.toLowerCase()])).rows[0]?.id ?? null;
      else if (b.userId && /^[0-9a-f-]{36}$/.test(b.userId)) id = b.userId;
      if (!id) throw new AuthError(404, "No such player");
      if (id === me.id) throw new AuthError(400, "You can't block yourself");
      await pool.query("insert into blocks (user_id, blocked_id) values ($1,$2) on conflict do nothing", [me.id, id]);
      // Blocking also ends any friendship (table exists from migration 5 on).
      const ended = await pool.query("delete from friendships where (a = $1 and b = $2) or (a = $2 and b = $1)", [me.id, id]).catch(() => null);
      await blocksChanged(me.id);
      // Their friends list loses this player, as it would after Remove; nothing tells them it was a block.
      if (ended?.rowCount) await notifyUser(id, "friends");
      return { ok: true };
    });
  app.delete("/blocks/:id", async (req: FastifyRequest<{ Params: { id: string } }>) => {
    const me = await need(req);
    // the reference from GET /blocks (or the account id), among this player's own blocks
    const who = resolveRef(me.id, req.params.id, (await pool.query("select blocked_id from blocks where user_id = $1", [me.id])).rows.map((r) => r.blocked_id));
    if (!who) throw new AuthError(404, "Not blocked");
    await pool.query("delete from blocks where user_id = $1 and blocked_id = $2", [me.id, who]);
    await blocksChanged(me.id);
    return { ok: true };
  });
}
