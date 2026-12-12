import { Component, Suspense, lazy, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { GameState, PowerId } from "@game/engine";
import { replayFromReport, type Replay } from "./replay";
import { setCinematicBusy } from "./busy";

// three.js is only downloaded the first time a battle is shown.
const Cinematic = lazy(() => import("./CombatCinematic").then((m) => ({ default: m.CombatCinematic })));

const OUTCOME: Record<string, string> = { attacker_won: "Victory", defender_won: "Attack repelled", retreated: "Retreat", draw: "Mutual destruction", stalemate: "Stalemate", ongoing: "" };
interface Item { replay: Replay; outcome: string }
export const watch3dKey = "ironTide.watch3d";
export const watching3d = () => { try { return localStorage.getItem(watch3dKey) !== "0"; } catch { return true; } };

/** Any failure inside the 3D scene (WebGL unavailable, a model or replay bug, a chunk that fails to load) drops the battle at once, so the 2D result underneath is never hidden or delayed. */
class Guard extends Component<{ onFail: (e: unknown) => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch(e: unknown) { console.warn("[combat3d] cinematic failed, falling back to the 2D result", e); this.props.onFail(e); }
  render() { return this.state.failed ? null : this.props.children; }
}

/** Shown while the 3D chunk downloads; gives up after a while so a stalled load can never hold the battle back. */
function Loading({ onFail }: { onFail: () => void }) {
  useEffect(() => { const t = setTimeout(onFail, 12000); return () => clearTimeout(t); }, [onFail]);
  return <div style={{ position: "fixed", inset: 0, background: "#05070a", zIndex: 1000, display: "grid", placeContent: "center", color: "#e0b050", letterSpacing: ".2em" }}>LOADING BATTLE…</div>;
}

/** Watches the game for freshly fought battle rounds and plays each one as a 3D scene. Purely presentational: it reads the engine's report and never changes game state. */
export function Combat3DHost({ game, controllers }: { game: GameState; controllers: Record<PowerId, "human" | "bot"> }) {
  const [queue, setQueue] = useState<Item[]>([]);
  const played = useRef<Map<string, number> | null>(null);
  if (!played.current) { // a loaded save must not replay its last battle
    played.current = new Map(); const r = game.lastReport; if (r?.history) played.current.set(`${r.loc}|${game.round}|${game.active}`, r.history.length);
  }
  useEffect(() => {
    const r = game.lastReport; if (!r?.history?.length) return;
    const key = `${r.loc}|${game.round}|${game.active}`; const done = played.current!.get(key) ?? 0;
    if (r.history.length <= done) return;
    played.current!.set(key, r.history.length);
    const rep = replayFromReport(r, done); if (!rep || !rep.rounds.length) return;
    const human = controllers[game.active] === "human" || (rep.defenderOwner !== "N" && controllers[rep.defenderOwner as PowerId] === "human");
    if (!human || !watching3d()) return;
    setQueue((q) => [...q, { replay: rep, outcome: r.history!.length === done + rep.rounds.filter((x) => x.round > 0).length ? OUTCOME[r.outcome] ?? "" : "" }]);
  }, [game, controllers]);
  const cur = queue[0];
  useEffect(() => { setCinematicBusy(!!cur); return () => setCinematicBusy(false); }, [cur]);
  const close = useCallback(() => setQueue((q) => q.slice(1)), []);
  const fail = useCallback(() => setQueue([]), []);
  if (!cur) return null;
  return <Guard key={cur.replay.key} onFail={fail}><Suspense fallback={<Loading onFail={fail} />}>
    <Cinematic key={cur.replay.key} replay={cur.replay} outcome={cur.outcome} onClose={close} />
  </Suspense></Guard>;
}
