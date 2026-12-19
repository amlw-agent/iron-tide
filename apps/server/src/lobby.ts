// Friends, group lobbies, invites and Find a game. A lobby game is split into player groups by the engine
// (buildGroups: 2 to 5 players, each playing a fixed set of powers, the host's group first). Each group's powers are
// seats; a player joining takes every seat of one group.
import crypto from "node:crypto";
import { clientAddress } from "./clientaddr";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { RULES, buildGroups, type PowerId } from "@game/engine";
import type pg from "pg";
import { pool } from "./db";
import { mailer } from "./mailer";
import { AuthError, sessionFromRequest, type User } from "./auth";
import { NO_BLOCK_IN_GAME, blockedBy, blockedWithAny, eitherBlocked } from "./safety";
import { REF_OR_ID, resolveRef, viewerRef } from "./refs";
import { notifyUser, onlineHere } from "./realtime";
import { pushUser } from "./push";
import { HttpError, loadSeats, startGame, viewFor, withGame, type GameRow, type SeatRow } from "./games";
import { JOIN_OPEN_SQL, lobbyClock } from "./listing";
import { allowedName, masked, needsNewName, shownGame, shownGameSql, shownHandle, shownHandleSql, shownName, shownNameSql } from "./names";

const APP_URL = () => process.env.APP_URL ?? "http://localhost:5173";
const need = async (req: FastifyRequest): Promise<User> => { const s = await sessionFromRequest(req); if (!s) throw new AuthError(401, "Sign in first"); return s.user; };
const UUID = /^[0-9a-f-]{36}$/;
/**
 * GET /lobbies/open is limited per signed-in player, not per address, so many players behind one address (school
 * wifi, an office, a carrier's CGNAT) never throttle each other. The apps ask far less than this: the web app every
 * 20 s per visible tab (3 a minute, none while hidden) plus Refresh at most every 2 s; iOS only when the screen opens
 * or on pull or Refresh. One account on three tabs and two iPhones comes to about 15 a minute, 45 with Refresh
 * clicked nonstop. A 429 makes both apps wait out Retry-After (web: openPoll.ts; iOS: OpenGamesThrottle).
 */
export const OPEN_LOBBIES_PER_MIN = () => Number(process.env.OPEN_LOBBIES_RATE_LIMIT_PER_MIN ?? 60);
/** A looser backstop per address (the global limit's default), for requests without a valid session and for floods. */
export const OPEN_LOBBIES_PER_IP_PER_MIN = () => Number(process.env.OPEN_LOBBIES_RATE_LIMIT_PER_IP_PER_MIN ?? 300);
/**
 * The rate-limit key for a request: "user:<id>" for a valid access token (a read-only lookup; the route signs the
 * player in again as usual), else "ip:<address>". Runs before the route, so it never trusts the token blindly: a
 * made-up token falls back to the address.
 */
async function playerKey(req: FastifyRequest): Promise<string> {
  const h = req.headers.authorization;
  if (h?.startsWith("Bearer ")) {
    const hash = crypto.createHash("sha256").update(h.slice(7)).digest("hex");
    const { rows: [s] } = await pool.query("select user_id from sessions where access_hash = $1 and access_expires_at > now()", [hash]);
    if (s) return `user:${s.user_id}`;
  }
  return `ip:${clientAddress(req)}`;
}
/** The most lobbies GET /lobbies/open returns, newest first. */
export const OPEN_LOBBIES_CAP = 50;
const tooMany = () => Object.assign(new Error("Too many requests. Try again in a moment."), { statusCode: 429 });
const groupName = (powers: PowerId[]) => powers.map((p) => RULES.factions[p].name).join(" and ");

export interface GroupState { index: number; powers: PowerId[]; label: string; kind: "human" | "open" | "bot"; userId: string | null; cpuFill: boolean }
export function groupsOf(g: GameRow, seats: SeatRow[]): GroupState[] {
  return (g.config.groups ?? []).map((powers, index) => {
    const s = seats.filter((x) => powers.includes(x.power));
    const human = s.find((x) => x.kind === "human");
    const kind = human ? "human" : s.every((x) => x.kind === "bot") ? "bot" : "open";
    return { index, powers, label: groupName(powers), kind, userId: human?.user_id ?? null, cpuFill: s.some((x) => x.cpu_fill) };
  });
}

async function setGroup(db: pg.PoolClient, gameId: string, powers: PowerId[], kind: "human" | "open" | "bot", userId: string | null, cpuFill = false) {
  await db.query("update seats set kind = $3, user_id = $4, cpu_fill = $5 where game_id = $1 and power = any($2)", [gameId, powers, kind, userId, cpuFill]);
}
/**
 * Seat `user` in group `want` (or the first open one). In a lobby the game starts by itself once every group has a
 * player. In a running game only a group the CPU is holding for an absent player can be taken over.
 */
async function seatPlayer(gameId: string, user: User, want?: number) {
  return withGame(gameId, async (db, g, seats) => {
    if (!g.config.groups) throw new HttpError(409, "This game uses the older per-power seats; join it with its invite link");
    const groups = groupsOf(g, seats);
    if (groups.some((x) => x.userId === user.id)) return { id: g.id, started: g.status !== "lobby" };
    if (g.status === "finished") throw new HttpError(409, "That game is over");
    const free = groups.filter((x) => (g.status === "lobby" ? x.kind === "open" : x.cpuFill));
    const pick = want !== undefined ? free.find((x) => x.index === want) : free[0];
    // A block between this player and anyone in the game (any seated human, or the host), either way, refuses the join
    // with exactly the answer a full game gives, so it never tells who blocked whom (by code, by id, CPU takeover).
    if (!pick || (await blockedWithAny(user.id, [g.host_id, ...seats.map((x) => x.user_id)], db)))
      throw new HttpError(409, g.status === "lobby" ? "No seat is free" : "There's no CPU seat to take over");
    await setGroup(db, g.id, pick.powers, "human", user.id);
    await db.query("update game_invites set status = 'accepted' where game_id = $1 and to_user = $2", [g.id, user.id]);
    let started = g.status !== "lobby";
    if (g.status === "lobby") {
      const now = await loadSeats(db, g.id);
      if (!now.some((s) => s.kind === "open")) { await startGame(db, g, now, null); started = true; }
    }
    return { id: g.id, group: pick.index, started };
  });
}

async function areFriends(a: string, b: string) {
  const { rowCount } = await pool.query("select 1 from friendships where status = 'accepted' and ((a = $1 and b = $2) or (a = $2 and b = $1))", [a, b]);
  return !!rowCount;
}
/** Another player as `me` sees them: a per-viewer reference instead of their account id (refs.ts), name and handle
 * through the name filter. */
const publicUser = (me: User, r: any) => ({ id: viewerRef(me.id, r.id as string), handle: masked(r.handle), name: masked(r.name), avatar: r.avatar });

export function registerLobbyRoutes(app: FastifyInstance) {
  // ---------- friends ----------

  app.get("/users/search", async (req: FastifyRequest<{ Querystring: { handle?: string } }>) => {
    const me = await need(req);
    const h = String(req.query.handle ?? "").trim().toLowerCase().replace(/^@/, "");
    if (!/^[a-z0-9_]{3,20}$/.test(h)) return { user: null };
    const { rows: [u] } = await pool.query(`select u.id, ${shownHandleSql()} as handle, ${shownNameSql()} as name, u.avatar from users u where u.handle = $1`, [h]);
    if (!u || u.id === me.id || (await eitherBlocked(me.id, u.id))) return { user: null };
    return { user: publicUser(me, u) };
  });

  app.get("/friends", async (req) => {
    const me = await need(req);
    const { rows } = await pool.query(
      `select f.a, f.b, f.status, u.id, ${shownHandleSql()} as handle, ${shownNameSql()} as name, u.avatar from friendships f
         join users u on u.id = case when f.a = $1 then f.b else f.a end
        where f.a = $1 or f.b = $1 order by u.handle`, [me.id]);
    const card = (r: any) => ({ ...publicUser(me, r), online: onlineHere(r.id) });
    return {
      friends: rows.filter((r) => r.status === "accepted").map(card),
      incoming: rows.filter((r) => r.status === "pending" && r.b === me.id).map(card),
      outgoing: rows.filter((r) => r.status === "pending" && r.a === me.id).map(card),
    };
  });

  app.post("/friends", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } }, schema: { body: { type: "object", properties: { handle: { type: "string", maxLength: 21 }, userId: { type: "string", maxLength: 36 } } } } },
    async (req: FastifyRequest<{ Body: { handle?: string; userId?: string } }>) => {
      const me = await need(req);
      const h = req.body.handle?.trim().toLowerCase().replace(/^@/, "");
      const { rows: [u] } = h ? await pool.query("select id from users where handle = $1", [h])
        : req.body.userId && UUID.test(req.body.userId) ? await pool.query("select id from users where id = $1", [req.body.userId]) : { rows: [] as any[] };
      if (!u || u.id === me.id || (await eitherBlocked(me.id, u.id))) throw new HttpError(404, "No player has that handle");
      const { rows: [back] } = await pool.query("select status from friendships where a = $1 and b = $2", [u.id, me.id]);
      if (back) {
        await pool.query("update friendships set status = 'accepted' where a = $1 and b = $2", [u.id, me.id]);
        await notifyUser(u.id, "friends");
        return { status: "accepted" };
      }
      await pool.query("insert into friendships (a, b) values ($1, $2) on conflict do nothing", [me.id, u.id]);
      await notifyUser(u.id, "friends");
      await pushUser(u.id, { kind: "friends", title: "Friend request", body: `${masked(shownName(me))} (@${masked(shownHandle(me))}) wants to be friends` }).catch(() => {});
      const { rows: [f] } = await pool.query("select status from friendships where a = $1 and b = $2", [me.id, u.id]);
      return { status: f.status };
    });

  app.post("/friends/:id/accept", async (req: FastifyRequest<{ Params: { id: string } }>) => {
    const me = await need(req);
    // the requester, among this player's own incoming requests (a reference from GET /friends, or their account id)
    const from = resolveRef(me.id, req.params.id, (await pool.query("select a from friendships where b = $1 and status = 'pending'", [me.id])).rows.map((r) => r.a));
    if (!from) throw new HttpError(404, "No such request");
    const { rowCount } = await pool.query("update friendships set status = 'accepted' where a = $1 and b = $2 and status = 'pending'", [from, me.id]);
    if (!rowCount) throw new HttpError(404, "No such request");
    await notifyUser(from, "friends");
    return { status: "accepted" };
  });

  /** Remove a friend, decline a request or withdraw one. */
  app.delete("/friends/:id", async (req: FastifyRequest<{ Params: { id: string } }>) => {
    const me = await need(req);
    const other = resolveRef(me.id, req.params.id, (await pool.query("select case when a = $1 then b else a end as o from friendships where a = $1 or b = $1", [me.id])).rows.map((r) => r.o));
    if (!other) return { ok: true }; // nothing between you (as before: removing twice is fine)
    await pool.query("delete from friendships where (a = $1 and b = $2) or (a = $2 and b = $1)", [me.id, other]);
    await notifyUser(other, "friends");
    return { ok: true };
  });

  // ---------- lobbies ----------

  app.post("/lobbies", { schema: { body: { type: "object", required: ["name", "players"], properties: {
    name: { type: "string", maxLength: 60 }, players: { type: "integer", minimum: 2, maximum: 5 }, hostGroup: { type: "integer", minimum: 0, maximum: 4 },
    turnHours: { type: "number" }, joinHours: { type: "number" }, toggles: { type: "object" }, public: { type: "boolean" },
    invite: { type: "array", maxItems: 4, items: { type: "string", maxLength: 40 } } } } } },
    async (req: FastifyRequest<{ Body: { name: string; players: number; hostGroup?: number; turnHours?: number; joinHours?: number; toggles?: Record<string, boolean | number>; public?: boolean; invite?: string[] } }>) => {
      const me = await need(req);
      const b = req.body;
      if (!b.name.trim()) throw new HttpError(400, "Name the game");
      // The iOS app names an unnamed game "<your name> war". If your stored name is one the filter now refuses, that
      // would be refused too, though you typed nothing; it becomes "My war" instead (this also covers older builds).
      const name = needsNewName(me.name) && b.name.trim() === `${me.name} war` ? "My war" : b.name.trim();
      allowedName(name, "gameName");
      return createLobby(me, { ...b, name });
    });

  app.post("/lobbies/join", { config: { rateLimit: { max: 20, timeWindow: "1 minute" } }, schema: { body: { type: "object", properties: { code: { type: "string", maxLength: 32 }, gameId: { type: "string", maxLength: 36 }, group: { type: "integer", minimum: 0, maximum: 4 } } } } },
    async (req: FastifyRequest<{ Body: { code?: string; gameId?: string; group?: number } }>) => {
      const me = await need(req);
      // By code: any game whose code you were given, even after its time for joining ran out (listing.ts). By id (Open
      // games): only a public game, so a private one can't be joined by guessing or reusing its id, and only while it is
      // still listed, so a stale list never seats a stranger in a lobby whose join window has expired.
      const { rows: [g] } = req.body.code ? await pool.query("select id from games where invite_code = $1", [req.body.code.trim()])
        : req.body.gameId && UUID.test(req.body.gameId) ? await pool.query(
          `select g.id from games g where g.id = $1 and coalesce((g.config->>'public')::boolean, false)
              and (g.status <> 'lobby' or ${JOIN_OPEN_SQL("$2")})`, [req.body.gameId, lobbyClock.now()]) : { rows: [] as any[] };
      if (!g) throw new HttpError(404, req.body.code ? "That invite code doesn't match a game" : "That game isn't open to join");
      return seatPlayer(g.id, me, req.body.group);
    });

  app.post("/games/:id/invites", { config: { rateLimit: { max: 30, timeWindow: "1 minute" } }, schema: { body: { type: "object", properties: { userId: { type: "string", maxLength: 40 }, handle: { type: "string", maxLength: 21 }, group: { type: "integer", minimum: 0, maximum: 4 } } } } },
    async (req: FastifyRequest<{ Params: { id: string }; Body: { userId?: string; handle?: string; group?: number } }>) => {
      const me = await need(req);
      const h = req.body.handle?.trim().toLowerCase().replace(/^@/, "");
      const { rows: [to] } = h ? await pool.query("select id, email, notify from users where handle = $1", [h])
        : req.body.userId && REF_OR_ID.test(req.body.userId) ? await (async () => {
          // a friend card's id (refs.ts): resolved among this player's accepted friends only
          const friends = (await pool.query("select case when a = $1 then b else a end as o from friendships where (a = $1 or b = $1) and status = 'accepted'", [me.id])).rows.map((r) => r.o as string);
          const id = resolveRef(me.id, req.body.userId!, friends);
          return id ? pool.query("select id, email, notify from users where id = $1", [id]) : { rows: [] as any[] };
        })() : { rows: [] as any[] };
      if (!to || !(await areFriends(me.id, to.id))) throw new HttpError(404, "You can only invite friends");
      const out = await withGame(req.params.id, async (db, g, seats) => {
        if (!groupsOf(g, seats).some((x) => x.userId === me.id)) throw new HttpError(403, "You're not in this game");
        const groups = groupsOf(g, seats);
        if (groups.some((x) => x.userId === to.id)) throw new HttpError(409, "They're already playing");
        const free = groups.filter((x) => (g.status === "lobby" ? x.kind === "open" : x.cpuFill));
        const pick = req.body.group !== undefined ? free.find((x) => x.index === req.body.group) : free[0];
        if (!pick) throw new HttpError(409, "No seat is free for them");
        await db.query(
          `insert into game_invites (game_id, from_user, to_user, grp) values ($1,$2,$3,$4)
           on conflict (game_id, to_user) do update set grp = excluded.grp, status = 'pending', from_user = excluded.from_user, created_at = now()`,
          [g.id, me.id, to.id, pick.index]);
        return { g, pick };
      });
      await notifyUser(to.id, "invite");
      // The invited player isn't the host or the sender: the override first, then the filter.
      const from = masked(shownName(me)), game = masked(shownGame(out.g));
      await pushUser(to.id, { kind: "invite", game: out.g.id, title: "Game invitation", body: `${from} invited you to play ${out.pick.label} in "${game}"` }).catch(() => {});
      if (to.email && to.notify) await mailer.send({ to: to.email, subject: `${from} invited you to "${game}"`,
        text: `${from} (@${masked(shownHandle(me))}) invited you to play ${out.pick.label} in "${game}".\n\nOpen Iron Tide to accept: ${APP_URL()}/?game=${out.g.id}` }).catch(() => {});
      return { ok: true, group: out.pick.index };
    });

  app.get("/invites", async (req) => {
    const me = await need(req);
    const { rows } = await pool.query(
      `select i.id, i.game_id, i.grp, ${shownGameSql()} as name, g.status, g.config, ${shownHandleSql()} as from_handle, ${shownNameSql()} as from_name
         from game_invites i join games g on g.id = i.game_id left join users u on u.id = i.from_user
        where i.to_user = $1 and i.status = 'pending' and g.status <> 'finished' order by i.created_at desc`, [me.id]);
    return { invites: rows.map((r) => ({ id: r.id, gameId: r.game_id, name: masked(r.name), status: r.status, group: r.grp,
      groupLabel: r.config.groups?.[r.grp] ? groupName(r.config.groups[r.grp]) : "", from: { handle: masked(r.from_handle), name: masked(r.from_name) } })) };
  });
  app.post("/invites/:id/accept", async (req: FastifyRequest<{ Params: { id: string } }>) => {
    const me = await need(req);
    const { rows: [i] } = await pool.query("select game_id, grp from game_invites where id = $1 and to_user = $2 and status = 'pending'", [Number(req.params.id) || 0, me.id]);
    if (!i) throw new HttpError(404, "That invite has gone");
    try { return await seatPlayer(i.game_id, me, i.grp); }
    catch (e) { if (e instanceof HttpError && e.status === 409) return seatPlayer(i.game_id, me); throw e; } // their seat went: any free one
  });
  app.post("/invites/:id/decline", async (req: FastifyRequest<{ Params: { id: string } }>) => {
    const me = await need(req);
    await pool.query("update game_invites set status = 'declined' where id = $1 and to_user = $2", [Number(req.params.id) || 0, me.id]);
    return { ok: true };
  });

  /** Start without waiting: the CPU plays every empty group until a player takes it over. */
  app.post("/games/:id/start-now", async (req: FastifyRequest<{ Params: { id: string } }>) => {
    const me = await need(req);
    return withGame(req.params.id, async (db, g, seats) => {
      if (g.host_id !== me.id) throw new HttpError(403, "Only the host can start the game");
      if (g.status !== "lobby") throw new HttpError(409, "Already started");
      await db.query("update seats set kind = 'bot', cpu_fill = true where game_id = $1 and kind = 'open'", [g.id]);
      const now = await loadSeats(db, g.id);
      return viewFor(await startGame(db, g, now, me.id), now, me);
    });
  });

  /** Leave a game. A lobby seat opens again (the host leaving cancels the lobby); in a running game the CPU takes over. */
  app.post("/games/:id/leave", async (req: FastifyRequest<{ Params: { id: string } }>) => {
    const me = await need(req);
    const r = await withGame(req.params.id, async (db, g, seats) => {
      const mine = seats.filter((s) => s.user_id === me.id).map((s) => s.power);
      if (!mine.length) throw new HttpError(404, "You're not in this game");
      if (g.status === "lobby" && g.host_id === me.id) { await db.query("delete from games where id = $1", [g.id]); return { cancelled: true, others: seats.filter((s) => s.user_id && s.user_id !== me.id).map((s) => s.user_id!) }; }
      if (g.status === "lobby") await db.query("update seats set kind = 'open', user_id = null where game_id = $1 and user_id = $2", [g.id, me.id]);
      else if (g.status === "active") {
        await db.query("update seats set kind = 'bot', user_id = null, cpu_fill = true where game_id = $1 and user_id = $2", [g.id, me.id]);
        if (g.state && mine.includes(g.state.active)) await db.query("update games set turn_deadline = now() where id = $1", [g.id]);
        if (g.host_id === me.id) await db.query("update games set host_id = (select user_id from seats where game_id = $1 and user_id is not null limit 1) where id = $1", [g.id]);
      } else await db.query("update seats set user_id = null where game_id = $1 and user_id = $2", [g.id, me.id]);
      return { cancelled: false, others: [] as string[] };
    });
    for (const u of new Set(r.others)) await notifyUser(u, "games");
    return { ok: true, cancelled: r.cancelled };
  });

  /**
   * P1 (candidate 2): the host of a lobby that hasn't started removes a player they have blocked. The seat opens again.
   * Only for a player the host blocked, so it is not a general kick. The removed player is told only that they were
   * removed from the lobby (a user event and a push), never why. Anyone else who blocked someone uses Leave (no penalty).
   */
  app.post("/games/:id/remove-seat", { schema: { body: { type: "object", required: ["power"], properties: { power: { type: "string", maxLength: 4 } } } } },
    async (req: FastifyRequest<{ Params: { id: string }; Body: { power: string } }>) => {
      const me = await need(req);
      const out = await withGame(req.params.id, async (db, g, seats) => {
        if (g.host_id !== me.id) throw new HttpError(403, "Only the host can remove a player");
        if (g.status !== "lobby") throw new HttpError(409, "The game has started");
        const target = seats.find((s) => s.power === req.body.power)?.user_id;
        if (!target || target === me.id || !(await blockedBy(me.id)).has(target)) throw new HttpError(404, "That seat can't be removed");
        await db.query("update seats set kind = 'open', user_id = null where game_id = $1 and user_id = $2", [g.id, target]);
        await db.query("update game_invites set status = 'declined' where game_id = $1 and to_user = $2", [g.id, target]);
        await db.query("update games set version = version + 1, updated_at = now() where id = $1", [g.id]);
        const now = await loadSeats(db, g.id);
        const { rows: [ng] } = await db.query("select * from games where id = $1", [g.id]);
        return { removed: target, view: await viewFor(ng, now, me) };
      });
      await notifyUser(out.removed, "removed"); // the apps say "You were removed from the lobby." and nothing more
      await notifyUser(out.removed, "games");
      await pushUser(out.removed, { kind: "games", title: "Removed from the lobby", body: "You were removed from the lobby." }).catch(() => {});
      return out.view;
    });

  // ---------- Find a game ----------

  /**
   * Public lobbies with a free seat that this player could join (not their own, nobody in it on either side of a block, still open for
   * joining: see listing.ts), newest first, optionally only for one player count. Each lists its groups so the player
   * can pick a side. At most OPEN_LOBBIES_CAP, newest first (no paging: neither app shows more).
   * Its own limits instead of the global one: per player (OPEN_LOBBIES_PER_MIN) and a looser one per address.
   */
  const ipBackstop = app.createRateLimit({ max: OPEN_LOBBIES_PER_IP_PER_MIN(), timeWindow: "1 minute", keyGenerator: (req) => `open-lobbies-ip:${clientAddress(req)}` });
  app.get("/lobbies/open", {
    config: { rateLimit: { max: OPEN_LOBBIES_PER_MIN(), timeWindow: "1 minute", keyGenerator: playerKey, errorResponseBuilder: tooMany } },
    onRequest: async (req, reply) => {
      const r = await ipBackstop(req);
      if (!r.isAllowed && r.isExceeded) { reply.header("retry-after", r.ttlInSeconds); throw tooMany(); }
    },
  },
    async (req: FastifyRequest<{ Querystring: { players?: string } }>) => {
    const me = await need(req);
    const n = Number(req.query.players);
    const players = Number.isInteger(n) && n >= 2 && n <= 5 ? n : null;
    const { rows } = await pool.query(
      `select g.id, ${shownGameSql()} as name, g.host_id, g.config, g.created_at, ${shownHandleSql()} as host_handle from games g
         left join users u on u.id = g.host_id
        where g.status = 'lobby' and (g.config->>'public')::boolean and g.config ? 'groups'
          and ($1::int is null or (g.config->>'players')::int = $1)
          and exists (select 1 from seats s where s.game_id = g.id and s.kind = 'open')
          and not exists (select 1 from seats s where s.game_id = g.id and s.user_id = $2)
          and ${NO_BLOCK_IN_GAME("$2")}
          and ${JOIN_OPEN_SQL("$3")}
        order by g.created_at desc limit ${OPEN_LOBBIES_CAP}`, [players, me.id, lobbyClock.now()]);
    if (!rows.length) return { lobbies: [] };
    const { rows: seats } = await pool.query(
      `select s.game_id, s.power, s.kind, s.user_id, s.cpu_fill, ${shownHandleSql()} as handle from seats s left join users u on u.id = s.user_id
        where s.game_id = any($1)`, [rows.map((r) => r.id)]);
    return {
      lobbies: rows.map((r) => {
        const mine = seats.filter((s) => s.game_id === r.id);
        const groups = groupsOf(r as GameRow, mine).map((x) => ({
          index: x.index, label: x.label, powers: x.powers, open: x.kind === "open",
          // Strangers see these lobbies: names and handles go through the name filter (see names.ts).
          player: x.userId ? masked(mine.find((s) => s.user_id === x.userId)?.handle ?? null) : null,
        }));
        return {
          id: r.id, name: masked(r.name), players: r.config.players, turnHours: r.config.turnHours, toggles: r.config.toggles ?? {},
          host: { handle: masked(r.host_handle) }, createdAt: r.created_at, groups,
        };
      }),
    };
  });

  /** Join the oldest public lobby for this many players with a free seat that is still open for joining, or open a new one. */
  app.post("/matchmaking", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } }, schema: { body: { type: "object", required: ["players"], properties: { players: { type: "integer", minimum: 2, maximum: 5 } } } } },
    async (req: FastifyRequest<{ Body: { players: number } }>) => {
      const me = await need(req);
      const { rows } = await pool.query(
        `select g.id from games g
          where g.status = 'lobby' and (g.config->>'public')::boolean and (g.config->>'players')::int = $1
            and exists (select 1 from seats s where s.game_id = g.id and s.kind = 'open')
            and not exists (select 1 from seats s where s.game_id = g.id and s.user_id = $2)
            and ${NO_BLOCK_IN_GAME("$2")}
            and ${JOIN_OPEN_SQL("$3")}
          order by g.created_at limit 5`, [req.body.players, me.id, lobbyClock.now()]);
      for (const r of rows) {
        try { return { ...(await seatPlayer(r.id, me)), created: false }; } catch (e) { if (!(e instanceof HttpError)) throw e; }
      }
      const made = await createLobby(me, { name: `Open war (${req.body.players} players)`, players: req.body.players, hostGroup: crypto.randomInt(0, req.body.players), public: true });
      return { id: made.id, created: true, started: false };
    });
}

async function createLobby(me: User, b: { name: string; players: number; hostGroup?: number; turnHours?: number; joinHours?: number; toggles?: Record<string, boolean | number>; public?: boolean; invite?: string[] }) {
  const groups = buildGroups(b.players, b.hostGroup ?? 0);
  const config = {
    seed: crypto.randomInt(1, 2 ** 31), toggles: b.toggles ?? {}, players: b.players, groups, public: !!b.public,
    turnHours: Math.min(168, Math.max(0.05, Number(b.turnHours ?? 24))), joinHours: Math.min(168, Math.max(1, Number(b.joinHours ?? 24))),
  };
  const code = crypto.randomBytes(5).toString("hex");
  const db = await pool.connect();
  let id: string;
  try {
    await db.query("begin");
    id = (await db.query("insert into games (name, host_id, invite_code, config) values ($1,$2,$3,$4) returning id", [b.name.trim(), me.id, code, JSON.stringify(config)])).rows[0].id;
    for (const [i, powers] of groups.entries()) for (const p of powers)
      await db.query("insert into seats (game_id, power, kind, user_id) values ($1,$2,$3,$4)", [id, p, i === 0 ? "human" : "open", i === 0 ? me.id : null]);
    await db.query("commit");
  } catch (e) { await db.query("rollback"); throw e; } finally { db.release(); }
  // the friend cards' ids (refs.ts), resolved among this player's accepted friends; group i + 1 for the i-th
  const friends = (await pool.query("select case when a = $1 then b else a end as o from friendships where (a = $1 or b = $1) and status = 'accepted'", [me.id])).rows.map((r) => r.o as string);
  for (const [i, ref] of (b.invite ?? []).entries()) {
    const friend = resolveRef(me.id, ref, friends);
    if (!friend) continue;
    const grp = 1 + i;
    if (grp >= groups.length) continue;
    await pool.query("insert into game_invites (game_id, from_user, to_user, grp) values ($1,$2,$3,$4) on conflict do nothing", [id, me.id, friend, grp]);
    await notifyUser(friend, "invite");
    await pushUser(friend, { kind: "invite", game: id, title: "Game invitation", body: `${masked(shownName(me))} invited you to "${masked(b.name.trim())}"` }).catch(() => {});
  }
  return { id, inviteCode: code, groups };
}
