import crypto from "node:crypto";
import type { FastifyRequest } from "fastify";
import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from "jose";
import type pg from "pg";
import { filterName } from "@game/engine";
import { pool } from "./db";
import { startingName } from "./names";

export interface User {
  id: string; email: string | null; name: string; handle: string; avatar: string; notify: boolean; share_analytics: boolean; push_team_chat: boolean; push_global_chat: boolean;
  /** A moderator's neutral name and handle in force (name-overrides.ts), or null. Others see these; name and handle stay the player's own. */
  shown_name?: string | null; shown_handle?: string | null;
}
export const USER_COLS = "u.id, u.email, u.name, u.handle, u.avatar, u.notify, u.share_analytics, u.push_team_chat, u.push_global_chat, u.shown_name, u.shown_handle";

/** `extra` goes into the error response next to `error` (e.g. `suspended: true`, so the apps can offer deletion). */
export class AuthError extends Error { constructor(public status: number, m: string, public extra?: Record<string, unknown>) { super(m); } }

// ---------- bans (set by an operator: see moderation.ts) ----------

/** SQL: true while ban `b` is in force. */
export const BAN_ACTIVE = "b.lifted_at is null and (b.expires_at is null or b.expires_at > now())";
export const BANNED_MESSAGE = "This account has been suspended for breaking the Iron Tide community rules. To ask about it or have the account deleted, email support@irontide1942.com.";
export const bannedError = () => new AuthError(403, BANNED_MESSAGE, { suspended: true });
/** True if the account has a ban in force. */
export async function isBanned(userId: string, db: pg.Pool | pg.PoolClient = pool): Promise<boolean> {
  const { rowCount } = await db.query(`select 1 from bans b where b.user_id = $1 and ${BAN_ACTIVE}`, [userId]);
  return !!rowCount;
}
/**
 * How a banned identity is kept: sha256 of "iron-tide-ban:<provider>:<subject>" (email subjects lowercased), so a ban
 * can match a sign-in without the table holding readable subjects or addresses. Unkeyed on purpose (no secret to
 * manage), so someone with database access could test whether a *known* address is banned; Apple and Google subjects
 * are opaque random ids and can't be guessed.
 */
export const banHash = (provider: string, subject: string) =>
  sha256(`iron-tide-ban:${provider}:${provider === "email" ? subject.toLowerCase() : subject}`);

/** True if a ban in force blocks this sign-in identity, or its verified email address. */
async function identityBanned(db: pg.PoolClient, id: VerifiedIdentity, email: string | null): Promise<boolean> {
  const { rowCount } = await db.query(
    `select 1 from ban_identities i join bans b on b.id = i.ban_id
      where ${BAN_ACTIVE} and ((i.provider = $1 and i.subject_hash = $2) or (i.provider = 'email' and i.subject_hash = $3))`,
    [id.provider, banHash(id.provider, id.subject), email && id.emailVerified ? banHash("email", email) : null]);
  return !!rowCount;
}

// ---------- passwords (legacy: accounts made before Apple/Google/email-code sign-in) ----------

export function verifyPassword(pw: string, stored: string | null): boolean {
  const [salt, h] = (stored ?? "").split(":");
  if (!salt || !h) return false;
  const a = Buffer.from(crypto.scryptSync(pw, salt, 64).toString("hex"));
  const b = Buffer.from(h);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
export function hashPassword(pw: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  return `${salt}:${crypto.scryptSync(pw, salt, 64).toString("hex")}`;
}

// ---------- sessions ----------

const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");
const randomToken = () => crypto.randomBytes(32).toString("base64url");
export const ACCESS_TTL_S = 60 * 60;            // 1 hour
export const REFRESH_TTL_S = 60 * 24 * 3600;    // 60 days, renewed on every refresh

export interface Tokens { accessToken: string; refreshToken: string; expiresIn: number; sessionId: string }
export interface DeviceInfo { platform?: string; label?: string }
const cleanDevice = (d?: DeviceInfo) => ({
  platform: ["ios", "web", "android"].includes(String(d?.platform)) ? String(d!.platform) : null,
  label: d?.label ? String(d.label).slice(0, 60) : null,
});

/** Start a session for a device. Only hashes of the tokens are stored. */
export async function createSession(userId: string, device?: DeviceInfo, db: pg.Pool | pg.PoolClient = pool): Promise<Tokens> {
  const accessToken = randomToken(), refreshToken = randomToken();
  const d = cleanDevice(device);
  const { rows } = await db.query(
    `insert into sessions (access_hash, refresh_hash, user_id, access_expires_at, refresh_expires_at, platform, label)
     values ($1, $2, $3, now() + make_interval(secs => $4), now() + make_interval(secs => $5), $6, $7) returning id`,
    [sha256(accessToken), sha256(refreshToken), userId, ACCESS_TTL_S, REFRESH_TTL_S, d.platform, d.label]);
  return { accessToken, refreshToken, expiresIn: ACCESS_TTL_S, sessionId: rows[0].id };
}

/** Swap a refresh token for a new pair. The old refresh token stops working. */
export async function refreshSession(refreshToken: string): Promise<Tokens | null> {
  const accessToken = randomToken(), next = randomToken();
  const { rows } = await pool.query(
    `update sessions set access_hash = $2, refresh_hash = $3, access_expires_at = now() + make_interval(secs => $4),
            refresh_expires_at = now() + make_interval(secs => $5), last_used_at = now()
      where refresh_hash = $1 and refresh_expires_at > now()
        and not exists (select 1 from bans b where b.user_id = sessions.user_id and ${BAN_ACTIVE}) returning id`,
    [sha256(refreshToken), sha256(accessToken), sha256(next), ACCESS_TTL_S, REFRESH_TTL_S]);
  return rows[0] ? { accessToken, refreshToken: next, expiresIn: ACCESS_TTL_S, sessionId: rows[0].id } : null;
}

const bearer = (req: FastifyRequest) => { const h = req.headers.authorization; return h?.startsWith("Bearer ") ? h.slice(7) : null; };

export async function sessionFromRequest(req: FastifyRequest): Promise<{ user: User; sessionId: string } | null> {
  const token = bearer(req);
  return token ? sessionFromToken(token) : null;
}
export async function sessionFromToken(token: string): Promise<{ user: User; sessionId: string } | null> {
  const { rows } = await pool.query(
    `update sessions s set last_used_at = now() from users u
      where s.access_hash = $1 and s.access_expires_at > now() and u.id = s.user_id
        and not exists (select 1 from bans b where b.user_id = u.id and ${BAN_ACTIVE})
      returning s.id as session_id, ${USER_COLS}`, [sha256(token)]);
  if (!rows[0]) return null;
  const { session_id, ...user } = rows[0];
  return { user: user as User, sessionId: session_id };
}
export async function userFromRequest(req: FastifyRequest): Promise<User | null> {
  return (await sessionFromRequest(req))?.user ?? null;
}

// ---------- handles ----------

export const HANDLE_RE = /^[a-z0-9_]{3,20}$/;
export function normalizeHandle(h: string): string | null {
  const x = h.trim().toLowerCase();
  return HANDLE_RE.test(x) ? x : null;
}
/** A free handle based on a name, e.g. "Ann Smith" -> "annsmith_4821". Never one the name filter rejects. */
async function freeHandle(db: pg.PoolClient, name: string): Promise<string> {
  const squeezed = (name.toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 14) || "player").padEnd(3, "0");
  // Words run together can spell something the separate words didn't ("Tusk Ankle"), so the base is checked again.
  const base = filterName(squeezed).clean ? squeezed : "player";
  for (let i = 0; i < 20; i++) {
    const h = `${base}_${crypto.randomInt(1000, 10000)}`;
    if (!filterName(h).clean) continue;
    const { rowCount } = await db.query("select 1 from users where handle = $1", [h]);
    if (!rowCount) return h;
  }
  return `player_${crypto.randomBytes(5).toString("hex")}`;
}

// ---------- identities: find or create the account behind a verified sign-in ----------

export interface VerifiedIdentity {
  provider: "apple" | "google" | "email"; subject: string; email: string | null; emailVerified: boolean; name?: string | null;
  /** The token's audience (Apple: the bundle id for iOS sign-ins, the Services ID for web ones). */
  audience?: string;
  /** When the ID token expires (Apple and Google). */
  expiresAt?: Date;
}

/**
 * The account for this identity. A new identity whose verified email matches an existing account is linked to it,
 * so signing in with Apple, Google or an emailed code reaches the same account. A banned identity, a banned verified
 * address or a banned account is refused (403) before anything is created or linked.
 */
export async function accountFor(id: VerifiedIdentity): Promise<{ user: User; created: boolean }> {
  const db = await pool.connect();
  try {
    await db.query("begin");
    const email = id.email?.toLowerCase() ?? null;
    if (await identityBanned(db, id, email)) throw bannedError();
    let userId: string | null = (await db.query("select user_id from identities where provider=$1 and subject=$2", [id.provider, id.subject])).rows[0]?.user_id ?? null;
    let created = false;
    if (!userId && email && id.emailVerified) {
      userId = (await db.query("select id from users where email = $1", [email])).rows[0]?.id ?? null;
    }
    if (userId && await isBanned(userId, db)) throw bannedError();
    if (!userId) {
      // Apple's or Google's name, else the email's local part; a neutral "Player 1234" if the name filter rejects it.
      const name = startingName((id.name?.trim() || email?.split("@")[0] || "Player").slice(0, 40));
      const { rows } = await db.query("insert into users (email, name, handle) values ($1, $2, $3) returning id",
        [email && id.emailVerified ? email : null, name, await freeHandle(db, name)]);
      userId = rows[0].id as string;
      created = true;
    } else if (email && id.emailVerified) {
      // Give an account without an email the verified one (if no other account has it).
      await db.query("update users set email = $2 where id = $1 and email is null and not exists (select 1 from users where email = $2)", [userId, email]);
    }
    await db.query(
      `insert into identities (provider, subject, user_id, email) values ($1,$2,$3,$4)
       on conflict (provider, subject) do update set email = coalesce(excluded.email, identities.email)`,
      [id.provider, id.subject, userId, email]);
    const { rows } = await db.query(`select ${USER_COLS} from users u where u.id = $1`, [userId]);
    await db.query("commit");
    return { user: rows[0] as User, created };
  } catch (e) { await db.query("rollback"); throw e; } finally { db.release(); }
}

// ---------- Apple and Google ID tokens ----------

const list = (v?: string) => (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);
export const providerConfig = () => ({
  // Apple: the iOS bundle id (native sign-in) and the Services ID (web sign-in) are both valid audiences.
  appleAudiences: [...list(process.env.APPLE_BUNDLE_ID ?? "com.johntyler.irontide"), ...list(process.env.APPLE_SERVICE_ID)],
  appleServiceId: process.env.APPLE_SERVICE_ID ?? null,
  googleAudiences: [...list(process.env.GOOGLE_WEB_CLIENT_ID), ...list(process.env.GOOGLE_IOS_CLIENT_ID), ...list(process.env.GOOGLE_ANDROID_CLIENT_ID)],
  googleWebClientId: process.env.GOOGLE_WEB_CLIENT_ID ?? null,
});

const keySets: Record<"apple" | "google", JWTVerifyGetKey | null> = { apple: null, google: null };
const JWKS_URL = { apple: "https://appleid.apple.com/auth/keys", google: "https://www.googleapis.com/oauth2/v3/certs" };
const ISSUERS = { apple: ["https://appleid.apple.com"], google: ["https://accounts.google.com", "accounts.google.com"] };
/** Tests swap in a local key set. */
export function setKeySet(p: "apple" | "google", k: JWTVerifyGetKey | null) { keySets[p] = k; }
const keySet = (p: "apple" | "google") => (keySets[p] ??= createRemoteJWKSet(new URL(JWKS_URL[p])));

/**
 * Verify an Apple or Google ID token (signature, issuer, audience, expiry). `nonce`, when the client sent one,
 * must match the token's nonce claim (Apple signs sha256(nonce); Google signs the nonce as given).
 */
export async function verifyIdToken(p: "apple" | "google", token: string, nonce?: string): Promise<VerifiedIdentity> {
  const cfg = providerConfig();
  const audience = p === "apple" ? cfg.appleAudiences : cfg.googleAudiences;
  if (!audience.length) throw new AuthError(503, `${p === "apple" ? "Apple" : "Google"} sign-in isn't set up yet`);
  let payload;
  try { ({ payload } = await jwtVerify(token, keySet(p), { issuer: ISSUERS[p], audience, algorithms: ["RS256"] })); }
  catch { throw new AuthError(401, "That sign-in didn't verify. Try again."); }
  if (nonce !== undefined) {
    const want = p === "apple" ? sha256(nonce) : nonce;
    if (payload.nonce !== want) throw new AuthError(401, "That sign-in didn't verify. Try again.");
  }
  if (!payload.sub) throw new AuthError(401, "That sign-in didn't verify. Try again.");
  const verified = payload.email_verified === true || payload.email_verified === "true";
  return { provider: p, subject: String(payload.sub), email: typeof payload.email === "string" ? payload.email : null, emailVerified: verified,
    name: typeof payload.name === "string" ? payload.name : null, audience: Array.isArray(payload.aud) ? payload.aud[0] : payload.aud,
    expiresAt: payload.exp ? new Date(payload.exp * 1000) : undefined };
}

/**
 * Use an ID token once: true the first time, false if it was already used (a replay). Only sha256 of the token is kept,
 * until the token expires; expired entries are cleared on the way.
 */
export async function claimIdToken(token: string, expiresAt: Date | undefined): Promise<boolean> {
  await pool.query("delete from used_id_tokens where expires_at < now()");
  const { rowCount } = await pool.query("insert into used_id_tokens (token_hash, expires_at) values ($1, $2) on conflict do nothing",
    [sha256(token), expiresAt ?? new Date(Date.now() + 3600_000)]);
  return !!rowCount;
}

// ---------- emailed sign-in codes ----------

export const CODE_TTL_MIN = 10;
export const CODE_MAX_ATTEMPTS = 5;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Make a 6-digit code for an address (replacing any earlier one). Returns the code for the caller to email. */
export async function issueEmailCode(email: string): Promise<string> {
  const code = String(crypto.randomInt(0, 1_000_000)).padStart(6, "0");
  await pool.query(
    `insert into email_codes (email, code_hash, expires_at) values ($1, $2, now() + make_interval(mins => $3))
     on conflict (email) do update set code_hash = excluded.code_hash, expires_at = excluded.expires_at, attempts = 0, created_at = now()`,
    [email, sha256(`${email}:${code}`), CODE_TTL_MIN]);
  return code;
}

/** True once for the right code within its lifetime; wrong guesses count toward the attempt limit. */
export async function consumeEmailCode(email: string, code: string): Promise<boolean> {
  const db = await pool.connect();
  try {
    await db.query("begin");
    const { rows } = await db.query("select * from email_codes where email = $1 for update", [email]);
    const row = rows[0];
    if (!row || row.expires_at < new Date() || row.attempts >= CODE_MAX_ATTEMPTS) { await db.query("commit"); return false; }
    const a = Buffer.from(row.code_hash), b = Buffer.from(sha256(`${email}:${code.trim()}`));
    if (a.length === b.length && crypto.timingSafeEqual(a, b)) {
      await db.query("delete from email_codes where email = $1", [email]);
      await db.query("commit");
      return true;
    }
    await db.query("update email_codes set attempts = attempts + 1 where email = $1", [email]);
    await db.query("commit");
    return false;
  } catch (e) { await db.query("rollback"); throw e; } finally { db.release(); }
}
