// When a public lobby stops being offered to strangers. A lobby is "open for joining" for config.joinHours after it was
// created (games.created_at, set once by the insert and never updated). After that it is no longer listed under Open
// games and Find a game never seats anyone in it, but nothing about the lobby changes: it is never closed, cancelled or
// rewritten. Its host can still Start now, and anyone holding its invite code or an invitation can still join.
// The check is made at read time only, in SQL for the lists and in JS for a lobby's own view (same rule, same clock).
import { lobbyDeadline } from "@game/engine";

/** The clock the join window is checked against. Tests pin it; nothing else changes it. */
export const lobbyClock = { now: (): Date => new Date() };

/** Hours a lobby stays open for joining: config.joinHours (createLobby clamps it to 1..168), else 24, the engine's default. */
export const joinHoursOf = (config: { joinHours?: unknown }): number =>
  typeof config.joinHours === "number" && config.joinHours > 0 ? config.joinHours : 24;

/** The lobby was created less than joinHours ago (strictly: at exactly joinHours it has expired). */
export function joinOpen(g: { created_at?: Date | string | null; config: { joinHours?: unknown } }, now: Date = lobbyClock.now()): boolean {
  if (!g.created_at) return true; // a row loaded without its timestamp: say nothing rather than guess
  return now.getTime() < lobbyDeadline({ openedAt: new Date(g.created_at).getTime(), joinHours: joinHoursOf(g.config) });
}

/**
 * The same rule as SQL, for a query over `games g`; `param` is the placeholder holding lobbyClock.now().
 * created_at + joinHours > now, with a missing or non-numeric joinHours counted as 24.
 */
export const JOIN_OPEN_SQL = (param: string) =>
  `g.created_at + make_interval(secs => 3600 * (case when jsonb_typeof(g.config->'joinHours') = 'number' and (g.config->>'joinHours')::float8 > 0
     then (g.config->>'joinHours')::float8 else 24 end)) > ${param}::timestamptz`;
