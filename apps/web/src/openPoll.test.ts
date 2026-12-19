// Open games polling against a simulated server that enforces the real limit (60 requests a minute per address,
// apps/server/src/lobby.ts OPEN_LOBBIES_PER_MIN): the real cadence stays under it, and a 429 makes the poller wait,
// show the notice only while throttled, and recover by itself without a burst of requests.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiError } from "./api";
import { MIN_GAP_MS, POLL_MS, THROTTLED, startPoll, type Poller } from "./openPoll";

const MIN = 60_000;
const LIMIT = 60;

/** One client address in front of a fixed-window limiter, like @fastify/rate-limit's local store. */
function server(limit = LIMIT) {
  let windowStart = 0, inWindow = 0;
  const log: { at: number; status: number }[] = [];
  return {
    log,
    request: async () => {
      const t = Date.now();
      if (t - windowStart >= MIN) { windowStart = t; inWindow = 0; }
      inWindow++;
      if (inWindow > limit) {
        log.push({ at: t, status: 429 });
        throw new ApiError(429, THROTTLED, windowStart + MIN - t);
      }
      log.push({ at: t, status: 200 });
      return { lobbies: [{ id: `g${log.length}` }] };
    },
    perMinute: () => {
      const counts = new Map<number, number>();
      for (const r of log) counts.set(Math.floor(r.at / MIN), (counts.get(Math.floor(r.at / MIN)) ?? 0) + 1);
      return [...counts.values()];
    },
  };
}

let pollers: Poller[] = [];
beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(0); pollers = []; });
afterEach(() => { for (const p of pollers) p.stop(); vi.useRealTimers(); });

const tab = (srv: ReturnType<typeof server>, visible = () => true) => {
  const seen = { data: 0, notices: [] as string[], lastList: null as unknown };
  const p = startPoll({ fetch: srv.request, onData: (d) => { seen.data++; seen.lastList = d; }, onNotice: (m) => seen.notices.push(m), visible });
  pollers.push(p);
  return { p, seen };
};

describe("Open games polling", () => {
  it("polls every 20 s while visible: 3 requests a minute", async () => {
    const srv = server();
    tab(srv);
    await vi.advanceTimersByTimeAsync(10 * MIN - 1);
    expect(POLL_MS).toBe(20_000);
    expect(srv.perMinute()).toEqual(Array(10).fill(3));
  });

  it("sends nothing while the tab is hidden, and catches up within one interval when it shows again", async () => {
    const srv = server();
    let shown = true;
    tab(srv, () => shown);
    await vi.advanceTimersByTimeAsync(1);
    expect(srv.log).toHaveLength(1);
    shown = false;
    await vi.advanceTimersByTimeAsync(5 * MIN);
    expect(srv.log).toHaveLength(1);
    shown = true;
    await vi.advanceTimersByTimeAsync(POLL_MS);
    expect(srv.log).toHaveLength(2);
  });

  it("ignores Refresh clicked faster than every 2 s", async () => {
    const srv = server();
    const { p } = tab(srv);
    await vi.advanceTimersByTimeAsync(1);
    for (let i = 0; i < 10; i++) { p.refresh(); await vi.advanceTimersByTimeAsync(100); }
    expect(srv.log).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(MIN_GAP_MS);
    p.refresh();
    await vi.advanceTimersByTimeAsync(1);
    expect(srv.log).toHaveLength(2);
  });

  it("keeps 3 tabs and 2 iPhones on one address under the limit, even with Refresh hammered on one tab", async () => {
    const srv = server();
    const tabs = [tab(srv), tab(srv), tab(srv)];
    for (let s = 0; s < 10 * 60; s++) { // ten minutes, a second at a time
      tabs[0]!.p.refresh(); // clicked every second (the poller sends at most one per 2 s)
      // iOS has no timer: each iPhone opens the screen, pulls to refresh and taps Refresh once a minute (3 requests)
      if (s % 60 < 3) { await srv.request(); await srv.request(); }
      await vi.advanceTimersByTimeAsync(1000);
    }
    const counts = srv.perMinute();
    expect(Math.max(...counts)).toBeLessThanOrEqual(45); // 6 (3 tabs) + 30 (Refresh) + 6 (iOS), plus the odd catch-up
    expect(Math.max(...counts)).toBeLessThan(LIMIT);
    expect(srv.log.every((r) => r.status === 200)).toBe(true);
    for (const t of tabs) expect(t.seen.notices.filter((n) => n === THROTTLED)).toEqual([]);
  });

  it("after a 429 waits out Retry-After, shows the notice only meanwhile, and recovers without a burst", async () => {
    const srv = server();
    const { p, seen } = tab(srv);
    await vi.advanceTimersByTimeAsync(1);
    const list = seen.lastList;
    // Something else on this address used the rest of the minute.
    for (let i = 0; i < LIMIT; i++) await srv.request().catch(() => {});
    await vi.advanceTimersByTimeAsync(POLL_MS); // the next poll is refused
    const refusedAt = srv.log.findIndex((r) => r.status === 429 && r.at === POLL_MS);
    expect(refusedAt).toBeGreaterThan(0);
    expect(seen.notices.at(-1)).toBe(THROTTLED);
    expect(seen.lastList).toBe(list); // the last list stays on screen, no spinner
    const before = srv.log.length;
    // The player taps Refresh again and again while throttled: nothing is sent.
    for (let i = 0; i < 30; i++) { p.refresh(); await vi.advanceTimersByTimeAsync(1000); }
    expect(srv.log.length).toBe(before);
    expect(seen.notices.at(-1)).toBe(THROTTLED);
    // Retry-After was the rest of the window (40 s from the refusal): the poller tries once then, and it works.
    await vi.advanceTimersByTimeAsync(MIN);
    const after = srv.log.slice(before);
    expect(after[0]).toEqual({ at: MIN, status: 200 }); // one try when the window reopens, then the usual 20 s
    expect(after.length).toBeLessThanOrEqual(4);
    expect(after.every((r) => r.status === 200)).toBe(true);
    expect(seen.notices.at(-1)).toBe(""); // notice cleared once a request succeeds
  });

  it("waits a minute after a 429 without Retry-After, and never less than the poll interval", async () => {
    let calls = 0;
    const { seen } = (() => {
      const s = { notices: [] as string[] };
      pollers.push(startPoll({ fetch: async () => { calls++; if (calls === 1) throw new ApiError(429, THROTTLED); return {}; }, onData: () => {}, onNotice: (m) => s.notices.push(m), visible: () => true }));
      return { seen: s };
    })();
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toBe(1);
    await vi.advanceTimersByTimeAsync(MIN - 10);
    expect(calls).toBe(1);
    await vi.advanceTimersByTimeAsync(20);
    expect(calls).toBe(2);
    expect(seen.notices).toEqual([THROTTLED, ""]);
  });
  it("reports when the throttle ends, and 0 once a request works again", async () => {
    let calls = 0;
    const seen: number[] = [];
    pollers.push(startPoll({ fetch: async () => { calls++; if (calls === 1) throw new ApiError(429, THROTTLED, 30_000); return {}; },
      onData: () => {}, onNotice: () => {}, onThrottle: (u) => seen.push(u), visible: () => true }));
    await vi.advanceTimersByTimeAsync(1);
    expect(seen).toEqual([30_000]); // started at 0, Retry-After 30 s
    await vi.advanceTimersByTimeAsync(30_000);
    expect(seen).toEqual([30_000, 0]);
  });
});
