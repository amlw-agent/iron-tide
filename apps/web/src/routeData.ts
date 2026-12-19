// The keyboard and screen-reader move route: plain data built only from engine queries (no rules here).
// The map stays pointer-first; this gives every territory a spoken name and every legal destination a list row.
// iOS twin: MoveRoute.swift (VoiceOver rotor-free list in the panel), same wording.
import {
  RULES, SEA_NAMES, POWERS, apply, def, canRaid, groupTargets, hostileAt, isAttackMove, isSea, moveTargets, moversFor, plannedOrders, powerTeam, simulateBattle,
  type Action, type GameState, type PowerId, type Unit, type UnitType,
} from "@game/engine";

export const placeName = (id: string) => RULES.regions[id]?.name ?? SEA_NAMES[id] ?? id.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());

const NAMES: Record<UnitType, [string, string]> = {
  infantry: ["infantry", "infantry"], artillery: ["artillery", "artillery"], tank: ["tank", "tanks"], aa_gun: ["anti air gun", "anti air guns"],
  mobile_aa_gun: ["mobile anti air gun", "mobile anti air guns"], fighter: ["fighter", "fighters"], bomber: ["bomber", "bombers"],
  transport: ["transport", "transports"], submarine: ["submarine", "submarines"], destroyer: ["destroyer", "destroyers"],
  cruiser: ["cruiser", "cruisers"], carrier: ["carrier", "carriers"], battleship: ["battleship", "battleships"],
};
const ORDER = Object.keys(NAMES) as UnitType[];
/** "3 infantry, 1 tank" (in the panel's unit order). */
export function unitSummary(units: readonly Pick<Unit, "type">[]): string {
  const n = new Map<UnitType, number>();
  for (const u of units) n.set(u.type, (n.get(u.type) ?? 0) + 1);
  return ORDER.filter((t) => n.get(t)).map((t) => `${n.get(t)} ${NAMES[t][n.get(t) === 1 ? 0 : 1]}`).join(", ");
}

const powerName = (p: PowerId | "N") => (p === "N" ? "Neutral" : RULES.factions[p].name);
/** Units a player can see at a place (enemy submarines that dived stay hidden, as on the map). */
const seen = (game: GameState, loc: string) => game.units.filter((u) => u.loc === loc && !(u.submerged && powerTeam(u.owner as PowerId) !== powerTeam(game.active)));

/** The spoken name of a territory or sea zone: "Russian Far East, Russia, 3 infantry" (then other powers' units, or "no units"). */
export function territoryLabel(game: GameState, id: string): string {
  const owner = isSea(id) ? "sea zone" : powerName((game.owners[id] ?? "N") as PowerId | "N");
  const here = seen(game, id);
  const parts = [placeName(id), owner];
  const mine = here.filter((u) => u.owner === game.active);
  if (mine.length) parts.push(unitSummary(mine));
  for (const p of [...POWERS, "N" as const]) {
    if (p === game.active) continue;
    const theirs = here.filter((u) => u.owner === p);
    if (theirs.length) parts.push(`${powerName(p)}: ${unitSummary(theirs)}`);
  }
  if (!here.length) parts.push("no units");
  return parts.join(", ");
}

/** May this unit be picked to move now (the same test as the move tray)? */
export const canPick = (game: GameState, u: Unit) =>
  u.owner === game.active && (u.moves > 0 || (!!u.loadedOn && def(u.type).dom === "land")) && !(u.loadedOn && def(u.type).dom !== "land");

/** Places holding units the active power can still move, in alphabetical order (the Next / Previous route). */
export function movableStops(game: GameState): string[] {
  const at = new Set(game.units.filter((u) => canPick(game, u)).map((u) => u.loc));
  return [...at].sort((a, b) => placeName(a).localeCompare(placeName(b)));
}

/** Every territory and sea zone, alphabetical: the full chooser. */
export function allPlaces(): string[] {
  return [...Object.keys(RULES.regions), ...RULES.seaZones].sort((a, b) => placeName(a).localeCompare(placeName(b)));
}

/** The next stop after `from` (wrapping), or the previous one with `back`. When `from` is not a stop, the first (or last). */
export function stepStop(stops: readonly string[], from: string | null, back = false): string | null {
  if (!stops.length) return null;
  const i = from ? stops.indexOf(from) : -1;
  if (i < 0) return back ? stops[stops.length - 1]! : stops[0]!;
  return stops[(i + (back ? stops.length - 1 : 1)) % stops.length]!;
}

export interface Destination {
  id: string;
  name: string;
  /** Choosing it opens the attack card (a fight, or a bombing raid) instead of moving at once. */
  attack: boolean;
  raid: boolean;
  /** Movement the farthest-travelling unit spends. */
  cost: number;
  /** Who is there to fight, e.g. "Japan: 2 infantry". */
  defenders: string;
}

/** Where the picked units can go, from the engine's own targets (the same set the map highlights). Attacks first, then by name. */
export function destinations(game: GameState, picked: Unit[], targets: Set<string> = groupTargets(game, picked), uk = false): Destination[] {
  const team = powerTeam(game.active);
  const out = [...targets].map((id) => {
    const movers = uk ? picked : moversFor(game, picked, id);
    const raid = !uk && game.phase === "combat_move" && canRaid(game, movers, id);
    const attack = !uk && (isAttackMove(game, movers, id) || raid);
    let cost = 0;
    if (!uk) for (const u of movers) cost = Math.max(cost, moveTargets(game, u).get(id)?.cost ?? 0);
    const foes = hostileAt(game, id, team);
    const defenders = [...new Set(foes.map((u) => u.owner))].map((p) => `${powerName(p as PowerId | "N")}: ${unitSummary(foes.filter((u) => u.owner === p))}`).join("; ");
    return { id, name: placeName(id), attack, raid, cost, defenders };
  });
  return out.sort((a, b) => Number(b.attack) - Number(a.attack) || a.name.localeCompare(b.name));
}

/** The attacker's chance to win if the picked units attack `to` now (the same simulation as the attack card, fewer trials). */
export function attackOdds(game: GameState, picked: Unit[], to: string, trials = 80): number | null {
  try {
    const movers = moversFor(game, picked, to);
    return simulateBattle(apply(game, { type: "move", unitIds: movers.map((u) => u.id), to }), to, trials).win;
  } catch { return null; }
}

/** What a destination row says: "Attack Manchuria, Japan: 2 infantry, about 64% to win, 2 movement". */
export function destinationLabel(d: Destination, odds?: number | null): string {
  const verb = d.raid ? (d.defenders ? "Attack or bomb" : "Bombing raid on") : d.attack ? "Attack" : "Move to";
  return [`${verb} ${d.name}`, d.defenders || null, odds != null ? `about ${Math.round(odds * 100)}% to win` : null, d.cost ? `${d.cost} movement` : null].filter(Boolean).join(", ");
}

/** The spoken confirmation of the newest order, or null when the newest action is not a move order. */
export function orderAnnouncement(history: GameState[], acts: Action[], game: GameState): string | null {
  const a = acts[acts.length - 1];
  if (!a || (a.type !== "move" && a.type !== "ukShip")) return null;
  const to = a.type === "move" ? a.to : a.to;
  const o = plannedOrders(history, acts, game.phase, game).find((x) => x.index === acts.length - 1);
  const what = o ? unitSummary(o.units) : "";
  if (a.type === "move" && a.raid) return `Bombing raid on ${placeName(to)} queued`;
  if (o?.attack || o?.assault) return `Attack on ${placeName(to)} queued${what ? ` with ${what}` : ""}`;
  return `Moved ${what ? what + " " : ""}to ${placeName(to)}`;
}
