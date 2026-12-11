// mulberry32, state kept inside GameState so games are fully reproducible.
import type { GameState } from "./types";
export function nextRand(s: GameState): number {
  s.rng = (s.rng + 0x6d2b79f5) >>> 0;
  let t = s.rng;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}
export const roll = (s: GameState, sides = 10) => 1 + Math.floor(nextRand(s) * sides);
