import { useMemo, useState } from "react";
import { RULES, POWERS, diaryView, type GameState, type PowerId } from "@game/engine";
import { powerColor } from "./MapView";

const ICON: Record<string, string> = { round: "◆", income: "¤", research: "✦", purchase: "⚒", move: "➤", battle: "⚔", capture: "⚑", raid: "✈", deploy: "⛯", note: "•", industry: "⚙", intel: "◉" };

/** Per-turn chronicle built from the engine's structured event log. */
export function Diary({ game, mine, onJump }: { game: GameState; mine: PowerId | null; onJump: (loc: string) => void }) {
  const [who, setWho] = useState<PowerId | null>(null);
  const [round, setRound] = useState<number | null>(game.round); // start on the current round
  const [moves, setMoves] = useState(false);

  // Private notes (research rolls) stay with their owner; the engine does the filtering.
  const view = useMemo(() => diaryView(game, mine, { power: who, round, moves }), [game, mine, who, round, moves]);
  const rounds = useMemo(() => diaryView(game, mine).rounds, [game, mine]);
  const step = (d: number) => {
    const i = round == null ? rounds.length : rounds.indexOf(round);
    const n = rounds[Math.min(rounds.length - 1, Math.max(0, i + d))];
    if (n != null) setRound(n);
  };

  return (
    <div className="diary">
      <div className="dfilters">
        <div className="chips" role="group" aria-label="Power">
          <button className={who == null ? "on" : ""} onClick={() => setWho(null)}>All powers</button>
          {POWERS.map((p) => <button key={p} className={who === p ? "on" : ""} onClick={() => setWho(p)}><i style={{ background: powerColor(p) }} />{RULES.factions[p].name}</button>)}
        </div>
        <div className="dround" role="group" aria-label="Round">
          <button aria-label="Previous round" disabled={round != null && rounds.indexOf(round) <= 0} onClick={() => step(-1)}>‹</button>
          <select value={round ?? "all"} onChange={(e) => setRound(e.target.value === "all" ? null : Number(e.target.value))}>
            <option value="all">Whole war</option>
            {[...rounds].reverse().map((r) => <option key={r} value={r}>Round {r}{r === game.round ? " (now)" : ""}</option>)}
          </select>
          <button aria-label="Next round" disabled={round == null || rounds.indexOf(round) >= rounds.length - 1} onClick={() => step(1)}>›</button>
          <button className={"dmoves" + (moves ? " on" : "")} onClick={() => setMoves(!moves)}>{moves ? "Hide troop moves" : "Show troop moves"}</button>
        </div>
      </div>
      {!view.turns.length && <p className="dempty">Nothing to report{who ? ` for ${RULES.factions[who].name}` : ""}{round != null ? ` in round ${round}` : ""}.</p>}
      {view.turns.map((t, i) => (
        <section key={i} className="dturn">
          <h4><i style={{ background: powerColor(t.power) }} />{RULES.factions[t.power].name}<span>Round {t.round}</span></h4>
          <ul>
            {t.items.map((e, j) => (
              <li key={j} className={`k-${e.kind} ${e.result ? "r-" + e.result : ""} ${e.loc ? "jump" : ""}`} onClick={() => e.loc && onJump(e.loc)} role={e.loc ? "button" : undefined}>
                <b>{ICON[e.kind] ?? "•"}</b><span>{e.text}</span>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
