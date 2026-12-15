// Chat rules shared by every client (web, iOS bridge, server): who may read a message, and what the bots say.
import { RULES } from "./data";
import type { Action, GameState, PowerId, Team } from "./types";

export const teamOfPower = (p: PowerId): Team => RULES.factions[p].team;

/** Messages a viewer on `team` may see: the world channel plus their own alliance's channel. */
export const visibleChat = (game: GameState, team: Team) => (game.chat ?? []).filter((m) => m.channel === "all" || teamOfPower(m.from) === team);

/**
 * What a bot says as its turn ends (or nothing). Call it with the state after the turn passed on, and the power and round
 * that just finished. Bots speak on alternate turns, and only about a capture, a breakthrough or a lost battle.
 */
export function botChatter(game: GameState, prev: { p: PowerId; round: number }): Action | null {
  if ((prev.round + prev.p.charCodeAt(0)) % 2) return null;
  const mine = (game.diary ?? []).filter((e) => e.round === prev.round && e.power === prev.p);
  const F = RULES.factions[prev.p].name, nmr = (id?: string) => (id && RULES.regions[id]?.name) || "the front";
  const cap = mine.find((e) => e.kind === "capture" && !/liberated/.test(e.text));
  const res = mine.find((e) => e.kind === "research" && /Breakthrough/.test(e.text));
  const lost = mine.find((e) => e.kind === "battle" && e.result === "lost");
  if (cap) return { type: "chat", from: prev.p, channel: "all", text: `${nmr(cap.loc)} has fallen to ${F}. Let that be a lesson.` };
  if (res) return { type: "chat", from: prev.p, channel: "team", text: `Our scientists report a breakthrough: ${res.text.replace(/^.*Breakthrough: /, "").replace(/!$/, "")}.` };
  if (lost) return { type: "chat", from: prev.p, channel: "team", text: `We were thrown back at ${nmr(lost.loc)}. We need support there.` };
  return null;
}
