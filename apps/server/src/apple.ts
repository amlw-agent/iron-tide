// Sign in with Apple token revocation. Apple expects an app to revoke a person's Sign in with Apple tokens when they
// delete their account. Revoking needs a refresh token, which the server only gets by exchanging the one-time
// authorization code the app sends at sign-in. Both calls are signed with a client secret: an ES256 JWT made with a
// Sign in with Apple key (not the APNs key).
//
// Off, and every function a no-op, unless APPLE_SIGNIN_KEY_ID, APPLE_SIGNIN_KEY (the .p8 text) and APPLE_TEAM_ID (or
// APNS_TEAM_ID) are set. Refresh tokens are stored encrypted (AES-256-GCM, the key derived from APPLE_SIGNIN_KEY) and
// are never returned by an API or written to a log. Revocation failure never blocks deleting an account: what is still
// owed goes into apple_revocations (no link to the person) and the timer retries it.
//
// Rotating the key: tokens are tagged with the key id they were encrypted under. Set APPLE_SIGNIN_KEY_ID_PREVIOUS and
// APPLE_SIGNIN_KEY_PREVIOUS to the old pair and they still decrypt (the old key is only used to decrypt; every Apple
// call is signed with the current key). A token is re-encrypted under the current key whenever its owner signs in again.
import crypto from "node:crypto";
import { importPKCS8, SignJWT } from "jose";
import type pg from "pg";
import { pool } from "./db";
import { backoffMin, safeError } from "./background";

const APPLE = "https://appleid.apple.com";
export const REVOKE_MAX_ATTEMPTS = 8;

export interface AppleConfig { keyId: string; key: string; teamId: string; previous: { keyId: string; key: string } | null }
const pem = (v: string) => v.replace(/\\n/g, "\n");
export function appleSigninConfig(): AppleConfig | null {
  const keyId = process.env.APPLE_SIGNIN_KEY_ID, key = process.env.APPLE_SIGNIN_KEY, teamId = process.env.APPLE_TEAM_ID ?? process.env.APNS_TEAM_ID;
  const prevId = process.env.APPLE_SIGNIN_KEY_ID_PREVIOUS, prevKey = process.env.APPLE_SIGNIN_KEY_PREVIOUS;
  return keyId && key && teamId
    ? { keyId, key: pem(key), teamId, previous: prevId && prevKey && prevId !== keyId ? { keyId: prevId, key: pem(prevKey) } : null }
    : null;
}

/** Test hook: replaces the network call to Apple. */
export let appleFetch: (url: string, init: { method: "POST"; headers: Record<string, string>; body: string }) => Promise<{ status: number; json(): Promise<any> }> =
  (url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(10_000) });
export function setAppleFetch(fn: typeof appleFetch | null) {
  appleFetch = fn ?? ((url, init) => fetch(url, { ...init, signal: AbortSignal.timeout(10_000) }));
}

/** The client secret for one audience: valid 5 minutes, made fresh for each call (they are rare). */
async function clientSecret(cfg: AppleConfig, clientId: string): Promise<string> {
  const key = await importPKCS8(cfg.key, "ES256");
  return new SignJWT({}).setProtectedHeader({ alg: "ES256", kid: cfg.keyId }).setIssuer(cfg.teamId).setSubject(clientId)
    .setAudience(APPLE).setIssuedAt().setExpirationTime("5m").sign(key);
}

// ---------- encryption at rest ----------

const aesKey = (keyText: string, keyId: string) =>
  Buffer.from(crypto.hkdfSync("sha256", keyText, "iron-tide/apple-token", keyId, 32));
export function sealToken(cfg: AppleConfig, token: string): string {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv("aes-256-gcm", aesKey(cfg.key, cfg.keyId), iv);
  const ct = Buffer.concat([c.update(token, "utf8"), c.final()]);
  return ["v1", iv.toString("base64url"), c.getAuthTag().toString("base64url"), ct.toString("base64url")].join(".");
}
export function openToken(cfg: AppleConfig, keyId: string, sealed: string): string | null {
  const [v, iv, tag, ct] = sealed.split(".");
  // The current key, or the previous one during a rotation. Anything else was encrypted under a key that is gone.
  const keyText = keyId === cfg.keyId ? cfg.key : keyId === cfg.previous?.keyId ? cfg.previous.key : null;
  if (v !== "v1" || !iv || !tag || !ct || !keyText) return null;
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", aesKey(keyText, keyId), Buffer.from(iv, "base64url"));
    d.setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([d.update(Buffer.from(ct, "base64url")), d.final()]).toString("utf8");
  } catch { return null; }
}

const form = (o: Record<string, string>) => new URLSearchParams(o).toString();
const FORM = { "content-type": "application/x-www-form-urlencoded" };
/** Apple's error code ("invalid_grant") when it is a plain word; never the rest of the body. */
async function appleError(res: { status: number; json(): Promise<any> }) {
  const e = await res.json().then((b) => b?.error, () => null);
  return `provider status ${res.status}${typeof e === "string" && /^[a-z_]{1,40}$/.test(e) ? ` ${e}` : ""}`;
}

// ---------- sign-in: exchange the code, keep the refresh token ----------

/**
 * Exchange a sign-in's authorization code for a refresh token and keep it (encrypted) for revocation later. `clientId`
 * is the audience of the identity token. Does nothing without the configuration. Never throws.
 */
export async function storeAppleToken(userId: string, clientId: string | undefined, code: string | undefined, redirectUri?: string): Promise<boolean> {
  const cfg = appleSigninConfig();
  if (!cfg || !clientId || !code) return false;
  try {
    const body: Record<string, string> = { client_id: clientId, client_secret: await clientSecret(cfg, clientId), code, grant_type: "authorization_code" };
    if (redirectUri && /^https:\/\/[^\s]+$/.test(redirectUri)) body.redirect_uri = redirectUri; // Apple checks it against the Services ID's list
    const res = await appleFetch(`${APPLE}/auth/token`, { method: "POST", headers: FORM, body: form(body) });
    if (res.status !== 200) { console.error(`apple: sign-in code exchange failed (${await appleError(res)})`); return false; }
    const refresh = (await res.json())?.refresh_token;
    if (typeof refresh !== "string" || !refresh) { console.error("apple: sign-in code exchange returned no refresh token"); return false; }
    await pool.query(
      `insert into apple_tokens (user_id, client_id, token_enc, key_id) values ($1,$2,$3,$4)
       on conflict (user_id, client_id) do update set token_enc = excluded.token_enc, key_id = excluded.key_id, created_at = now()`,
      [userId, clientId, sealToken(cfg, refresh), cfg.keyId]);
    return true;
  } catch (e) { console.error(`apple: sign-in code exchange failed (${safeError(e)})`); return false; }
}

// ---------- account deletion: revoke ----------

async function revokeOne(cfg: AppleConfig, clientId: string, keyId: string, sealed: string): Promise<"ok" | "unreadable" | string> {
  const token = openToken(cfg, keyId, sealed);
  if (!token) return "unreadable";
  try {
    const res = await appleFetch(`${APPLE}/auth/revoke`, { method: "POST", headers: FORM,
      body: form({ client_id: clientId, client_secret: await clientSecret(cfg, clientId), token, token_type_hint: "refresh_token" }) });
    return res.status === 200 ? "ok" : await appleError(res);
  } catch (e) { return safeError(e); }
}

/**
 * Before an account is deleted: revoke its Apple tokens. Each one revoked is removed; the rest stay for deleteAccount
 * to move into the retry queue. Never throws, so deletion always goes ahead.
 */
export async function revokeAppleTokens(userId: string): Promise<number> {
  const cfg = appleSigninConfig();
  if (!cfg) return 0;
  let n = 0;
  try {
    const { rows } = await pool.query("select client_id, token_enc, key_id from apple_tokens where user_id = $1", [userId]);
    for (const r of rows) {
      const out = await revokeOne(cfg, r.client_id, r.key_id, r.token_enc);
      if (out === "ok" || out === "unreadable") {
        if (out === "unreadable") console.error("apple: a stored token could not be decrypted (encrypted under a Sign in with Apple key that is no longer set as APPLE_SIGNIN_KEY or APPLE_SIGNIN_KEY_PREVIOUS); dropped without revoking");
        await pool.query("delete from apple_tokens where user_id = $1 and client_id = $2", [userId, r.client_id]);
        if (out === "ok") n++;
      } else console.error(`apple: token revocation failed at account deletion (${out}); queued for retry`);
    }
  } catch (e) { console.error(`apple: token revocation failed at account deletion (${safeError(e)})`); }
  return n;
}

/** Inside deleteAccount's transaction: whatever is still stored for the person moves to the retry queue, unlinked. */
export async function queueAppleRevocations(db: pg.PoolClient, userId: string) {
  await db.query(
    `insert into apple_revocations (client_id, token_enc, key_id, attempts, next_at)
     select client_id, token_enc, key_id, 1, now() + interval '1 minute' from apple_tokens where user_id = $1`, [userId]);
}

/** Timer job: retry revocations still owed, with backoff. After the cap the token is deleted and the failure logged. */
export async function retryAppleRevocations(): Promise<number> {
  const cfg = appleSigninConfig();
  if (!cfg) return 0;
  const { rows } = await pool.query("select * from apple_revocations where next_at <= now() order by id limit 20");
  for (const r of rows) {
    const out = await revokeOne(cfg, r.client_id, r.key_id, r.token_enc);
    const attempts = r.attempts + 1;
    if (out === "ok") await pool.query("delete from apple_revocations where id = $1", [r.id]);
    else if (out === "unreadable" || attempts >= REVOKE_MAX_ATTEMPTS) {
      await pool.query("delete from apple_revocations where id = $1", [r.id]);
      console.error(`apple: gave up revoking a deleted account's Sign in with Apple token after ${attempts} attempts (${out})`);
    } else {
      await pool.query("update apple_revocations set attempts = $2, next_at = now() + make_interval(mins => $3), last_error = $4 where id = $1",
        [r.id, attempts, backoffMin(attempts), out]);
    }
  }
  return rows.length;
}
