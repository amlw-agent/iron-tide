// Gameplay sharing for solo games: when a war ends, upload its seed, settings and moves so balance and the bots can
// be studied (server: apps/server/src/analytics.ts). No chat, names, emails or device details are sent. Signed-out
// players are identified only by a random id made on this device. Players can turn it off in their account panel.
import { stateDigest } from "@game/scenarios";
import type { Action, GameState } from "@game/engine";
import { api } from "./api";

const SHARE = "ironTide.shareGameplay";
const INSTALL = "ironTide.installId";
export const sharingOn = () => localStorage.getItem(SHARE) !== "0";
export const setSharing = (on: boolean) => localStorage.setItem(SHARE, on ? "1" : "0");
function installId() {
  let id = localStorage.getItem(INSTALL);
  if (!id) { id = crypto.randomUUID(); localStorage.setItem(INSTALL, id); }
  return id;
}

export type LogEntry = Action | { type: "$controllers"; controllers: Record<string, "human" | "bot"> };
export const playDigest = (g: GameState) => stateDigest({ ...g, chat: undefined } as GameState);

export interface SoloRecord { id: string; seed: number; toggles: Record<string, boolean | number>; controllers: Record<string, "human" | "bot">; log: LogEntry[]; game: GameState }

/** Upload a finished solo war once. Failures are quiet: sharing must never get in the way of playing. */
export async function uploadSolo(r: SoloRecord) {
  if (!sharingOn()) return;
  const done = `ironTide.uploaded.${r.id}`;
  if (localStorage.getItem(done)) return;
  try {
    await api("POST", "/telemetry/games", {
      id: r.id, platform: "web", appVersion: import.meta.env.VITE_APP_VERSION ?? "web", installId: installId(),
      seed: r.seed, toggles: r.toggles, controllers: r.controllers, actions: r.log, finalDigest: playDigest(r.game), finished: !!r.game.winner,
    });
    localStorage.setItem(done, "1");
  } catch { /* offline or no server here: skip */ }
}
