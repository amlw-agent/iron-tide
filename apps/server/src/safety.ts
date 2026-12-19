// Chat safety: report a message (stored and emailed to the moderator) and block players (their messages are hidden
// from you, and they can't send you friend requests or invites). The language filter itself is the engine's.
import type { FastifyInstance, FastifyRequest } from "fastify";
import { REPORT_EMAIL, type GameState, type PowerId } from "@game/engine";
import { pool } from "./db";
import { masked } from "./names";
import { mailer } from "./mailer";
import { AuthError, sessionFromRequest } from "./auth";

const need = async (req: FastifyRequest) => { const s = await sessionFromRequest(req); if (!s) throw new AuthError(401, "Sign in first"); return s.user; };
const MODERATOR = () => process.env.MODERATOR_EMAIL ?? REPORT_EMAIL;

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
      const sender = seats.find((s) => s.power === msg.from)?.user_id ?? null;
      const { rows: [r] } = await pool.query(
        "insert into chat_reports (reporter_id, reported_id, game_id, message_id, text, reason) values ($1,$2,$3,$4,$5,$6) returning id",
        [me.id, sender, g.id, msg.id, msg.text, req.body.reason ?? ""]);
      const { rows: [who] } = sender ? await pool.query("select handle from users where id = $1", [sender]) : { rows: [null] };
      await mailer.send({ to: MODERATOR(), subject: `Iron Tide chat report #${r.id}`,
        text: `Reported by @${me.handle} in "${g.name}" (game ${g.id}).\nSender: ${who ? `@${who.handle}` : "a CPU or former player"} as ${msg.from as PowerId}.\nMessage: ${msg.text}\nReason: ${req.body.reason || "(none given)"}` }).catch(() => {});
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
