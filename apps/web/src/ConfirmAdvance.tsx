import { useId, useRef } from "react";
import type { IdleAdvance } from "@game/engine";
import { useModal } from "./a11y/modal";

/** What to ask before moving on: an idle phase (from the engine's idleAdvance) or units left in reserve at the end of deploy. */
export type AdvanceAsk = Pick<IdleAdvance, "title" | "body" | "confirm">;

/** Centred confirmation shown when a phase is skipped without any action. Same look as the research result. iOS: GameDialog in Dialog.swift.
 * Modal (a11y/modal.ts): focus starts on Go back, Escape is Go back, focus returns to the button that asked. */
export function ConfirmAdvance({ ask, onConfirm, onCancel }: { ask: AdvanceAsk; onConfirm: () => void; onCancel: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  const title = useId(), body = useId();
  useModal(box, { onEscape: onCancel });
  return (
    <div className="rmodal" onClick={onCancel}>
      <div ref={box} tabIndex={-1} className="rbox" onClick={(e) => e.stopPropagation()} role="alertdialog" aria-modal="true" aria-labelledby={title} aria-describedby={body}>
        <div className="rhead">
          <span className="rbadge">Next phase</span>
          <h3 id={title}>{ask.title}</h3>
        </div>
        <p id={body} className="rnote">{ask.body}</p>
        <div className="row">
          <button className="primary" onClick={onConfirm}>{ask.confirm}</button>
          <button data-autofocus onClick={onCancel}>Go back</button>
        </div>
      </div>
    </div>
  );
}
