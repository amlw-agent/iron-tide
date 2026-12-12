import { useState } from "react";
import { canLand, def, isSea, RULES, unitById, type GameState, type Unit } from "@game/engine";
import type { Session } from "./store";

const NAME: Record<string, string> = { infantry: "Infantry", artillery: "Artillery", tank: "Tank", aa_gun: "AA gun", fighter: "Fighter", bomber: "Bomber", submarine: "Submarine", destroyer: "Destroyer", cruiser: "Cruiser", carrier: "Carrier", battleship: "Battleship", transport: "Transport" };
const nm = (id: string) => RULES.regions[id]?.name ?? id.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const sum = (us: { type: string }[]) => { const c = new Map<string, number>(); for (const u of us) c.set(u.type, (c.get(u.type) ?? 0) + 1); return [...c].map(([t, n]) => `${n} ${NAME[t] ?? t}`).join(", "); };

/** Aircraft of the active power that are not yet somewhere they can safely end the turn. */
export function unlandedAir(game: GameState): Unit[] {
  return game.units.filter((u) => u.owner === game.active && def(u.type).dom === "air" && !(u.loadedOn ? !!unitById(game, u.loadedOn) : canLand(game, u, u.loc)));
}

export function AircraftList({ game, onFocus }: { game: GameState; onFocus: (loc: string) => void }) {
  const air = game.units.filter((u) => u.owner === game.active && def(u.type).dom === "air");
  if (!air.length) return null;
  const bad = new Set(unlandedAir(game).map((u) => u.id));
  const byLoc = new Map<string, Unit[]>();
  for (const u of air) (byLoc.get(u.loc) ?? byLoc.set(u.loc, []).get(u.loc)!).push(u);
  const rows = [...byLoc.entries()].sort((a, b) => Number(b[1].some((u) => bad.has(u.id))) - Number(a[1].some((u) => bad.has(u.id))));
  const where = (loc: string) => (isSea(loc) ? (RULES.regions[loc] ? nm(loc) : loc.replace(/_/g, " ")) : nm(loc));
  return (
    <div className="aircraft">
      <h5>Aircraft {bad.size ? <span className="warn">· {bad.size} still to land</span> : <span className="okc">· all landed</span>}</h5>
      {rows.map(([loc, us]) => {
        const b = us.filter((u) => bad.has(u.id)), g = us.filter((u) => !bad.has(u.id));
        return (
          <button key={loc} className={`acrow ${b.length ? "bad" : "good"}`} onClick={() => onFocus(loc)}>
            <span className="ic">{b.length ? "⚠" : "✓"}</span>
            <span className="tx">{b.length ? `${sum(b)} must land` : `${sum(g)} landed`}<em>{where(loc)}{b.length ? ` · ${Math.max(...b.map((u) => u.moves))} move left` : ""}</em></span>
          </button>
        );
      })}
    </div>
  );
}

/** This phase's planned moves, each cancellable. */
export function MoveList({ session, game, cancelAt, undo }: { session: Session; game: GameState; cancelAt?: (i: number) => boolean; undo: () => void }) {
  const acts = session.acts ?? [];
  if (acts.length !== session.history.length) return null;
  const items = acts.map((a, i) => ({ a, i })).filter(({ a, i }) => a.type === "move" && session.history[i]!.phase === game.phase);
  if (!items.length) return null;
  return (
    <div className="movelist">
      <h5>Planned moves <button className="undo1" onClick={undo}>↶ Undo last</button></h5>
      {items.map(({ a, i }) => {
        if (a.type !== "move") return null;
        const us = a.unitIds.map((id) => session.history[i]!.units.find((u) => u.id === id)).filter(Boolean) as Unit[];
        const from = us[0]?.loc ?? "";
        return (
          <div key={i} className="mrow">
            <span className="tx">{sum(us)}<em>{nm(from)} → {nm(a.to)}</em></span>
            {cancelAt && <button aria-label="Cancel this move" title="Cancel this move" onClick={() => cancelAt(i)}>×</button>}
          </div>
        );
      })}
    </div>
  );
}

/** "Finish moves" that asks before aircraft are lost to fuel. */
export function FinishMoves({ game, endPhase, label }: { game: GameState; endPhase: () => void; label: string }) {
  const [ask, setAsk] = useState(false);
  const n = game.phase === "noncombat" ? unlandedAir(game).length : 0;
  if (!n) return <button className="primary" onClick={endPhase}>{label}</button>;
  return ask
    ? <div className="row"><button className="danger" onClick={() => { setAsk(false); endPhase(); }}>Yes, lose {n} aircraft</button><button onClick={() => setAsk(false)}>Go back</button></div>
    : <button className="primary warnbtn" onClick={() => setAsk(true)}>{label} · {n} aircraft not landed</button>;
}
