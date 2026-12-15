import { useEffect } from "react";
import type { IdleAdvance } from "@game/engine";

/** What to ask before moving on: an idle phase (from the engine's idleAdvance) or units left in reserve at the end of deploy. */
export type AdvanceAsk = Pick<IdleAdvance, "title" | "body" | "confirm">;

/** Centred confirmation shown when a phase is skipped without any action. Same look as the research result. iOS: GameDialog in Dialog.swift. */
export function ConfirmAdvance({ ask, onConfirm, onCancel }: { ask: AdvanceAsk; onConfirm: () => void; onCancel: () => void }) {
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if (e.key === "Escape") onCancel(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }, [onCancel]);
  return (
    <div className="rmodal" onClick={onCancel}>
      <div className="rbox" onClick={(e) => e.stopPropagation()} role="alertdialog" aria-label={ask.title}>
        <div className="rhead">
          <span className="rbadge">Next phase</span>
          <h3>{ask.title}</h3>
        </div>
        <p className="rnote">{ask.body}</p>
        <div className="row">
          <button className="primary" onClick={onConfirm}>{ask.confirm}</button>
          <button autoFocus onClick={onCancel}>Go back</button>
        </div>
      </div>
    </div>
  );
}
