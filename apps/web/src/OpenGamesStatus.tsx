// Open games' header row while the server is throttling the list: everything is text (not colour alone), nothing
// takes focus, and the list below stays usable. One polite live region, always in the page so screen readers pick up
// its changes, says once that updating paused and that it retries by itself. The countdown and the "may be out of
// date" line sit outside it, so a screen reader isn't told every second. iOS: OnlineLobbyView.openGamesSection.

/** Said once, politely, when the server asks us to slow down. */
export const PAUSED_ANNOUNCEMENT = "Too many requests. Updating is paused and will retry by itself.";
export const retryingIn = (seconds: number) => `Updating paused — retrying in ${seconds} s`;
export const staleNote = (at: Date | null) =>
  at ? `Showing the list from ${at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}. It may be out of date.` : "The list couldn't be loaded yet.";

export interface StatusProps {
  /** An error or the throttle message from the poller ("" for none). */
  notice: string;
  /** When the throttle ends (epoch ms), 0 when not throttled. */
  throttledUntil: number;
  now: number;
  lastUpdated: Date | null;
  onRetry: () => void;
}

export function OpenGamesStatus({ notice, throttledUntil, now, lastUpdated, onRetry }: StatusProps) {
  const throttled = throttledUntil > now;
  const seconds = Math.max(1, Math.ceil((throttledUntil - now) / 1000));
  return <>
    <div className="row">
      <button onClick={onRetry} aria-disabled={throttled || undefined} aria-describedby={throttled ? "open-games-retry" : undefined}>{throttled ? "Retry" : "Refresh"}</button>
      {throttled && <span className="note" id="open-games-retry">{retryingIn(seconds)}</span>}
    </div>
    <p className="note" role="status" aria-live="polite">{throttled ? PAUSED_ANNOUNCEMENT : notice}</p>
    {throttled && <p className="note"><b>Not up to date.</b> {staleNote(lastUpdated)}</p>}
  </>;
}
