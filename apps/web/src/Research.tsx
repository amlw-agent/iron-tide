import { RULES, TECH_INFO, techText, type Breakthrough, type ResearchResult } from "@game/engine";
import { useId, useRef } from "react";
import { powerColor } from "./MapView";
import { useModal } from "./a11y/modal";

export const TECH: Record<Breakthrough, { name: string; text: string }> = Object.fromEntries(
  (Object.keys(TECH_INFO) as Breakthrough[]).map((t) => [t, { name: TECH_INFO[t].name, text: techText(t, "Your") }]),
) as Record<Breakthrough, { name: string; text: string }>;

/** Shown right after research is rolled: every die, what was gained, what it does. */
export function ResearchModal({ r, onClose }: { r: ResearchResult; onClose: () => void }) {
  const wins = r.attempts.filter((a) => a.hit);
  const f = RULES.factions[r.power];
  const box = useRef<HTMLDivElement>(null), title = useId(), body = useId();
  useModal(box, { onEscape: onClose }); // Escape is the same as Continue: the result is already applied
  return (
    <div className="rmodal" onClick={onClose}>
      <div ref={box} tabIndex={-1} className={`rbox ${wins.length ? "win" : "lose"}`} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby={title} aria-describedby={body}>
        <div className="rhead">
          <span className="rbadge">{wins.length ? "Breakthrough" : "No breakthrough"}</span>
          <h3 id={title}>{wins.length ? (wins.length > 1 ? `${wins.length} breakthroughs for ${f.name}` : `${f.name} makes a breakthrough`) : `${f.name}'s research comes up empty`}</h3>
        </div>
        <div className="rdice">
          {r.attempts.map((a, i) => (
            <div key={i} className={`rdie ${a.hit ? "hit" : "miss"}`}>
              <div className="dv">{a.roll}</div>
              <small>{a.hit ? "Success" : "Failed"}</small>
            </div>
          ))}
        </div>
        <p id={body} className="rnote">Each attempt succeeds on a roll of 2 or less. You rolled {r.attempts.map((a) => a.roll).join(", ")}. Spent {r.cost} credits.</p>
        {wins.map((a, i) => a.tech && (
          <div key={i} className="rtech" style={{ borderColor: powerColor(r.power) }}>
            <b>{TECH[a.tech].name}</b><span>{TECH[a.tech].text}</span>
          </div>
        ))}
        {!wins.length && <p className="rnote">Misses carry nothing forward: each attempt is rolled fresh next turn. The credits are spent.</p>}
        <button className="primary" onClick={onClose}>Continue to purchase</button>
      </div>
    </div>
  );
}
