import { RULES, type Breakthrough, type ResearchResult } from "@game/engine";
import { powerColor } from "./MapView";

export const TECH: Record<Breakthrough, { name: string; text: string }> = {
  long_range: { name: "Long-range aircraft", text: "All your aircraft gain +1 movement." },
  heavy_tanks: { name: "Heavy tanks", text: "Your tanks attack at +1." },
  radar: { name: "Radar", text: "Your AA guns hit on 5 or less instead of 4." },
  logistics: { name: "Logistics", text: "Your land units move +1 inside your own territory." },
  sonar: { name: "Improved sonar", text: "Your destroyers hit submarines at +1." },
  fortified_hubs: { name: "Fortified facilities", text: "Your infantry defend at +1 in territories with an industrial facility." },
  kamikaze: { name: "Kamikaze sorties", text: "Your aircraft may attack even when they can't fly home afterwards (one-way sorties; survivors are lost if they can't land)." },
};

/** Shown right after research is rolled: every die, what was gained, what it does. */
export function ResearchModal({ r, onClose }: { r: ResearchResult; onClose: () => void }) {
  const wins = r.attempts.filter((a) => a.hit);
  const f = RULES.factions[r.power];
  return (
    <div className="rmodal" onClick={onClose}>
      <div className={`rbox ${wins.length ? "win" : "lose"}`} onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Research result">
        <div className="rhead">
          <span className="rbadge">{wins.length ? "Breakthrough" : "No breakthrough"}</span>
          <h3>{wins.length ? (wins.length > 1 ? `${wins.length} breakthroughs for ${f.name}` : `${f.name} makes a breakthrough`) : `${f.name}'s research comes up empty`}</h3>
        </div>
        <div className="rdice">
          {r.attempts.map((a, i) => (
            <div key={i} className={`rdie ${a.hit ? "hit" : "miss"}`}>
              <div className="dv">{a.roll}</div>
              <small>{a.hit ? "Success" : "Failed"}</small>
            </div>
          ))}
        </div>
        <p className="rnote">Each attempt succeeds on a roll of 2 or less. You rolled {r.attempts.map((a) => a.roll).join(", ")}. Spent {r.cost} credits.</p>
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
