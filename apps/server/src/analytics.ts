// Gameplay analytics: the moves played, so balance, the bots and the rules can be studied on real games.
// Stored: a random analytics id per player (never the account id), platform, app version, seed, toggles, who was
// human or CPU, each action with its round, phase and power, and the result; a signed-out local-game upload also carries
// a random install id made on the device. Never stored: IPs, account ids, chat text, names or emails. A player who turns
// sharing off is not logged.
import crypto from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type pg from "pg";
import { POWERS, apply, botDefenderDive, newGame, type Action, type GameState, type PowerId } from "@game/engine";
import { stateDigest } from "@game/scenarios";
import { pool } from "./db";
import { AuthError, sessionFromRequest } from "./auth";

type Db = pg.Pool | pg.PoolClient;
export const MAX_SOLO_ACTIONS = 40_000;

/** The state as the digest sees it: chat is out of band (and never uploaded), so it is left out. */
export const playDigest = (g: GameState) => stateDigest({ ...g, chat: undefined } as GameState);

// ---------- online games ----------

interface SeatLite { power: PowerId; kind: string; user_id: string | null }

/** Open the analytics record of an online game when it starts. */
export async function analyticsStart(db: Db, gameId: string, seed: number, toggles: unknown, seats: SeatLite[]) {
  const ids = await analyticsIds(db, seats.map((s) => s.user_id).filter((x): x is string => !!x));
  const players = POWERS.map((p) => { const s = seats.find((x) => x.power === p); return { power: p, kind: s?.kind === "human" ? "human" : "bot", analytics_id: s?.user_id ? ids.get(s.user_id) ?? null : null }; });
  await db.query(
    `insert into analytics_games (id, source, seed, toggles, players, started_at, platform) values ($1, 'online', $2, $3, $4, now(), 'server')
     on conflict (id) do nothing`, [`online:${gameId}`, seed, JSON.stringify(toggles ?? {}), JSON.stringify(players)]);
}

/** Map user ids to analytics ids, leaving out players who don't share. */
async function analyticsIds(db: Db, userIds: string[]): Promise<Map<string, string>> {
  if (!userIds.length) return new Map();
  const { rows } = await db.query("select id, analytics_id from users where id = any($1) and share_analytics", [userIds]);
  return new Map(rows.map((r) => [r.id as string, r.analytics_id as string]));
}

/** Log one action of an online game (call inside the action's transaction). */
export async function analyticsAction(db: Db, gameId: string, before: GameState, a: Action, actor: "human" | "bot", userId: string | null, turnStartedAt: Date | null) {
  if (a.type === "chat") return;
  if (userId && !(await analyticsIds(db, [userId])).size) return; // sharing off
  await db.query(
    `insert into analytics_actions (game_id, seq, round, phase, power, actor, action, ms_into_turn)
     select $1, coalesce(max(seq), 0) + 1, $2, $3, $4, $5, $6, $7 from analytics_actions where game_id = $1
     on conflict do nothing`,
    [`online:${gameId}`, before.round, before.phase, before.active, actor, JSON.stringify(a), turnStartedAt ? Math.max(0, Date.now() - turnStartedAt.getTime()) : null]);
}
/** A whole bot turn played on the server is logged as one entry. */
export async function analyticsBotTurn(db: Db, gameId: string, before: GameState) {
  await analyticsAction(db, gameId, before, { type: "botTurn" } as unknown as Action, "bot", null, null);
}
/** An undo marks the latest live action of the game as undone. */
export async function analyticsUndo(db: Db, gameId: string) {
  await db.query(
    `update analytics_actions set undone = true where game_id = $1 and seq = (select max(seq) from analytics_actions where game_id = $1 and not undone and actor = 'human')`,
    [`online:${gameId}`]);
}
export async function analyticsFinish(db: Db, gameId: string, s: GameState) {
  await db.query("update analytics_games set winner = $2, rounds = $3, final_digest = $4, finished_at = now(), verified = true where id = $1",
    [`online:${gameId}`, String(s.winner ?? "draw"), s.round, playDigest(s)]);
}

// ---------- solo games uploaded by the apps ----------

export interface SoloUpload {
  id: string; platform: string; appVersion?: string; installId?: string;
  seed: number; toggles: Record<string, boolean | number>;
  /** Who played each power at the start; `{type:"$controllers"}` entries in `actions` record later changes. */
  controllers: Record<string, "human" | "bot">;
  actions: (Action | { type: "$controllers"; controllers: Record<string, "human" | "bot"> })[];
  finalDigest: string;
  finished: boolean;
}

/**
 * Replay an uploaded game with the engine, exactly as the app played it (including the CPU's defensive dives), and
 * check it ends in the digest the app reported. Returns the final state, or an error saying where it went wrong.
 */
export function replaySolo(u: SoloUpload): { state: GameState; log: { before: GameState; a: Action; bot: boolean }[] } | { error: string } {
  let g = newGame(u.seed >>> 0, u.toggles as Partial<GameState["toggles"]>);
  let ctl = { ...u.controllers };
  const log: { before: GameState; a: Action; bot: boolean }[] = [];
  for (let i = 0; i < u.actions.length; i++) {
    const a = u.actions[i]!;
    if (a.type === "$controllers") { ctl = { ...ctl, ...(a as any).controllers }; continue; }
    if ((a as Action).type === "chat") return { error: `step ${i}: chat is never uploaded` };
    const before = g;
    try { g = apply(g, a as Action); g = botDefenderDive(g, a as Action, (p) => ctl[p] === "bot"); }
    catch (e) { return { error: `step ${i}: ${(e as Error).message}` }; }
    log.push({ before, a: a as Action, bot: ctl[before.active] === "bot" });
  }
  if (playDigest(g) !== u.finalDigest) return { error: "the replay ended somewhere else" };
  return { state: g, log };
}

export function registerAnalyticsRoutes(app: FastifyInstance) {
  app.post("/telemetry/games", {
    bodyLimit: 8 * 1024 * 1024,
    config: { rateLimit: { max: 20, timeWindow: "1 minute" } },
    schema: { body: { type: "object", required: ["id", "platform", "seed", "toggles", "controllers", "actions", "finalDigest"], properties: {
      id: { type: "string", maxLength: 80 }, platform: { type: "string", enum: ["ios", "web", "android"] }, appVersion: { type: "string", maxLength: 30 },
      installId: { type: "string", maxLength: 36 }, seed: { type: "integer" }, toggles: { type: "object" }, controllers: { type: "object" },
      actions: { type: "array", maxItems: MAX_SOLO_ACTIONS, items: { type: "object" } }, finalDigest: { type: "string", maxLength: 32 }, finished: { type: "boolean" } } } },
  }, async (req: FastifyRequest<{ Body: SoloUpload }>) => {
    const s = await sessionFromRequest(req);
    let analyticsId: string | null = null;
    if (s) {
      const { rows: [u] } = await pool.query("select analytics_id, share_analytics from users where id = $1", [s.user.id]);
      if (!u.share_analytics) return { ok: true, stored: false };
      analyticsId = u.analytics_id;
    }
    const installId = !analyticsId && req.body.installId && /^[0-9a-f-]{36}$/.test(req.body.installId) ? req.body.installId : null;
    if (!analyticsId && !installId) throw new AuthError(400, "Missing install id");
    const r = replaySolo(req.body);
    if ("error" in r) throw new AuthError(422, `That game didn't replay: ${r.error}`);
    const id = `solo:${crypto.createHash("sha256").update(`${analyticsId ?? installId}:${req.body.id}`).digest("hex").slice(0, 32)}`;
    const players = POWERS.map((p) => ({ power: p, kind: req.body.controllers[p] === "bot" ? "bot" : "human" }));
    const db = await pool.connect();
    try {
      await db.query("begin");
      await db.query("delete from analytics_games where id = $1", [id]); // a re-upload (e.g. the finished game) replaces the earlier one
      await db.query(
        `insert into analytics_games (id, source, analytics_id, install_id, platform, app_version, seed, toggles, players, winner, rounds, final_digest, verified, finished_at)
         values ($1,'solo',$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,true,$12)`,
        [id, analyticsId, installId, req.body.platform, req.body.appVersion?.slice(0, 30) ?? null, req.body.seed, JSON.stringify(req.body.toggles), JSON.stringify(players),
          r.state.winner ? String(r.state.winner) : null, r.state.round, req.body.finalDigest, req.body.finished && r.state.winner ? new Date() : null]);
      const CH = 1000;
      for (let i = 0; i < r.log.length; i += CH) {
        const part = r.log.slice(i, i + CH);
        await db.query(
          `insert into analytics_actions (game_id, seq, round, phase, power, actor, action)
           select $1, x.seq, x.round, x.phase, x.power, x.actor, x.action from jsonb_to_recordset($2::jsonb) as x(seq int, round int, phase text, power text, actor text, action jsonb)`,
          [id, JSON.stringify(part.map((e, k) => ({ seq: i + k + 1, round: e.before.round, phase: e.before.phase, power: e.before.active, actor: e.bot ? "bot" : "human", action: e.a })))]);
      }
      await db.query("commit");
    } catch (e) { await db.query("rollback"); throw e; } finally { db.release(); }
    return { ok: true, stored: true, actions: r.log.length };
  });
}
