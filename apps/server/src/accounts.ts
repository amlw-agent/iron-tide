// Accounts: sign-in (Apple, Google, emailed code, legacy password), sessions per device, the account itself,
// account deletion and the player's profile of finished wars.
import type { FastifyInstance, FastifyRequest, FastifyReply } from "fastify";
import { isReviewAccount, reviewCodeMatches } from "./reviewlogin";
import type pg from "pg";
import { POWERS, RULES, type GameState, type PowerId, type Team } from "@game/engine";
import { makeFinishedWar, pickViewer, summarize, type FinishedWar } from "@game/warbook";
import { allowedName, clearOnRename, masked, needsNewName, overrideNote, tellEveryone } from "./names";
import { LOCK, pool } from "./db";
import { mailer } from "./mailer";
import { later } from "./background";
import { queueAppleRevocations, revokeAppleTokens, storeAppleToken } from "./apple";
import {
  AuthError, CODE_TTL_MIN, EMAIL_RE, USER_COLS, accountFor, consumeEmailCode, createSession, issueEmailCode, normalizeHandle,
  banHash, bannedError, claimIdToken, isBanned, providerConfig, refreshSession, sessionFromRequest, verifyIdToken, verifyPassword, type DeviceInfo, type Tokens, type User,
} from "./auth";

export const AVATARS = ["anchor", "eagle", "star", "bear", "lion", "sun", "wings", "tank", "ship", "plane"] as const;

const authLimit = () => ({ max: Number(process.env.AUTH_RATE_LIMIT_PER_MIN ?? 10), timeWindow: "1 minute" });
const device = { type: "object", properties: { platform: { type: "string", maxLength: 10 }, label: { type: "string", maxLength: 60 } } } as const;
const body = (required: string[], properties: Record<string, unknown>) => ({ body: { type: "object", required, properties } });
/**
 * The account as its owner sees it. nameNeedsChange: the stored name or handle would now be refused by the name filter
 * (other players see it starred out), so the apps ask the player to pick another. Older apps ignore the field.
 */
// handleShown: the handle as Open games and every other player see it (starred out if the name filter flags it), so
// Find a game's disclosure names what will actually be published; the owner still gets the stored handle.
const own = (u: User) => ({ ...u, handleShown: masked(u.handle), nameNeedsChange: needsNewName(u.name) || needsNewName(u.handle) });
const signedIn = (t: Tokens, user: User, created = false) => ({ ...t, token: t.accessToken, user: own(user), created });

async function need(req: FastifyRequest) {
  const s = await sessionFromRequest(req);
  if (!s) throw new AuthError(401, "Sign in first");
  return s;
}

export function registerAccountRoutes(app: FastifyInstance) {
  /**
   * A second sign-in limit per email address (in memory only), on top of the per-address one: one account can't be tried
   * from many addresses, and players who share an address aren't all held back by one of them.
   */
  const perEmail = app.createRateLimit({ max: Number(process.env.AUTH_EMAIL_RATE_LIMIT_PER_MIN ?? 10), timeWindow: "1 minute",
    keyGenerator: (req) => `auth-email:${String((req.body as { email?: unknown } | undefined)?.email ?? "").trim().toLowerCase()}` });
  const emailLimited = async (req: FastifyRequest, reply: FastifyReply) => {
    const r = await perEmail(req);
    if (!r.isAllowed && r.isExceeded) { reply.header("retry-after", r.ttlInSeconds); throw new AuthError(429, "Too many tries for this email. Wait a minute and try again."); }
  };
  /** What the sign-in screen can offer. Client ids are public by design. */
  app.get("/auth/config", async () => {
    const c = providerConfig();
    // Email codes need a real mail provider in production (the outbox stub only records them).
    const email = mailer.name !== "outbox" || process.env.NODE_ENV !== "production";
    return { email, apple: c.appleServiceId ? { serviceId: c.appleServiceId } : null, google: c.googleWebClientId ? { clientId: c.googleWebClientId } : null };
  });

  app.post("/auth/email/start", { config: { rateLimit: authLimit() }, schema: body(["email"], { email: { type: "string", maxLength: 254 } }) },
    async (req: FastifyRequest<{ Body: { email: string } }>, reply: FastifyReply) => {
      await emailLimited(req, reply);
      const email = req.body.email.trim().toLowerCase();
      if (!EMAIL_RE.test(email)) throw new AuthError(400, "Enter a valid email");
      if (mailer.name === "outbox" && process.env.NODE_ENV === "production") throw new AuthError(503, "Email sign-in isn't available yet. Use Sign in with Apple.");
      if (isReviewAccount(email)) { console.log("auth: review account sign-in requested (no email sent)"); return { ok: true }; }
      const code = await issueEmailCode(email);
      await mailer.send({ to: email, subject: `Your Iron Tide sign-in code: ${code}`,
        text: `Your sign-in code is ${code}\n\nIt works for ${CODE_TTL_MIN} minutes. If you didn't ask for it, ignore this email.` });
      return { ok: true }; // the same answer whether or not an account exists
    });

  app.post("/auth/email/verify", { config: { rateLimit: authLimit() }, schema: body(["email", "code"], { email: { type: "string", maxLength: 254 }, code: { type: "string", maxLength: 10 }, device }) },
    async (req: FastifyRequest<{ Body: { email: string; code: string; device?: DeviceInfo } }>, reply: FastifyReply) => {
      await emailLimited(req, reply);
      const email = req.body.email.trim().toLowerCase();
      const review = isReviewAccount(email);
      if (!(review ? reviewCodeMatches(email, req.body.code) : await consumeEmailCode(email, req.body.code))) throw new AuthError(401, "That code is wrong or has expired. Ask for a new one.");
      if (review) console.log("auth: review account signed in");
      const { user, created } = await accountFor({ provider: "email", subject: email, email, emailVerified: true });
      return signedIn(await createSession(user.id, req.body.device), user, created);
    });

  for (const p of ["apple", "google"] as const) {
    app.post(`/auth/${p}`, { config: { rateLimit: authLimit() }, schema: body(["idToken"], {
      idToken: { type: "string", maxLength: 8192 }, nonce: { type: "string", maxLength: 200 }, name: { type: "string", maxLength: 40 }, device,
      // Apple only: the one-time authorization code (and, from the web, the redirect URI it was issued for).
      authorizationCode: { type: "string", maxLength: 4096 }, redirectUri: { type: "string", maxLength: 2048 } }) },
      async (req: FastifyRequest<{ Body: { idToken: string; nonce?: string; name?: string; device?: DeviceInfo; authorizationCode?: string; redirectUri?: string } }>) => {
        const id = await verifyIdToken(p, req.body.idToken, req.body.nonce);
        // Apple sends the name only to the app, only on the first sign-in; the app passes it along.
        if (!id.name && req.body.name?.trim()) id.name = req.body.name.trim();
        const { user, created } = await accountFor(id);
        // Kept only to revoke at account deletion; skipped unless the Sign in with Apple key is configured.
        if (p === "apple" && req.body.authorizationCode)
          later("apple token", () => storeAppleToken(user.id, id.audience, req.body.authorizationCode, req.body.redirectUri));
        return signedIn(await createSession(user.id, req.body.device), user, created);
      });
  }

  /**
   * Proposal A3: a suspended player deletes their account from the sign-in screen. They prove the suspended identity the
   * same way as signing in (an Apple or Google ID token with its nonce, or a fresh emailed code), and the account is
   * deleted at once, exactly as DELETE /me. Nothing else happens: no session or token is issued, so it can't be used to
   * play; it only works for accounts with a ban in force (everyone else uses DELETE /me); it never creates or links an
   * account; it is rate-limited like sign-in; and the log line names only the kind of sign-in.
   */
  const proofSchema = body(["provider"], {
    provider: { type: "string", enum: ["apple", "google", "email"] }, idToken: { type: "string", maxLength: 8192 }, nonce: { type: "string", maxLength: 200 },
    email: { type: "string", maxLength: 254 }, code: { type: "string", maxLength: 10 } });
  type Proof = { provider: "apple" | "google" | "email"; idToken?: string; nonce?: string; email?: string; code?: string };

  /** Checks the proof (each ID token once; an emailed code once) and returns the identity it proves. */
  async function proven(b: Proof): Promise<{ provider: string; subject: string }> {
    if (b.provider === "email") {
      const email = (b.email ?? "").trim().toLowerCase();
      if (!EMAIL_RE.test(email) || !b.code) throw new AuthError(400, "Enter your email and the code we sent");
      if (!(await consumeEmailCode(email, b.code))) throw new AuthError(401, "That code is wrong or has expired. Ask for a new one.");
      return { provider: "email", subject: email };
    }
    // The nonce is required here (it is optional for sign-in), so a token can't be reused outside the app's own request.
    if (!b.idToken || !b.nonce) throw new AuthError(400, "Sign in again to confirm");
    const id = await verifyIdToken(b.provider, b.idToken, b.nonce);
    // Each token works once here: a copy of an earlier request can't be replayed while the token is still valid.
    if (!(await claimIdToken(b.idToken, id.expiresAt))) throw new AuthError(401, "That confirmation was already used. Confirm again.", { code: "replayed" });
    return { provider: b.provider, subject: id.subject };
  }
  /** The account behind a proven identity (an emailed code also proves the account's own verified address). */
  const accountOf = async (p: { provider: string; subject: string }): Promise<string | undefined> => (await pool.query(
    `select user_id from identities where provider = $1 and subject = $2
     union select id from users where $1 = 'email' and email = $2 limit 1`, [p.provider, p.subject])).rows[0]?.user_id;
  /**
   * True if an account behind this identity was deleted while it had a ban on record: the ban outlives the account with
   * user_id cleared and only the hashed identity left. Asked only after the identity is proven, so it tells the holder
   * of that identity about their own account and nothing about anyone else's.
   */
  const deletedWhileBanned = async (p: { provider: string; subject: string }) => !!(await pool.query(
    "select 1 from ban_identities i join bans b on b.id = i.ban_id where b.user_id is null and i.provider = $1 and i.subject_hash = $2 limit 1",
    [p.provider, banHash(p.provider, p.subject)])).rowCount;
  const gone = async (p: { provider: string; subject: string }) => (await deletedWhileBanned(p))
    ? new AuthError(404, "This account has already been deleted.", { code: "already_deleted" })
    : new AuthError(404, "There is no account for that sign-in, so there is nothing to delete.", { code: "not_found" });

  app.post("/auth/delete-suspended", { config: { rateLimit: authLimit() }, schema: proofSchema },
    async (req: FastifyRequest<{ Body: Proof }>) => {
      const who = await proven(req.body);
      const userId = await accountOf(who);
      if (!userId) throw await gone(who);
      // One deletion per account at a time: a second request while one runs is told so, and finds nothing once it's done.
      const lock = await pool.connect();
      try {
        const { rows: [l] } = await lock.query("select pg_try_advisory_lock($1, hashtext($2)) as ok", [LOCK.deletion, userId]);
        if (!l.ok) throw new AuthError(409, "A deletion for this account is already in progress.", { code: "in_progress" });
        try {
          if (!(await pool.query("select 1 from users where id = $1", [userId])).rowCount) throw await gone(who);
          if (!(await isBanned(userId))) throw new AuthError(409, "This account isn't suspended. Sign in and use Account > Delete account.", { code: "not_suspended" });
          await revokeAppleTokens(userId); // never throws; what it can't revoke is queued by deleteAccount
          // One transaction: on any failure nothing is deleted and the ban stays; the player can simply try again.
          if (!(await deleteAccount(userId))) throw await gone(who);
        } finally { await lock.query("select pg_advisory_unlock($1, hashtext($2))", [LOCK.deletion, userId]); }
      } finally { lock.release(); }
      console.log(`moderation: a suspended account was deleted at the player's request (sign-in: ${req.body.provider})`);
      return { ok: true, deleted: true };
    });

  /**
   * Whether a suspended player's deletion went through, for when the answer to delete-suspended was lost. Read-only: it
   * needs the same fresh proof, changes nothing and issues nothing. `deleted` (the account is gone and its ban remains),
   * `exists` (the account is still there; `suspended` says whether it is suspended) or `none` (no record of it).
   */
  app.post("/auth/delete-suspended/status", { config: { rateLimit: authLimit() }, schema: proofSchema },
    async (req: FastifyRequest<{ Body: Proof }>) => {
      const who = await proven(req.body);
      const userId = await accountOf(who);
      if (userId) return { status: "exists", suspended: await isBanned(userId) };
      return { status: (await deletedWhileBanned(who)) ? "deleted" : "none" };
    });

  /** Legacy: accounts created with a password before Apple/Google/email-code sign-in. No new password accounts. */
  app.post("/auth/login", { config: { rateLimit: authLimit() }, schema: body(["email", "password"], { email: { type: "string", maxLength: 254 }, password: { type: "string", maxLength: 200 }, device }) },
    async (req: FastifyRequest<{ Body: { email: string; password: string; device?: DeviceInfo } }>, reply: FastifyReply) => {
      await emailLimited(req, reply);
      const { rows } = await pool.query(`select ${USER_COLS}, u.pass_hash from users u where u.email = $1`, [req.body.email.trim().toLowerCase()]);
      if (!rows[0] || !verifyPassword(req.body.password, rows[0].pass_hash)) throw new AuthError(401, "Wrong email or password");
      const { pass_hash: _, ...user } = rows[0];
      if (await isBanned(user.id)) throw bannedError();
      return signedIn(await createSession(user.id, req.body.device), user as User);
    });

  app.post("/auth/refresh", { config: { rateLimit: { max: 60, timeWindow: "1 minute" } }, schema: body(["refreshToken"], { refreshToken: { type: "string", maxLength: 200 } }) },
    async (req: FastifyRequest<{ Body: { refreshToken: string } }>) => {
      const t = await refreshSession(req.body.refreshToken);
      if (!t) throw new AuthError(401, "Signed out. Sign in again.");
      return { ...t, token: t.accessToken };
    });

  app.post("/auth/logout", async (req) => {
    const s = await need(req);
    await pool.query("delete from sessions where id = $1", [s.sessionId]);
    return { ok: true };
  });

  // ---------- the account ----------

  // nameOverride: a moderator put a neutral name in place of the player's (names.ts); the apps say so and offer a new one.
  // own(): #188's nameNeedsChange (the stored name now fails the filter).
  app.get("/me", async (req) => { const { user } = await need(req); return { user: own(user), nameOverride: await overrideNote(user.id) }; });

  app.patch("/me", { schema: body([], { notify: { type: "boolean" }, shareAnalytics: { type: "boolean" }, pushTeamChat: { type: "boolean" }, pushGlobalChat: { type: "boolean" }, name: { type: "string", maxLength: 40 }, handle: { type: "string", maxLength: 20 }, avatar: { type: "string", maxLength: 20 } }) },
    async (req: FastifyRequest<{ Body: { notify?: boolean; shareAnalytics?: boolean; pushTeamChat?: boolean; pushGlobalChat?: boolean; name?: string; handle?: string; avatar?: string } }>) => {
      const { user } = await need(req);
      const b = req.body ?? {};
      let handle: string | null = null;
      if (b.handle !== undefined) {
        handle = normalizeHandle(b.handle);
        if (!handle) throw new AuthError(400, "A handle is 3 to 20 letters, numbers or underscores");
        allowedName(handle, "handle");
      }
      if (b.avatar !== undefined && !(AVATARS as readonly string[]).includes(b.avatar)) throw new AuthError(400, "Pick one of the avatars");
      if (b.name !== undefined && !b.name.trim()) throw new AuthError(400, "Enter a display name");
      if (b.name !== undefined) allowedName(b.name.trim(), "name");
      try {
        const { rows } = await pool.query(
          `update users u set notify = coalesce($2, notify), name = coalesce($3, name), handle = coalesce($4, handle), avatar = coalesce($5, avatar), share_analytics = coalesce($6, share_analytics),
                  push_team_chat = coalesce($7, push_team_chat), push_global_chat = coalesce($8, push_global_chat)
            where id = $1 returning ${USER_COLS}`,
          [user.id, b.notify ?? null, b.name?.trim() || null, handle, b.avatar ?? null, b.shareAnalytics ?? null, b.pushTeamChat ?? null, b.pushGlobalChat ?? null]);
        // A new name (and handle, as the override covers) lifts a moderator's override. allowedName() above already
        // refused one the filter catches, so a name that reaches here is clean.
        if ((b.name !== undefined || b.handle !== undefined) && (rows[0].shown_name || rows[0].shown_handle)) {
          const db = await pool.connect();
          let games: string[] | null = null;
          try { await db.query("begin"); games = await clearOnRename(db, user.id, user, rows[0]); await db.query("commit"); }
          catch (e) { await db.query("rollback"); throw e; } finally { db.release(); }
          if (games) {
            await tellEveryone("user", user.id, games);
            const { rows: [u] } = await pool.query(`select ${USER_COLS} from users u where u.id = $1`, [user.id]);
            return { user: own(u), nameOverride: null };
          }
        }
        return { user: own(rows[0]), nameOverride: await overrideNote(user.id) };
      } catch (e: any) { if (e.code === "23505") throw new AuthError(409, "That handle is taken"); throw e; }
    });

  app.get("/me/sessions", async (req) => {
    const s = await need(req);
    const { rows } = await pool.query("select id, platform, label, created_at, last_used_at from sessions where user_id = $1 order by last_used_at desc", [s.user.id]);
    return { sessions: rows.map((r) => ({ ...r, current: r.id === s.sessionId })) };
  });
  app.delete("/me/sessions/:id", async (req: FastifyRequest<{ Params: { id: string } }>) => {
    const s = await need(req);
    if (!/^[0-9a-f-]{36}$/.test(req.params.id)) throw new AuthError(404, "No such session");
    const { rowCount } = await pool.query("delete from sessions where id = $1 and user_id = $2", [req.params.id, s.user.id]);
    if (!rowCount) throw new AuthError(404, "No such session");
    return { ok: true };
  });

  /** Delete the account and everything tied to it. Games carry on: their seats pass to the CPU. */
  app.delete("/me", async (req) => {
    const { user } = await need(req);
    await revokeAppleTokens(user.id); // Sign in with Apple, when configured; never blocks the deletion
    await deleteAccount(user.id);
    return { ok: true };
  });

  // ---------- profile ----------

  app.get("/me/profile", async (req) => {
    const { user } = await need(req);
    const wars = await loadWars(user.id);
    return { wars, summary: summarize({ wars }) };
  });

  /** One-time upload of the record kept on a device before the player had an account. Repeats are ignored. */
  app.post("/me/profile/wars", { schema: body(["wars"], { wars: { type: "array", maxItems: 500, items: { type: "object" } } }) },
    async (req: FastifyRequest<{ Body: { wars: unknown[] } }>) => {
      const { user } = await need(req);
      let added = 0;
      for (const w of req.body.wars) {
        const war = cleanWar(w);
        if (!war) continue;
        added += (await insertWar(pool, user.id, war, "device")) ? 1 : 0;
      }
      return { added };
    });
}

// ---------- profile storage ----------

function cleanWar(w: any): FinishedWar | null {
  if (!w || typeof w !== "object") return null;
  const power = String(w.power) as PowerId;
  if (!POWERS.includes(power) || !["win", "loss", "draw"].includes(w.result)) return null;
  const at = new Date(w.finishedAt);
  if (isNaN(at.getTime()) || !w.id) return null;
  return { id: String(w.id).slice(0, 80), finishedAt: at.toISOString(), power, team: RULES.factions[power].team as Team, result: w.result,
    rounds: Math.max(0, Math.min(999, Number(w.rounds) || 0)), winner: String(w.winner ?? "draw").slice(0, 20), reason: String(w.reason ?? "").slice(0, 300) };
}
async function insertWar(db: pg.Pool | pg.PoolClient, userId: string, w: FinishedWar, source: "device" | "online") {
  const { rowCount } = await db.query(
    `insert into profile_wars (user_id, war_id, finished_at, power, team, result, rounds, winner, reason, source)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) on conflict do nothing`,
    [userId, w.id, w.finishedAt, w.power, w.team, w.result, w.rounds, w.winner, w.reason, source]);
  return !!rowCount;
}
async function loadWars(userId: string): Promise<FinishedWar[]> {
  const { rows } = await pool.query("select * from profile_wars where user_id = $1 order by finished_at desc", [userId]);
  return rows.map((r) => ({ id: r.war_id, finishedAt: r.finished_at.toISOString(), power: r.power, team: r.team, result: r.result, rounds: r.rounds, winner: r.winner, reason: r.reason }));
}

/** When an online game ends, add it to each human player's profile (as the power they would view it as). */
export async function recordOnlineWar(db: pg.PoolClient, gameId: string, state: GameState, seats: { power: PowerId; kind: string; user_id: string | null }[]) {
  const byUser = new Map<string, PowerId[]>();
  for (const s of seats) if (s.kind === "human" && s.user_id) byUser.set(s.user_id, [...(byUser.get(s.user_id) ?? []), s.power]);
  const at = new Date().toISOString();
  for (const [userId, powers] of byUser) {
    const viewer = pickViewer(powers);
    if (viewer) await insertWar(db, userId, makeFinishedWar(state, viewer, `online:${gameId}`, at), "online");
  }
}

// ---------- deletion ----------

/**
 * The player stops playing everywhere (account deletion, a ban): lobbies they host are cancelled, their other lobby
 * seats open, the CPU takes their powers in running games (their turn passes at the next timer tick) and another
 * human becomes host. Finished games are untouched. Caller holds a transaction.
 */
export async function handOverSeats(db: pg.PoolClient, userId: string) {
  await db.query("delete from games where host_id = $1 and status = 'lobby'", [userId]);
  await db.query("update seats s set kind = 'open', user_id = null from games g where g.id = s.game_id and g.status = 'lobby' and s.user_id = $1", [userId]);
  await db.query(
    `update games g set turn_deadline = now() where g.status = 'active'
       and exists (select 1 from seats s where s.game_id = g.id and s.user_id = $1 and s.power = g.state->>'active')`, [userId]);
  await db.query("update seats s set kind = 'bot', user_id = null from games g where g.id = s.game_id and g.status = 'active' and s.user_id = $1", [userId]);
  await db.query(
    `update games g set host_id = (select s.user_id from seats s where s.game_id = g.id and s.user_id is not null and s.user_id <> $1 limit 1)
      where host_id = $1 and g.status <> 'finished'`, [userId]);
}

/** Returns false if there was no such account. */
export async function deleteAccount(userId: string): Promise<boolean> {
  const db = await pool.connect();
  try {
    await db.query("begin");
    const { rows: [u] } = await db.query("select email from users where id = $1 for update", [userId]);
    if (!u) { await db.query("rollback"); return false; }
    await handOverSeats(db, userId);
    // Finished games keep the result but lose the link to the person.
    await db.query("update seats set user_id = null where user_id = $1", [userId]);
    // Another human in the game becomes host; otherwise no host.
    await db.query(
      `update games g set host_id = (select s.user_id from seats s where s.game_id = g.id and s.user_id is not null limit 1) where host_id = $1`, [userId]);
    await db.query("update game_events set user_id = null where user_id = $1", [userId]);
    await queueAppleRevocations(db, userId); // anything revokeAppleTokens could not revoke, for the timer to retry
    // A ban outlives the account (its identities are only hashes), but loses the handle and the note; user_id goes with the row.
    // B3: only category, dates and hashes stay. "reason" is the pre-B3 free text (migration 10 keeps the column).
    await db.query("update bans set handle = null, note = null, reason = null where user_id = $1", [userId]);
    if (u.email) {
      await db.query("delete from outbox where to_email = $1", [u.email]);
      await db.query("delete from email_codes where email = $1", [u.email]);
    }
    await db.query("delete from users where id = $1", [userId]); // identities, sessions, profile_wars cascade
    await db.query("commit");
    return true;
  } catch (e) { await db.query("rollback"); throw e; } finally { db.release(); }
}
