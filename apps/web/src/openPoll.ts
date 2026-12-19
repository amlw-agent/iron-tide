// Polling for Open games (GET /lobbies/open), kept apart from the React screen so its timing can be tested.
// One request at a time, every POLL_MS while the tab is visible, none while it is hidden. When the server answers 429
// (its limit for this endpoint is 60 a minute per address, apps/server/src/lobby.ts), the poller shows THROTTLED,
// sends nothing more (manual Refresh included) until the server's Retry-After has passed, then tries once and carries
// on as normal: no retry storm, and no spinner (the last list stays on screen).
import { ApiError, TOO_MANY } from "./api";

export const POLL_MS = 20_000;
/** What the player sees while the server is asking us to slow down. */
export const THROTTLED = TOO_MANY;
/** Wait this long after a 429 that carried no Retry-After. */
const DEFAULT_BACKOFF_MS = 60_000;
/** A Refresh click this soon after the last request does nothing (double clicks, impatient tapping). */
export const MIN_GAP_MS = 2_000;

export interface PollOptions<T> {
  fetch: () => Promise<T>;
  onData: (data: T) => void;
  /** The throttle notice or an error message; "" clears it. */
  onNotice: (message: string) => void;
  /** When a throttle ends (epoch ms), on each 429; 0 once a request succeeds again. */
  onThrottle?: (untilMs: number) => void;
  visible?: () => boolean;
  now?: () => number;
  every?: number;
}

export interface Poller { refresh: () => void; stop: () => void }

export function startPoll<T>(o: PollOptions<T>): Poller {
  const every = o.every ?? POLL_MS;
  const visible = o.visible ?? (() => typeof document === "undefined" || document.visibilityState !== "hidden");
  const now = o.now ?? Date.now;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let inFlight = false;
  let stopped = false;
  let throttledUntil = 0;
  let lastAt = -Infinity;

  const schedule = (ms: number) => { if (timer) clearTimeout(timer); timer = stopped ? null : setTimeout(tick, ms); };
  async function tick() {
    timer = null;
    if (stopped || inFlight) return;
    if (!visible()) { schedule(every); return; }
    inFlight = true;
    lastAt = now();
    try {
      const data = await o.fetch();
      if (stopped) return;
      if (throttledUntil) o.onThrottle?.(0);
      throttledUntil = 0;
      o.onNotice("");
      o.onData(data);
      schedule(every);
    } catch (e) {
      if (stopped) return;
      if (e instanceof ApiError && e.status === 429) {
        const wait = Math.max(e.retryAfterMs ?? DEFAULT_BACKOFF_MS, every);
        throttledUntil = now() + wait;
        o.onThrottle?.(throttledUntil);
        o.onNotice(THROTTLED);
        schedule(wait);
      } else {
        o.onNotice(e instanceof Error ? e.message : "Couldn't load open games");
        schedule(every);
      }
    } finally { inFlight = false; }
  }
  // Back to the tab: catch up at once if the list is older than one interval (switching tabs quickly sends nothing more).
  const onVisible = () => { if (visible() && now() - lastAt >= every) refresh(); };
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisible);
  function refresh() {
    if (stopped || inFlight || now() < throttledUntil || now() - lastAt < MIN_GAP_MS) return; // throttled: the notice stays up, the timer retries
    if (timer) clearTimeout(timer);
    void tick();
  }
  void tick();
  return {
    refresh,
    stop: () => {
      stopped = true;
      if (timer) clearTimeout(timer);
      if (typeof document !== "undefined") document.removeEventListener("visibilitychange", onVisible);
    },
  };
}
