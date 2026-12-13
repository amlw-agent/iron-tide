import { apply } from "./engine";
import { EngineError } from "./types";
import { RULES } from "./data";
import type { Action, GameState, Phase, Unit } from "./types";

/** Orders a player can plan and later cancel one by one. Fights and research roll dice and can never be taken back. */
const PLANNED = new Set<Action["type"]>(["move", "deploy", "ukShip", "buildFacility", "repair", "bombardTarget", "lossOrder"]);

export interface PlannedOrder {
  /** Position in the undo stack (pass to cancelOrder). */
  index: number;
  act: Action;
  /** The units the order moves or places, as they stood before it ran. */
  units: Unit[];
}

/** An action log is replayable only when it lines up one-to-one with the undo stack. */
export const canCancelOrders = (history: GameState[], acts: Action[]): boolean => acts.length === history.length;

/** The cancellable orders of the current phase, oldest first. */
export function plannedOrders(history: GameState[], acts: Action[], phase: Phase): PlannedOrder[] {
  if (!canCancelOrders(history, acts)) return [];
  const out: PlannedOrder[] = [];
  acts.forEach((act, index) => {
    const before = history[index]!;
    if (!PLANNED.has(act.type) || before.phase !== phase) return;
    const ids = act.type === "move" ? act.unitIds : act.type === "ukShip" ? [act.unitId] : act.type === "bombardTarget" ? [act.shipId] : [];
    out.push({ index, act, units: ids.map((id) => before.units.find((u) => u.id === id)).filter(Boolean) as Unit[] });
  });
  return out;
}

export interface CancelResult {
  game: GameState;
  history: GameState[];
  acts: Action[];
  /** Later orders that no longer made sense without the cancelled one and were cancelled with it (original order). */
  dropped: Action[];
}

/**
 * Cancel the order at `index` by replaying every later order from the position before it.
 * A later order the engine now refuses (cargo loaded onto a transport that never moved, a fighter
 * landing on a carrier that stayed home, ...) is cancelled with it and reported in `dropped`.
 * Throws EngineError when `index` is not a cancellable order of the current phase.
 */
export function cancelOrder(game: GameState, history: GameState[], acts: Action[], index: number): CancelResult {
  const act = acts[index];
  if (!canCancelOrders(history, acts) || !act || !PLANNED.has(act.type) || history[index]!.phase !== game.phase)
    throw new EngineError("That order can't be cancelled");
  let g = history[index]!;
  const hist = history.slice(0, index), kept = acts.slice(0, index), dropped: Action[] = [];
  for (let j = index + 1; j < acts.length; j++) {
    const a = acts[j]!;
    try {
      const next = apply(g, a);
      hist.push(g); kept.push(a); g = next;
    } catch { dropped.push(a); }
  }
  // chat is not part of the replay; keep the live conversation.
  return { game: { ...g, chat: game.chat }, history: hist, acts: kept, dropped };
}

const LABEL: Record<string, string> = { aa_gun: "AA gun" };
const label = (t: string) => LABEL[t] ?? t[0]!.toUpperCase() + t.slice(1).replace("_", " ");
const place = (id: string) => RULES.regions[id]?.name ?? id.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const tally = (us: { type: string }[]) => { const c = new Map<string, number>(); for (const u of us) c.set(u.type, (c.get(u.type) ?? 0) + 1); return [...c].map(([t, n]) => `${n} ${label(t)}`).join(", "); };

/** One line of text and a sub-line for a planned order, shared by the web panel and the iOS bridge. */
export function describeOrder(o: PlannedOrder): { text: string; sub: string } {
  const a = o.act;
  switch (a.type) {
    case "move": return { text: tally(o.units) || "Units", sub: `${place(o.units[0]?.loc ?? "")} → ${place(a.to)}` };
    case "deploy": return { text: `Deploy ${label(a.unit)}`, sub: place(a.sea ?? a.at) };
    case "ukShip": return { text: tally(o.units) || "Ship", sub: `UK fleet → ${place(a.to)}` };
    case "buildFacility": return { text: "Build facility", sub: place(a.at) };
    case "repair": return { text: `Repair ${a.points}`, sub: place(a.at) };
    case "bombardTarget": return { text: `Bombard with ${tally(o.units) || "ship"}`, sub: place(a.loc) };
    case "lossOrder": return { text: "Loss order", sub: place(a.loc) };
    default: return { text: a.type, sub: "" };
  }
}

/** Plain-language summary of orders that were cancelled along with the one the player chose. */
export function droppedSummary(game: GameState, dropped: Action[]): string {
  if (!dropped.length) return "";
  const names = dropped.map((a) => describeOrder({ index: -1, act: a, units: (a.type === "move" ? a.unitIds : []).map((id) => game.units.find((u) => u.id === id)).filter(Boolean) as Unit[] }));
  return `Also cancelled ${dropped.length === 1 ? "a dependent order" : `${dropped.length} dependent orders`}: ${names.map((n) => `${n.text} (${n.sub})`).join("; ")}.`;
}
