// The player's profile: a plain record of finished wars, kept on this device only (web localStorage, iOS Documents).
// Nothing here is ever uploaded. The newest few wars keep their full report; older ones keep just the result.
import { POWERS, RULES, type GameState, type PowerId, type Team } from "@game/engine";
import { verdictOf, type Verdict } from "./document";

export const KEEP_REPORTS = 5;
export interface FinishedWar {
  id: string; finishedAt: string; power: PowerId; team: Team; result: Verdict; rounds: number; winner: string; reason: string;
  /** The full report document; dropped from all but the newest KEEP_REPORTS wars. */
  html?: string;
}
export interface Profile { wars: FinishedWar[] }
export const emptyProfile = (): Profile => ({ wars: [] });

/** Which power is "you" in a game? The first human-played power, unless humans play both sides (a hotseat with no single player). */
export function pickViewer(humans: PowerId[]): PowerId | null {
  if (!humans.length) return null;
  if (new Set(humans.map((p) => RULES.factions[p].team)).size > 1) return null;
  return POWERS.find((p) => humans.includes(p)) ?? null;
}

export function makeFinishedWar(g: GameState, viewer: PowerId, id: string, finishedAt: string, html?: string): FinishedWar {
  return { id, finishedAt, power: viewer, team: RULES.factions[viewer].team as Team, result: verdictOf(g, viewer), rounds: g.round, winner: String(g.winner ?? "draw"), reason: g.winReason ?? "", html };
}
/** Add a war (newest first). The same id is never added twice. Returns the profile unchanged for a repeat. */
export function addWar(p: Profile, w: FinishedWar): Profile {
  if (p.wars.some((x) => x.id === w.id)) return p;
  const wars = [w, ...p.wars].map((x, i) => (i < KEEP_REPORTS || !x.html ? x : { ...x, html: undefined }));
  return { wars };
}

export interface Record3 { wins: number; losses: number; draws: number; played: number }
const zero = (): Record3 => ({ wins: 0, losses: 0, draws: 0, played: 0 });
const tally = (r: Record3, v: Verdict) => { r.played++; if (v === "win") r.wins++; else if (v === "loss") r.losses++; else r.draws++; };
export interface ProfileSummary { total: Record3; byTeam: Record<Team, Record3>; byPower: Record<PowerId, Record3>; recent: FinishedWar[] }
export function summarize(p: Profile): ProfileSummary {
  const total = zero(), byTeam = { Axis: zero(), Allies: zero() }, byPower = Object.fromEntries(POWERS.map((x) => [x, zero()])) as Record<PowerId, Record3>;
  for (const w of p.wars) { tally(total, w.result); tally(byTeam[w.team], w.result); tally(byPower[w.power], w.result); }
  return { total, byTeam, byPower, recent: p.wars.slice(0, KEEP_REPORTS) };
}
