// Open games while throttled, as markup: a polite live region (always present), the countdown as text, the stale
// list marked in words, and a real button for Retry. The browser check is scripts/a11y-open-games.mjs.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { OpenGamesStatus, PAUSED_ANNOUNCEMENT, retryingIn } from "./OpenGamesStatus";

const at = new Date(2026, 11, 19, 16, 5);
const render = (throttledUntil: number, notice = "") =>
  renderToStaticMarkup(<OpenGamesStatus notice={notice} throttledUntil={throttledUntil} now={1_000_000} lastUpdated={at} onRetry={() => {}} />);

describe("Open games status", () => {
  it("keeps an empty polite live region in the page when all is well", () => {
    const html = render(0);
    expect(html).toContain('<p class="note" role="status" aria-live="polite"></p>');
    expect(html).toContain("<button>Refresh</button>");
    expect(html).not.toContain("paused");
  });
  it("while throttled says so once in the live region, and shows the countdown and staleness as text outside it", () => {
    const html = render(1_000_000 + 19_200, "Too many requests. Try again in a moment.");
    expect(html).toContain(`<p class="note" role="status" aria-live="polite">${PAUSED_ANNOUNCEMENT}</p>`);
    expect(retryingIn(20)).toBe("Updating paused — retrying in 20 s");
    expect(html).toContain(`<span class="note" id="open-games-retry">${retryingIn(20)}</span>`);
    expect(html).toContain("<b>Not up to date.</b> Showing the list from");
    expect(html).toContain("It may be out of date.");
    // Retry is a real, focusable button (aria-disabled, not disabled), described by the countdown.
    expect(html).toContain('<button aria-disabled="true" aria-describedby="open-games-retry">Retry</button>');
    expect(html).not.toContain("disabled=\"\"");
  });
  it("passes other errors to the live region as they are", () => {
    expect(render(0, "Can't reach the server")).toContain('aria-live="polite">Can&#x27;t reach the server</p>');
  });
});
