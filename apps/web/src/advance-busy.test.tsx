// While an online advance is on its way, the advance buttons say they are busy but stay focusable (never `disabled`),
// so keyboard and screen-reader users keep their place; the online client ignores the extra presses (remote.test.ts).
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { newGame } from "@game/engine";
import { FinishMoves, busyAttrs } from "./TurnPanel";

describe("busy advance buttons", () => {
  const game = { ...newGame(7, { research: false }), phase: "combat_move" as const };
  it("are marked aria-busy and aria-disabled, and stay in the tab order", () => {
    const html = renderToStaticMarkup(<FinishMoves game={game} endPhase={() => {}} label="Go to combat" busy />);
    expect(html).toContain('aria-busy="true"');
    expect(html).toContain('aria-disabled="true"');
    expect(html).not.toMatch(/\sdisabled(=|\s|>)/);
    expect(html).toContain("Go to combat");
  });
  it("carry nothing extra when no advance is pending", () => {
    const html = renderToStaticMarkup(<FinishMoves game={game} endPhase={() => {}} label="Go to combat" />);
    expect(html).not.toContain("aria-busy");
    expect(html).not.toContain("aria-disabled");
    expect(busyAttrs(false)).toEqual({});
  });
});
