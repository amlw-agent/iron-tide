// Shared by the server test files: sign in through the emailed-code flow, reading the code from the outbox.
import type { FastifyInstance } from "fastify";
import { pool } from "./db";

export function caller(app: FastifyInstance) {
  return async (method: any, url: string, token?: string, body?: any) => {
    const r = await app.inject({ method, url, payload: body, headers: token ? { authorization: `Bearer ${token}` } : {} });
    return { status: r.statusCode, body: (r.body ? r.json() : {}) as any };
  };
}

export async function lastCode(email: string): Promise<string> {
  const { rows } = await pool.query("select subject from outbox where to_email = $1 order by id desc limit 1", [email]);
  const m = /(\d{6})/.exec(rows[0]?.subject ?? "");
  if (!m) throw new Error(`no code mailed to ${email}`);
  return m[1]!;
}

export async function signIn(app: FastifyInstance, email: string, name?: string, platform = "web") {
  const call = caller(app);
  await call("POST", "/auth/email/start", undefined, { email });
  const r = await call("POST", "/auth/email/verify", undefined, { email, code: await lastCode(email), device: { platform } });
  if (r.status !== 200) throw new Error(`sign-in failed: ${JSON.stringify(r.body)}`);
  if (name) await call("PATCH", "/me", r.body.accessToken, { name });
  return r.body as { accessToken: string; refreshToken: string; user: { id: string; handle: string } };
}
