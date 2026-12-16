// The player's profile on the web: stored in this browser only (localStorage), never uploaded.
import { POWERS, type GameState, type PowerId } from "@game/engine";
import { addWar, buildWarReportHtml, emptyProfile, makeFinishedWar, pickViewer, type Profile } from "@game/warbook";
import { world } from "./geo";

const KEY = "ironTide.profile.v1";

export function loadProfile(): Profile {
  try { const p = JSON.parse(localStorage.getItem(KEY) ?? "null") as Profile | null; if (p && Array.isArray(p.wars)) return p; } catch { /* corrupt: start over */ }
  return emptyProfile();
}
function saveProfile(p: Profile) {
  try { localStorage.setItem(KEY, JSON.stringify(p)); }
  catch { // quota: keep the results but drop the oldest stored reports
    try { localStorage.setItem(KEY, JSON.stringify({ wars: p.wars.map((w, i) => (i < 2 ? w : { ...w, html: undefined })) })); } catch { /* give up quietly */ }
  }
}

/** Record a finished war for the person at the keyboard. Safe to call repeatedly: a war is added once. Returns the profile. */
export function recordFinishedWar(g: GameState, humans: PowerId[], id: string): Profile {
  const cur = loadProfile();
  const viewer = g.winner ? pickViewer(humans) : null;
  if (!viewer || cur.wars.some((w) => w.id === id)) return cur;
  const finishedAt = new Date().toISOString();
  const html = buildWarReportHtml(g, { viewer, powers: humans, geometry: { w: world.w, h: world.h, land: world.land, regions: world.regions as never }, finishedAt });
  const next = addWar(cur, makeFinishedWar(g, viewer, id, finishedAt, html));
  saveProfile(next);
  return next;
}
export const humansOf = (controllers: Record<PowerId, "human" | "bot">) => POWERS.filter((p) => controllers[p] === "human");
