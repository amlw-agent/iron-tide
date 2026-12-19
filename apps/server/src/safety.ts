// Chat safety: report a message (stored and emailed to the moderator) and block players (their messages are hidden
// from you, and they can't send you friend requests or invites). The language filter itself is the engine's.
import type { FastifyInstance, FastifyRequest } from "fastify";
import { REPORT_EMAIL, type GameState } from "@game/engine";
import { pool } from "./db";
import { masked } from "./names";
import { mailer } from "./mailer";
import { AuthError, sessionFromRequest } from "./auth";
import { backoffMin, later, safeError } from "./background";

const need = async (req: FastifyRequest) => { const s = await sessionFromRequest(req); if (!s) throw new AuthError(401, "Sign in first"); return s.user; };
const MODERATOR = () => process.env.MODERATOR_EMAIL ?? REPORT_EMAIL;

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
      returning c.id, c.game_id, c.text, c.reason, c.notify_attempts,
        (select handle from users where id = c.reporter_id) as reporter, (select handle from users where id = c.reported_id) as sender,
        (select name from games where id = c.game_id) as game_name`,
    [id, CLAIM_MIN, real]);
  if (!r) return null;
  const mail = { to: MODERATOR(), subject: `Iron Tide chat report #${r.id}`,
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
/** True if either player has blocked the other. */
export async function eitherBlocked(a: string, b: string): Promise<boolean> {
  const { rowCount } = await pool.query("select 1 from blocks where (user_id = $1 and blocked_id = $2) or (user_id = $2 and blocked_id = $1)", [a, b]);
  return !!rowCount;
}

export function registerSafetyRoutes(app: FastifyInstance) {
  app.post("/games/:id/report", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } }, schema: { body: { type: "object", required: ["messageId"], properties: { messageId: { type: "integer" }, reason: { type: "string", maxLength: 500 } } } } },
    async (req: FastifyRequest<{ Params: { id: string }; Body: { messageId: number; reason?: string } }>) => {
      const me = await need(req);
      const { rows: [g] } = await pool.query("select id, name, state from games where id = $1", [req.params.id]);
      const { rows: seats } = await pool.query("select power, user_id from seats where game_id = $1", [req.params.id]);
      if (!g || !seats.some((s) => s.user_id === me.id)) throw new AuthError(404, "No such game");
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

  app.get("/blocks", async (req) => {
    const me = await need(req);
    const { rows } = await pool.query("select u.id, u.handle, u.name from blocks b join users u on u.id = b.blocked_id where b.user_id = $1 order by b.created_at desc", [me.id]);
    return { blocks: rows.map((r) => ({ ...r, handle: masked(r.handle), name: masked(r.name) })) };
  });
  app.post("/blocks", { schema: { body: { type: "object", properties: { userId: { type: "string", maxLength: 36 }, handle: { type: "string", maxLength: 20 }, game: { type: "string", maxLength: 36 }, power: { type: "string", maxLength: 4 } } } } },
    async (req: FastifyRequest<{ Body: { userId?: string; handle?: string; game?: string; power?: string } }>) => {
      const me = await need(req);
      const b = req.body ?? {};
      let id: string | null = null;
      if (b.game && b.power) id = (await pool.query("select user_id from seats where game_id = $1 and power = $2", [b.game, b.power])).rows[0]?.user_id ?? null;
      else if (b.handle) id = (await pool.query("select id from users where handle = $1", [b.handle.toLowerCase()])).rows[0]?.id ?? null;
      else if (b.userId && /^[0-9a-f-]{36}$/.test(b.userId)) id = b.userId;
      if (!id) throw new AuthError(404, "No such player");
      if (id === me.id) throw new AuthError(400, "You can't block yourself");
      await pool.query("insert into blocks (user_id, blocked_id) values ($1,$2) on conflict do nothing", [me.id, id]);
      // Blocking also ends any friendship (table exists from migration 5 on).
      await pool.query("delete from friendships where (a = $1 and b = $2) or (a = $2 and b = $1)", [me.id, id]).catch(() => {});
      return { ok: true };
    });
  app.delete("/blocks/:id", async (req: FastifyRequest<{ Params: { id: string } }>) => {
    const me = await need(req);
    if (!/^[0-9a-f-]{36}$/.test(req.params.id)) throw new AuthError(404, "Not blocked");
    await pool.query("delete from blocks where user_id = $1 and blocked_id = $2", [me.id, req.params.id]);
    return { ok: true };
  });
}
