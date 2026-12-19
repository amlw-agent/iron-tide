// Work that must not hold up a response (a mail provider or Apple can be slow), and the retry helpers shared by the
// timer jobs. Failures are logged without details, never thrown.
const inFlight = new Set<Promise<unknown>>();
export function later(label: string, work: () => Promise<unknown>) {
  const p: Promise<unknown> = Promise.resolve().then(work)
    .catch((e) => console.error(`${label} failed: ${safeError(e)}`))
    .finally(() => inFlight.delete(p));
  inFlight.add(p);
}
/** Test hook: resolves once everything started with `later` has finished. */
export async function settled() { while (inFlight.size) await Promise.all([...inFlight]); }

/** Minutes to wait after failed attempt n (1-based): 1, 2, 4, 8 ... capped at `maxMin`. */
export const backoffMin = (attempt: number, maxMin = 360) => Math.min(maxMin, 2 ** Math.max(0, attempt - 1));

/**
 * A failure described without anything private: an HTTP status, or the kind of network error. Never message text,
 * addresses, tokens or a provider's response body.
 */
export function safeError(e: unknown): string {
  const err = e as any;
  const status = typeof err?.status === "number" ? err.status : Number(/\bstatus (\d{3})\b|\b(\d{3})$/.exec(String(err?.message ?? ""))?.slice(1).find(Boolean));
  if (status >= 100 && status < 600) return `provider status ${status}`;
  if (err?.name === "TimeoutError" || err?.name === "AbortError") return "timed out";
  const code = err?.cause?.code ?? err?.code;
  if (typeof code === "string" && /^[A-Z_]{3,30}$/.test(code)) return `network error ${code}`;
  return "send failed";
}
