import { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import type { GameState, PowerId } from "@game/engine";
import { replayFromReport, type Replay } from "./replay";
import { setCinematicBusy } from "./busy";

// three.js is only downloaded the first time a battle is shown.
const Cinematic = lazy(() => import("./CombatCinematic").then((m) => ({ default: m.CombatCinematic })));

const OUTCOME: Record<string, string> = { attacker_won: "Victory", defender_won: "Attack repelled", retreated: "Retreat", draw: "Mutual destruction", stalemate: "Stalemate", ongoing: "" };
interface Item { replay: Replay; outcome: string }
export const watch3dKey = "ironTide.watch3d";
export const watching3d = () => { try { return localStorage.getItem(watch3dKey) !== "0"; } catch { return true; } };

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
  if (!cur) return null;
  return <Suspense fallback={<div style={{ position: "fixed", inset: 0, background: "#05070a", zIndex: 1000, display: "grid", placeContent: "center", color: "#e0b050", letterSpacing: ".2em" }}>LOADING BATTLE…</div>}>
    <Cinematic key={cur.replay.key} replay={cur.replay} outcome={cur.outcome} onClose={close} />
  </Suspense>;
}
