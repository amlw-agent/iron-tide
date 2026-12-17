// Online (Game Center) match rules shared by every client: who plays which power, who the turn passes to, the
// soft deadline and its reminders, and the match data format stored in a GKTurnBasedMatch.
// Only the engine lives here, never UI. Game Center itself is driven from apps/ios (Swift).
//
// KNOWN-ISSUE(GA): there is no server in the beta. Every participant's device receives the WHOLE match, so hidden
// research, the dice seed and chat can be read by anyone who inspects the data, and the next dice are predictable.
// Deadlines are soft: nothing forces a late player to move, and nobody else can end their turn. Revisit all of it
// before general availability (see docs/GAME-CENTER.md and docs/RELEASE.md, "Before general availability").
import { POWERS, RULES } from "./data";
import { newGame } from "./engine";
import type { GameState, PowerId, Toggles } from "./types";

export const MATCH_VERSION = 1;
export const MATCH_APP = "iron-tide";
/** Reminders go out this many hours before the soft deadline. */
export const MATCH_REMINDER_HOURS = [12, 6, 1] as const;

export interface MatchSetup {
  seed: number;
  toggles: Partial<Toggles>;
  /** Soft limit for one turn, in hours. Shown to players and used for reminders; never enforced. */
  turnHours: number;
  /** One entry per participant, in Game Center participant order. Index 0 is the host. Powers a participant plays. */
  groups: PowerId[][];
  /**
   * Found through Game Center automatch: seats nobody has joined are NOT played by bots. The turn is passed to the open
   * seat, which is what lets Game Center pair the match with another player (it only does so once the creator has ended a turn).
   */
  auto?: boolean;
}

export interface MatchEnvelope {
  v: number;
  app: typeof MATCH_APP;
  setup: MatchSetup;
  state: GameState;
  /** Epoch milliseconds when the turn was handed to the current participant (device clock of the previous player). */
  turnStartedAt: number;
  /** Counts hand-offs, so a client can tell it is looking at a newer save. */
  turnNo: number;
  /**
   * Pre-game lobby (friend-invite games). While present nobody plays: invited seats wait for their players and bots never
   * move. The host (participant 0) holds the Game Center turn the whole time without ending it, so the lobby needs no
   * hand-off. It ends when every seat has joined, or when the host presses "Start now" (empty seats are then played by bots).
   */
  lobby?: Lobby;
}

export interface Lobby {
  /** Epoch ms when the host opened the lobby. */
  openedAt: number;
  /** How long invited players have to join. Soft: nothing starts or cancels by itself when it runs out. */
  joinHours: number;
}

export class MatchError extends Error {}

/** Powers in the fixed splits, by number of players. Teams stay together while there are few players. */
const SPLITS: Record<number, PowerId[][]> = {
  2: [["B", "A", "R"], ["J", "G"]],
  3: [["B"], ["A", "R"], ["J", "G"]],
  4: [["B"], ["A", "R"], ["J"], ["G"]],
  5: [["B"], ["A"], ["R"], ["J"], ["G"]],
};

/** The groups of powers for `players` people (2 to 5), with the host's group (an index into the split) first. */
export function buildGroups(players: number, hostGroup = 0): PowerId[][] {
  const split = SPLITS[players];
  if (!split) throw new MatchError("An online game needs 2 to 5 players.");
  const h = Math.min(Math.max(hostGroup | 0, 0), split.length - 1);
  return [split[h]!, ...split.filter((_, i) => i !== h)].map((g) => POWERS.filter((p) => g.includes(p)));
}

/** The fixed splits for the lobby: for each player count, the powers in each choosable side. */
export const matchSplits = (): Record<string, PowerId[][]> =>
  Object.fromEntries(Object.entries(SPLITS).map(([n, gs]) => [n, gs.map((g) => POWERS.filter((p) => g.includes(p)))]));

/** Names the groups for the lobby ("United Kingdom and United States"). */
export const groupLabels = (players: number): string[] =>
  SPLITS[players]!.map((g) => POWERS.filter((p) => g.includes(p)).map((p) => RULES.factions[p].name).join(" and "));

export function newMatch(setup: MatchSetup, nowMs: number, lobby?: { joinHours: number }): MatchEnvelope {
  validateSetup(setup);
  const env: MatchEnvelope = { v: MATCH_VERSION, app: MATCH_APP, setup, state: newGame(setup.seed >>> 0, setup.toggles ?? {}), turnStartedAt: nowMs, turnNo: 0 };
  if (lobby && !setup.auto) env.lobby = { openedAt: nowMs, joinHours: lobby.joinHours > 0 ? lobby.joinHours : 24 };
  return env;
}

/** End of the join window (epoch ms). Nothing happens when it passes: the host decides. */
export const lobbyDeadline = (l: Lobby): number => l.openedAt + l.joinHours * 3_600_000;

/** Every seat has a joined player, so the game can start by itself. */
export const lobbyFull = (joined: boolean[], setup: MatchSetup): boolean => setup.groups.every((_, i) => !!joined[i]);

/** Leaves the lobby: play begins now. Seats nobody joined are played by bots (or by their player once they arrive). */
export function startLobby(env: MatchEnvelope, nowMs: number): MatchEnvelope {
  const { lobby: _gone, ...rest } = env;
  return { ...rest, turnStartedAt: nowMs, turnNo: env.turnNo + 1 };
}

function validateSetup(s: MatchSetup) {
  if (!s || !Array.isArray(s.groups) || s.groups.length < 1 || s.groups.length > 5) throw new MatchError("Bad match setup.");
  const seen = new Set<string>();
  for (const g of s.groups) for (const p of g) { if (!POWERS.includes(p) || seen.has(p)) throw new MatchError("Bad match setup."); seen.add(p); }
  if (seen.size !== POWERS.length) throw new MatchError("Every power needs a player.");
  if (!(s.turnHours > 0 && s.turnHours <= 24 * 14)) throw new MatchError("Bad turn limit.");
}

/** Game Center's cap is 512 KB (`matchDataMaximumSize`); the Swift side compresses this JSON before saving. */
export const encodeMatch = (env: MatchEnvelope): string => JSON.stringify(env);

export function decodeMatch(json: string): MatchEnvelope {
  let env: MatchEnvelope;
  try { env = JSON.parse(json); } catch { throw new MatchError("This match's data could not be read."); }
  if (!env || env.app !== MATCH_APP) throw new MatchError("This match's data could not be read.");
  if (env.v !== MATCH_VERSION) throw new MatchError("This match was made by a different version of Iron Tide. Update the app.");
  if (!env.state || typeof env.turnStartedAt !== "number") throw new MatchError("This match's data could not be read.");
  validateSetup(env.setup);
  return env;
}

/** Index of the participant (group) that plays `power`. */
export const ownerIndex = (setup: MatchSetup, power: PowerId): number => setup.groups.findIndex((g) => g.includes(power));

export type Role = "human" | "remote" | "bot";

/**
 * How this device treats each power. `me` is this device's participant index, `joined[i]` says participant i has a
 * player in the match, and `holdsTurn` says Game Center currently gives this device the turn (only then may it write,
 * so only then may it run bots). A seat nobody has joined yet is played by a bot until its player arrives.
 */
export function roles(setup: MatchSetup, me: number, joined: boolean[], holdsTurn: boolean, inLobby = false): Record<PowerId, Role> {
  const out = {} as Record<PowerId, Role>;
  for (const p of POWERS) {
    const o = ownerIndex(setup, p);
    if (inLobby) { out[p] = "remote"; continue; } // nobody plays, and no bot moves, before the game starts
    out[p] = o === me ? "human" : joined[o] ? "remote" : holdsTurn && !setup.auto ? "bot" : "remote";
  }
  return out;
}

export type Handoff = { over: true } | { over: false; to: number };

/** After a move: null while this device keeps playing, otherwise where Game Center should pass the turn. */
export function handoff(setup: MatchSetup, state: GameState, me: number, joined: boolean[]): Handoff | null {
  if (state.winner) return { over: true };
  const o = ownerIndex(setup, state.active);
  if (o === me || (!joined[o] && !setup.auto)) return null;
  return { over: false, to: o };
}

export const softDeadline = (env: MatchEnvelope): number => env.turnStartedAt + env.setup.turnHours * 3_600_000;

/**
 * When to remind the player: 12, 6 and 1 hour before the soft deadline. Reminders that would fall before the turn
 * began (a 6 hour limit has no 12 hour reminder) or have already passed are left out.
 */
export function reminderTimes(env: MatchEnvelope, nowMs: number): number[] {
  const end = softDeadline(env);
  return MATCH_REMINDER_HOURS.filter((h) => h < env.setup.turnHours)
    .map((h) => end - h * 3_600_000)
    .filter((t) => t > nowMs);
}

/** Short text Game Center shows with the turn ("Germany, round 3."). The Swift side adds the deadline in local time. */
export const turnSummary = (env: MatchEnvelope): string => `${RULES.factions[env.state.active].name}, round ${env.state.round}`;
