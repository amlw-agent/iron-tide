import { useMemo } from "react";
import { simulateBattle, def, type Action, type GameState, type UnitType, type SimResult } from "@game/engine";
import { unitAbbr } from "./MapView";

const pct = (x: number) => `${Math.round(x * 100)}%`;
const fmt = (m: Partial<Record<UnitType, number>>, dp = 1) =>
  Object.entries(m).filter(([, n]) => (n ?? 0) > 0.04).sort((a, b) => def(a[0] as UnitType).cost - def(b[0] as UnitType).cost)
    .map(([t, n]) => `${(n as number).toFixed(Number.isInteger(n) ? 0 : dp)} ${unitAbbr[t]}`).join("  ") || "—";

export function useSim(game: GameState, loc: string, trials = 250): SimResult | null {
  return useMemo(() => {
    try { return simulateBattle(game, loc, trials); } catch { return null; }
  }, [game, loc, trials]);
}

export function BattleCalc({ game, loc, act, sim, compact = false }: { game: GameState; loc: string; act?: (a: Action) => boolean; sim: SimResult | null; compact?: boolean }) {
  const pol = game.policy;
  void loc;
  if (!sim) return <div className="note">Odds unavailable.</div>;
  return (
    <div className={`calc ${compact ? "compact" : ""}`}>
      <div className="triple" title={`Simulated ${sim.trials} times with the real combat rules`}>
        <div className="w" style={{ flex: sim.win }}>{sim.win > 0.07 ? pct(sim.win) : ""}</div>
        <div className="d" style={{ flex: sim.draw }}>{sim.draw > 0.07 ? pct(sim.draw) : ""}</div>
        <div className="l" style={{ flex: sim.lose }}>{sim.lose > 0.07 ? pct(sim.lose) : ""}</div>
      </div>
      <div className="trilabels"><span>Attacker wins {pct(sim.win)}</span><span>Draw {pct(sim.draw)}</span><span>Defender wins {pct(sim.lose)}</span></div>
      <table className="calctab">
        <tbody>
          <tr><th></th><th>Attacker</th><th>Defender</th></tr>
          <tr><td>Start</td><td>{fmt(sim.attStart)}</td><td>{fmt(sim.defStart)}</td></tr>
          <tr><td>Expected survivors</td><td>{fmt(sim.attSurv)}</td><td>{fmt(sim.defSurv)}</td></tr>
          <tr><td>Expected loss (credits)</td><td>{sim.attLossCost.toFixed(1)}</td><td>{sim.defLossCost.toFixed(1)}</td></tr>
          {Object.keys(sim.bombard.ships).length > 0 && <tr><td>Bombardment</td><td colSpan={2}>{fmt(sim.bombard.ships)} shell the coast first: about {sim.bombard.kills.toFixed(1)} defenders destroyed</td></tr>}
          <tr><td>Average rounds</td><td colSpan={2}>{sim.rounds.toFixed(1)}</td></tr>
        </tbody>
      </table>
      {act && (
        <div className="calcopts">
          <label title="Your last surviving land unit is the final casualty, so you are likelier to capture the region">
            <input type="checkbox" checked={pol.attLandLast} onChange={(e) => act({ type: "policy", policy: { attLandLast: e.target.checked } })} /> Keep 1 land unit alive (dies last)
          </label>
          <label>Your casualties:
            <select value={pol.attOrder} onChange={(e) => act({ type: "policy", policy: { attOrder: e.target.value as "cheap" | "costly" } })}>
              <option value="cheap">cheapest first</option><option value="costly">priciest first</option>
            </select>
          </label>
        </div>
      )}
    </div>
  );
}
