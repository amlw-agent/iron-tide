import { useState } from "react";
import { RULES, type GameState, type PowerId } from "@game/engine";
import { powerColor } from "./MapView";

export function VpTally({ game, axis, allies, onFocus }: { game: GameState; axis: number; allies: number; onFocus: (id: string) => void }) {
  const [open, setOpen] = useState(false);
  const vps = Object.entries(RULES.regions).filter(([, r]) => r.vp > 0).map(([id, r]) => ({ id, name: r.name, vp: r.vp, owner: game.owners[id] as PowerId | "N" }));
  const team = (o: PowerId | "N") => (o === "N" ? "Neutral" : RULES.factions[o].team);
  const groups = [["Axis", "#e0b050"], ["Allies", "#6fb1ff"], ["Neutral", "#9a9a9a"]] as const;
  return (
    <span className="vptally" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button className="vp" onClick={() => setOpen(!open)} aria-label="Victory points">
        <span className="vpicon">★</span>
        <em style={{ color: "#e0b050" }}>Axis {axis}</em> · <em style={{ color: "#6fb1ff" }}>Allies {allies}</em>
        <small>of {game.toggles.victory_vp}</small>
      </button>
      {open && (
        <div className="vppop">
          <h4>Victory points <small>first side to hold {game.toggles.victory_vp} wins</small></h4>
          {groups.map(([g, c]) => {
            const list = vps.filter((v) => team(v.owner) === g);
            return (
              <div key={g}>
                <b style={{ color: c }}>{g} · {list.reduce((n, v) => n + v.vp, 0)}</b>
                {list.map((v) => (
                  <button key={v.id} onClick={() => { onFocus(v.id); setOpen(false); }}>
                    <i style={{ background: powerColor(v.owner) }} />{v.name}<span>{v.owner === "N" ? "" : RULES.factions[v.owner].name} ★{v.vp}</span>
                  </button>
                ))}
                {!list.length && <em>none</em>}
              </div>
            );
          })}
        </div>
      )}
    </span>
  );
}
