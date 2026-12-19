// Push notifications to iOS (Apple APNs HTTP/2) and Android (Firebase Cloud Messaging HTTP v1).
// APNs is active when APNS_KEY_ID, APNS_TEAM_ID and APNS_KEY are set; FCM is active when
// FCM_SERVICE_ACCOUNT_JSON (or FCM_PROJECT_ID + FCM_CLIENT_EMAIL + FCM_PRIVATE_KEY) is set.
// Turn, invite, friend and end-of-war pushes carry nothing private. Chat pushes carry the sender's
// power and masked message text only to players who may read that channel and turned alerts on.
import http2 from "node:http2";
import { importPKCS8, SignJWT } from "jose";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { pool } from "./db";
import { AuthError, sessionFromRequest } from "./auth";

const BUNDLE = () => process.env.APPLE_BUNDLE_ID ?? "com.johntyler.irontide";
export const apnsEnabled = () => !!(process.env.APNS_KEY_ID && process.env.APNS_TEAM_ID && process.env.APNS_KEY);

interface FcmCreds { projectId: string; clientEmail: string; privateKey: string }
let warnedBadFcmJson = false;
function fcmCreds(): FcmCreds | null {
  const raw = process.env.FCM_SERVICE_ACCOUNT_JSON;
  if (raw) {
    try {
      const p = JSON.parse(raw);
      if (p.project_id && p.client_email && p.private_key) {
        return { projectId: String(p.project_id), clientEmail: String(p.client_email), privateKey: String(p.private_key) };
      }
      if (!warnedBadFcmJson) { warnedBadFcmJson = true; console.warn("FCM_SERVICE_ACCOUNT_JSON is missing required fields"); }
    } catch {
      if (!warnedBadFcmJson) { warnedBadFcmJson = true; console.warn("FCM_SERVICE_ACCOUNT_JSON is not valid JSON"); }
    }
  }
  const projectId = process.env.FCM_PROJECT_ID, clientEmail = process.env.FCM_CLIENT_EMAIL, privateKey = process.env.FCM_PRIVATE_KEY;
  return projectId && clientEmail && privateKey ? { projectId, clientEmail, privateKey } : null;
}
export const fcmEnabled = () => !!fcmCreds();
export const pushEnabled = () => apnsEnabled() || fcmEnabled();

// ---------- Apple APNs (HTTP/2) ----------

let apnsJwt: { token: string; at: number } | null = null;
async function apnsBearer(): Promise<string> {
  // Apple wants a fresh token at most once every 20 minutes and accepts one up to an hour old.
  if (apnsJwt && Date.now() - apnsJwt.at < 40 * 60_000) return apnsJwt.token;
  const key = await importPKCS8(process.env.APNS_KEY!.replace(/\\n/g, "\n"), "ES256");
  const token = await new SignJWT({}).setProtectedHeader({ alg: "ES256", kid: process.env.APNS_KEY_ID! }).setIssuer(process.env.APNS_TEAM_ID!).setIssuedAt().sign(key);
  apnsJwt = { token, at: Date.now() };
  return token;
}

const hosts = { production: "https://api.push.apple.com", sandbox: "https://api.sandbox.push.apple.com" } as const;
const sessions = new Map<string, http2.ClientHttp2Session>();
function client(env: keyof typeof hosts) {
  let c = sessions.get(env);
  if (!c || c.closed || c.destroyed) {
    c = http2.connect(hosts[env]);
    c.on("error", () => sessions.delete(env));
    c.on("close", () => sessions.delete(env));
    c.unref();
    sessions.set(env, c);
  }
  return c;
}

/** Test hook: replaces the APNs network send. */
export let sendOne = async (env: keyof typeof hosts, token: string, payload: object): Promise<number> => {
  const auth = await apnsBearer();
  return new Promise((resolve) => {
    const req = client(env).request({
      ":method": "POST", ":path": `/3/device/${token}`, authorization: `bearer ${auth}`,
      "apns-topic": BUNDLE(), "apns-push-type": "alert", "apns-priority": "10", "content-type": "application/json",
    });
    req.setTimeout(10_000, () => { req.close(); resolve(0); });
    req.on("response", (h) => { resolve(Number(h[":status"]) || 0); });
    req.on("error", () => resolve(0));
    req.end(JSON.stringify(payload));
  });
};
export function setPushSender(fn: typeof sendOne) { sendOne = fn; }

// ---------- Google FCM HTTP v1 ----------

export interface FcmSendResult { status: number; errorCode?: string; invalidToken?: boolean }

let fcmTokenCache: { key: string; token: string; expiresAt: number } | null = null;
let fcmTokenInFlight: { key: string; promise: Promise<string> } | null = null;

async function fcmAccessToken(c: FcmCreds, forceRefresh = false): Promise<string> {
  const cacheKey = `${c.projectId}:${c.clientEmail}`;
  if (!forceRefresh && fcmTokenCache && fcmTokenCache.key === cacheKey && Date.now() < fcmTokenCache.expiresAt) {
    return fcmTokenCache.token;
  }
  if (!forceRefresh && fcmTokenInFlight && fcmTokenInFlight.key === cacheKey) {
    return fcmTokenInFlight.promise;
  }
  const promise = (async () => {
    const key = await importPKCS8(c.privateKey.replace(/\\n/g, "\n"), "RS256");
    const assertion = await new SignJWT({ scope: "https://www.googleapis.com/auth/firebase.messaging" })
      .setProtectedHeader({ alg: "RS256", typ: "JWT" })
      .setIssuer(c.clientEmail)
      .setSubject(c.clientEmail)
      .setAudience("https://oauth2.googleapis.com/token")
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(key);
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion }).toString(),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      await res.body?.cancel();
      throw new Error(`FCM OAuth token failed (${res.status})`);
    }
    const data = await res.json() as { access_token?: string; expires_in?: number };
    if (!data.access_token) throw new Error("FCM OAuth missing access_token");
    fcmTokenCache = { key: cacheKey, token: data.access_token, expiresAt: Date.now() + Math.max(60, (data.expires_in ?? 3600) - 300) * 1000 };
    return data.access_token;
  })();
  fcmTokenInFlight = { key: cacheKey, promise };
  try {
    return await promise;
  } finally {
    if (fcmTokenInFlight?.promise === promise) fcmTokenInFlight = null;
  }
}

function classifyFcmError(status: number, body: unknown): FcmSendResult {
  const err = (body as { error?: { message?: string; status?: string; details?: Array<{ "@type"?: string; errorCode?: string }> } } | null)?.error;
  const fcmDetail = err?.details?.find((d) => d["@type"]?.includes("FcmError"))?.errorCode;
  const errorCode = fcmDetail ?? err?.status;
  const msg = (err?.message ?? "").toLowerCase();
  // Only delete a device token when FCM specifically confirms the token itself is dead or mismatched —
  // never on a generic payload 400 or a misconfigured project 404.
  const invalidToken =
    errorCode === "UNREGISTERED" ||
    errorCode === "SENDER_ID_MISMATCH" ||
    (status === 400 && errorCode === "INVALID_ARGUMENT" && msg.includes("registration token"));
  return { status, errorCode, invalidToken };
}

/** Test hook: replaces the FCM HTTP v1 network send. */
export let sendOneFcm = async (payload: object): Promise<FcmSendResult> => {
  const c = fcmCreds();
  if (!c) return { status: 0 };
  const url = `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(c.projectId)}/messages:send`;
  const post = async (forceRefresh: boolean) => {
    const auth = await fcmAccessToken(c, forceRefresh);
    return fetch(url, {
      method: "POST",
      headers: { authorization: `Bearer ${auth}`, "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(10_000),
    });
  };
  let res = await post(false);
  if (res.status === 401) {
    await res.body?.cancel();
    fcmTokenCache = null;
    res = await post(true);
  }
  if (res.ok) {
    await res.body?.cancel();
    return { status: res.status };
  }
  const body = await res.json().catch(() => null);
  return classifyFcmError(res.status, body);
};
export function setFcmSender(fn: typeof sendOneFcm) { sendOneFcm = fn; }

// ---------- Dispatch ----------

export interface Push { title: string; body: string; game?: string; kind: "turn" | "invite" | "friends" | "finished" | "chat" | "games" }

const inFlight = new Set<Promise<unknown>>();
/** Sends without holding up the response (APNs/FCM can be slow). Failures are logged, never thrown. */
export function pushLater(work: Promise<unknown>) {
  const p: Promise<unknown> = work.catch((e) => console.error("push failed", e)).finally(() => inFlight.delete(p));
  inFlight.add(p);
}
/** Test hook: resolves once every push started with pushLater has finished. */
export async function pushesSettled() { while (inFlight.size) await Promise.all([...inFlight]); }

type Platform = "ios" | "android";
interface DeviceRow { token: string; env: string; platform: Platform }

async function pushIos(d: DeviceRow, p: Push) {
  if (!apnsEnabled()) return;
  const payload = { aps: { alert: { title: p.title, body: p.body }, sound: "default", "thread-id": p.game ?? p.kind }, kind: p.kind, ...(p.game ? { game: p.game } : {}) };
  const status = await sendOne(d.env === "sandbox" ? "sandbox" : "production", d.token, payload).catch(() => 0);
  if (status === 410 || status === 400) await pool.query("delete from devices where token = $1", [d.token]);
}

async function pushAndroid(d: DeviceRow, p: Push) {
  if (!fcmEnabled()) return;
  const channelId = p.kind === "chat" ? "irontide_chat" : "irontide_turns";
  const tag = p.game ? `${p.kind}:${p.game}` : p.kind;
  const payload = {
    message: {
      token: d.token,
      notification: { title: p.title, body: p.body },
      data: { kind: p.kind, title: p.title, body: p.body, ...(p.game ? { game: p.game } : {}) },
      android: {
        priority: p.kind === "chat" ? "NORMAL" : "HIGH",
        notification: { channel_id: channelId, tag },
      },
    },
  };
  const result = await sendOneFcm(payload).catch((e) => {
    console.error("FCM push error", e instanceof Error ? e.message : e);
    return { status: 0 } as FcmSendResult;
  });
  if (result.invalidToken) await pool.query("delete from devices where token = $1", [d.token]);
  else if (result.status >= 400) console.error(`FCM push rejected (${result.status}${result.errorCode ? ` ${result.errorCode}` : ""})`);
}

const PLATFORMS: Record<Platform, {
  tokenRe: RegExp;
  normalize: (token: string) => string;
  enabled: () => boolean;
  send: (d: DeviceRow, p: Push) => Promise<void>;
}> = {
  ios: { tokenRe: /^[0-9a-fA-F]{32,200}$/, normalize: (t) => t.toLowerCase(), enabled: apnsEnabled, send: pushIos },
  android: { tokenRe: /^[A-Za-z0-9:_-]{20,512}$/, normalize: (t) => t, enabled: fcmEnabled, send: pushAndroid },
};

/**
 * Sends to every device the player is signed in on: only devices whose own sign-in (session) can still be used, so a
 * device whose sign-in has expired gets nothing until the player signs in there again (which registers it afresh).
 * Signing out, a ban and account deletion remove the session, and its device goes with it (devices.session_id cascade).
 * An expired session's token is kept, not deleted (no retention change). A token Apple or Google says is dead is forgotten.
 */
export async function pushUser(userId: string, p: Push) {
  if (!pushEnabled()) return;
  const { rows } = await pool.query<DeviceRow>(
    `select d.token, d.env, d.platform from devices d join sessions s on s.id = d.session_id and s.user_id = d.user_id
      where d.user_id = $1 and s.refresh_expires_at > now()`, [userId]);
  await Promise.allSettled(rows.map((d) => PLATFORMS[d.platform]?.send(d, p)));
}

export function registerPushRoutes(app: FastifyInstance) {
  app.post("/me/devices", { schema: { body: { type: "object", required: ["token"], properties: {
    token: { type: "string", minLength: 20, maxLength: 512 }, env: { type: "string", enum: ["production", "sandbox"] }, platform: { type: "string", enum: ["ios", "android"] } } } } },
  async (req: FastifyRequest<{ Body: { token: string; env?: "production" | "sandbox"; platform?: Platform } }>) => {
    const s = await sessionFromRequest(req);
    if (!s) throw new AuthError(401, "Sign in first");
    const platform: Platform = req.body.platform ?? "ios";
    const spec = PLATFORMS[platform];
    if (!spec.tokenRe.test(req.body.token)) throw new AuthError(400, "Invalid device token");
    const token = spec.normalize(req.body.token);
    await pool.query(
      `insert into devices (token, user_id, session_id, env, platform) values ($1, $2, $3, $4, $5)
       on conflict (token) do update set user_id = excluded.user_id, session_id = excluded.session_id, env = excluded.env, platform = excluded.platform, last_seen = now()`,
      [token, s.user.id, s.sessionId, req.body.env ?? "production", platform]);
    return { ok: true, push: spec.enabled() };
  });
  // Forget a device. The token goes in the body, so it never appears in a URL (and FCM tokens pass the 100-character
  // limit on a path parameter); the path form is kept for iOS builds that already use it (the request log redacts it,
  // see logpath.ts). APNs tokens are stored lower-case, FCM tokens as sent.
  const forget = async (req: FastifyRequest, token: string) => {
    const s = await sessionFromRequest(req);
    if (!s) throw new AuthError(401, "Sign in first");
    await pool.query("delete from devices where (token = $1 or token = lower($1)) and user_id = $2", [token, s.user.id]);
    return { ok: true };
  };
  app.delete("/me/devices", { schema: { body: { type: "object", required: ["token"], properties: { token: { type: "string", minLength: 1, maxLength: 512 } } } } },
    async (req: FastifyRequest<{ Body: { token: string } }>) => forget(req, req.body.token));
  app.delete("/me/devices/:token", async (req: FastifyRequest<{ Params: { token: string } }>) => forget(req, req.params.token));
}
