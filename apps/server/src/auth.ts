import crypto from "node:crypto";
import type { FastifyRequest } from "fastify";
import { pool } from "./db";

export interface User { id: string; email: string; name: string; notify: boolean }

export function hashPassword(pw: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const h = crypto.scryptSync(pw, salt, 64).toString("hex");
  return `${salt}:${h}`;
}
export function verifyPassword(pw: string, stored: string): boolean {
  const [salt, h] = stored.split(":");
  if (!salt || !h) return false;
  const a = Buffer.from(crypto.scryptSync(pw, salt, 64).toString("hex"));
  const b = Buffer.from(h);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Sessions are stored by sha256 of the bearer token, so a database leak does not leak usable tokens. */
const tokenHash = (token: string) => crypto.createHash("sha256").update(token).digest("hex");

export async function createSession(userId: string): Promise<string> {
  const token = crypto.randomBytes(32).toString("base64url");
  await pool.query("insert into sessions (token_hash, user_id) values ($1,$2)", [tokenHash(token), userId]);
  return token;
}
export async function userFromRequest(req: FastifyRequest): Promise<User | null> {
  const h = req.headers.authorization;
  const token = h?.startsWith("Bearer ") ? h.slice(7) : null;
  if (!token) return null;
  const { rows } = await pool.query(
    `update sessions s set last_used_at = now() from users u
      where s.token_hash = $1 and u.id = s.user_id
      returning u.id, u.email, u.name, u.notify`, [tokenHash(token)]);
  return rows[0] ?? null;
}
