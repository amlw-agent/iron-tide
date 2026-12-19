// Push notifications to the iOS app through Apple's APNs (token-based auth, HTTP/2). Off unless APNS_KEY_ID, APNS_TEAM_ID
// and APNS_KEY (the .p8 key's text) are set. Each push is a short title and one line. Turn, invite, friend and end-of-war
// pushes carry nothing private. Chat pushes carry the sender's power and the message text (after the engine's language
// filter), only to players who may read that channel and turned that channel's notifications on (see notifyChat in games.ts).
import http2 from "node:http2";
import { importPKCS8, SignJWT } from "jose";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { pool } from "./db";
import { AuthError, sessionFromRequest } from "./auth";

const BUNDLE = () => process.env.APPLE_BUNDLE_ID ?? "com.johntyler.irontide";
export const pushEnabled = () => !!(process.env.APNS_KEY_ID && process.env.APNS_TEAM_ID && process.env.APNS_KEY);

let jwt: { token: string; at: number } | null = null;
async function bearer(): Promise<string> {
  // Apple wants a fresh token at most once every 20 minutes and accepts one up to an hour old.
  if (jwt && Date.now() - jwt.at < 40 * 60_000) return jwt.token;
  const key = await importPKCS8(process.env.APNS_KEY!.replace(/\\n/g, "\n"), "ES256");
  const token = await new SignJWT({}).setProtectedHeader({ alg: "ES256", kid: process.env.APNS_KEY_ID! }).setIssuer(process.env.APNS_TEAM_ID!).setIssuedAt().sign(key);
  jwt = { token, at: Date.now() };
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

/** Test hook: replaces the network send. */
export let sendOne = async (env: keyof typeof hosts, token: string, payload: object): Promise<number> => {
  const auth = await bearer();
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

export interface Push { title: string; body: string; game?: string; kind: "turn" | "invite" | "friends" | "finished" | "chat" | "games" }

const inFlight = new Set<Promise<unknown>>();
/** Sends without holding up the response (APNs can be slow). Failures are logged, never thrown. */
export function pushLater(work: Promise<unknown>) {
  const p: Promise<unknown> = work.catch((e) => console.error("push failed", e)).finally(() => inFlight.delete(p));
  inFlight.add(p);
}
/** Test hook: resolves once every push started with pushLater has finished. */
export async function pushesSettled() { while (inFlight.size) await Promise.all([...inFlight]); }

/**
 * Sends to every device the player is signed in on: only devices whose own sign-in (session) can still be used, so a
 * device whose sign-in has expired gets nothing until the player signs in there again (which registers it afresh).
 * Signing out, a ban and account deletion remove the session, and its device goes with it (devices.session_id cascade).
 * An expired session's token is kept, not deleted (no retention change). A token Apple says is dead is forgotten.
 */
export async function pushUser(userId: string, p: Push) {
  if (!pushEnabled()) return;
  const { rows } = await pool.query(
    `select d.token, d.env from devices d join sessions s on s.id = d.session_id and s.user_id = d.user_id
      where d.user_id = $1 and s.refresh_expires_at > now()`, [userId]);
  for (const d of rows) {
    const payload = { aps: { alert: { title: p.title, body: p.body }, sound: "default", "thread-id": p.game ?? p.kind }, kind: p.kind, ...(p.game ? { game: p.game } : {}) };
    const status = await sendOne(d.env === "sandbox" ? "sandbox" : "production", d.token, payload).catch(() => 0);
    if (status === 410 || status === 400) await pool.query("delete from devices where token = $1", [d.token]);
  }
}

export function registerPushRoutes(app: FastifyInstance) {
  app.post("/me/devices", { schema: { body: { type: "object", required: ["token"], properties: {
    token: { type: "string", pattern: "^[0-9a-fA-F]{32,200}$" }, env: { type: "string", enum: ["production", "sandbox"] }, platform: { type: "string", enum: ["ios"] } } } } },
  async (req: FastifyRequest<{ Body: { token: string; env?: "production" | "sandbox" } }>) => {
    const s = await sessionFromRequest(req);
    if (!s) throw new AuthError(401, "Sign in first");
    await pool.query(
      `insert into devices (token, user_id, session_id, env) values ($1, $2, $3, $4)
       on conflict (token) do update set user_id = excluded.user_id, session_id = excluded.session_id, env = excluded.env, last_seen = now()`,
      [req.body.token.toLowerCase(), s.user.id, s.sessionId, req.body.env ?? "production"]);
    return { ok: true, push: pushEnabled() };
  });
  // Forget a device. The token goes in the body, so it never appears in a URL; the path form is kept for app builds
  // that already use it (the request log redacts it, see logpath.ts).
  const forget = async (req: FastifyRequest, token: string) => {
    const s = await sessionFromRequest(req);
    if (!s) throw new AuthError(401, "Sign in first");
    await pool.query("delete from devices where token = $1 and user_id = $2", [token.toLowerCase(), s.user.id]);
    return { ok: true };
  };
  app.delete("/me/devices", { schema: { body: { type: "object", required: ["token"], properties: { token: { type: "string", maxLength: 200 } } } } },
    async (req: FastifyRequest<{ Body: { token: string } }>) => forget(req, req.body.token));
  app.delete("/me/devices/:token", async (req: FastifyRequest<{ Params: { token: string } }>) => forget(req, req.params.token));
}
