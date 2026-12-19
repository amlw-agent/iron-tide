// Client for the Iron Tide server. The dev server proxies /api; a hosted build sets VITE_API_URL to the server's URL.
import { clearOutboxes } from "./outboxStore";
const BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, "") ?? "/api";
export const apiBase = () => BASE;
const ACCESS = "ironTide.token";
const REFRESH = "ironTide.refresh";

export const getToken = () => localStorage.getItem(ACCESS);
export interface SignedIn { accessToken: string; refreshToken: string }
export function setTokens(t: SignedIn | null) {
  if (t) { localStorage.setItem(ACCESS, t.accessToken); localStorage.setItem(REFRESH, t.refreshToken); }
  else { localStorage.removeItem(ACCESS); localStorage.removeItem(REFRESH); clearOutboxes(); } // signed out: no orders kept for anyone
}
/** Kept for callers that only clear the session. */
export const setToken = (t: string | null) => { if (!t) setTokens(null); else localStorage.setItem(ACCESS, t); };

/** retryAfterMs: the server's Retry-After on a 429, when it sent one. */
/** `data` is the error response body (e.g. `suspended`, `code`; for a refused name {code: "name_not_allowed", field, report}). */
export class ApiError extends Error { constructor(public status: number, m: string, public retryAfterMs?: number, public data: Record<string, any> = {}) { super(m); } }
/** Every 429 reads the same, whatever the server's wording. */
export const TOO_MANY = "Too many requests. Try again in a moment.";
/** The request never reached the server (offline, DNS, server down): status 0, with words for players instead of "Failed to fetch". */
export class NetworkError extends ApiError { constructor() { super(0, "Can't reach the Iron Tide server. Check your connection and try again."); } }

let refreshing: Promise<boolean> | null = null;
/** Swap the refresh token for a new pair; one refresh at a time however many requests failed. */
function refresh(): Promise<boolean> {
  const rt = localStorage.getItem(REFRESH);
  if (!rt) return Promise.resolve(false);
  refreshing ??= fetch(`${BASE}/auth/refresh`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ refreshToken: rt }) })
    .then(async (r) => { if (!r.ok) { if (r.status === 401) setTokens(null); return false; } setTokens(await r.json()); return true; })
    .catch(() => false)
    .finally(() => { refreshing = null; });
  return refreshing;
}

export async function api<T = any>(method: string, path: string, body?: unknown, retried = false): Promise<T> {
  const token = getToken();
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method,
      headers: { ...(body === undefined ? {} : { "content-type": "application/json" }), ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch { throw new NetworkError(); }
  if (res.status === 401 && token && !retried && !path.startsWith("/auth/") && (await refresh())) return api<T>(method, path, body, true);
  const data = await res.json().catch(() => ({}));
  if (res.status === 429) {
    const s = Number(res.headers.get("retry-after"));
    throw new ApiError(429, TOO_MANY, Number.isFinite(s) && s > 0 ? s * 1000 : undefined, data);
  }
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Request failed (${res.status})`, undefined, data);
  return data as T;
}
