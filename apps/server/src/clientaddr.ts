import net from "node:net";
import type { FastifyRequest } from "fastify";

/**
 * The client's address, for rate limits only (kept in memory, never logged or stored).
 * Railway documents X-Real-IP as the client's remote IP ("Request Headers",
 * docs.railway.com/networking/public-networking/specs-and-limits) and says nothing about X-Forwarded-For.
 * On staging (19 Dec 2026) the right-most X-Forwarded-For entry turned out to be a rotating Railway-internal address,
 * so keying on req.ip put every player into a few shared buckets. req.ip remains the fallback when X-Real-IP is missing
 * or isn't one address (tests, local runs). Whether the edge overwrites a client-sent X-Real-IP is checked on staging
 * before release (docs/SERVER.md).
 */
export function clientAddress(req: FastifyRequest): string {
  const h = req.headers["x-real-ip"];
  const v = typeof h === "string" ? h.trim() : undefined;
  if (v && net.isIP(v)) return v;
  try { return req.ip; } catch { return "unknown"; }
}
