import { apply, simulateBattle } from "./engine";
import { EngineError } from "./types";
import { RULES, SEA_NAMES, isSea, coastRegions, regionCoast } from "./data";
import { landsAfterSeaBattle, cargoFits, cargoOf, carrierCap, def, hostileAt, isShellShip, powerTeam, reachable, regionTeam, unitById, unitTeam } from "./query";
import type { Action, GameState, Phase, PowerId, Team, Unit } from "./types";

/** Orders a player can plan and later cancel one by one. Fights and research roll dice and can never be taken back. */
const PLANNED = new Set<Action["type"]>(["move", "deploy", "ukShip", "buildFacility", "repair", "bombardTarget", "lossOrder"]);

/** The part an order plays in one transport's trip: take troops aboard, sail, or put them ashore. */
export type ChainRole = "load" | "sail" | "unload";
export interface PlannedOrder {
  /** Position in the undo stack (pass to cancelOrder). */
  index: number;
  act: Action;
  /** The units the order moves or places, as they stood before it ran. */
  units: Unit[];
  /** Set when the order belongs to a transport's trip (load, sail, unload); all such orders of one transport form one chain. */
  chain?: { transportId: string; role: ChainRole };
  /** For a transport chain: the transport's cargo before a sail, or the landing target is hostile (unload = assault). */
  assault?: boolean;
  /** Troops aboard when a transport sails. */
  aboard?: number;
  /** An unload declared beside enemy ships: it goes ahead only if the sea battle is won first. */
  seaFirst?: boolean;
  /** A plain move into a hostile territory or sea zone: the zone it attacks (orders sharing it can be cancelled together). */
  attack?: string;
}

/** An action log is replayable only when it lines up one-to-one with the undo stack. */
export const canCancelOrders = (history: GameState[], acts: Action[]): boolean => acts.length === history.length;

/** The cancellable orders of the current phase, oldest first. */
export function plannedOrders(history: GameState[], acts: Action[], phase: Phase, current?: GameState): PlannedOrder[] {
  if (!canCancelOrders(history, acts)) return [];
  const out: PlannedOrder[] = [];
  acts.forEach((act, index) => {
    const before = history[index]!;
    if (!PLANNED.has(act.type) || before.phase !== phase) return;
    const ids = act.type === "move" ? act.unitIds : act.type === "ukShip" ? [act.unitId] : act.type === "bombardTarget" ? [act.shipId] : [];
    const units = ids.map((id) => before.units.find((u) => u.id === id)).filter(Boolean) as Unit[];
    const o: PlannedOrder = { index, act, units };
    if (act.type === "move") Object.assign(o, chainOf(before, history[index + 1] ?? current, act, units));
    if (act.type === "move" && !act.raid && !o.chain && units[0] && !(!isSea(act.to) && units.every(isShellShip)) && hostileAt(before, act.to, unitTeam(units[0]) as Team).length) o.attack = act.to;
    if (o.chain?.role === "unload" && landsAfterSeaBattle(before, units)) o.seaFirst = true;
    out.push(o);
  });
  return out;
}

/** Which transport trip, if any, a move belongs to. `after` is the state the move produced. */
function chainOf(before: GameState, after: GameState | undefined, act: Extract<Action, { type: "move" }>, units: Unit[]): Partial<PlannedOrder> {
  const first = units[0];
  if (!first) return {};
  if (first.type === "transport") return { chain: { transportId: first.id, role: "sail" }, aboard: cargoOf(before, first.id).length };
  if (def(first.type).dom !== "land") return {};
  if (first.loadedOn) {
    const team = unitTeam(first) as Team;
    return { chain: { transportId: first.loadedOn, role: "unload" }, assault: hostileAt(before, act.to, team).length > 0 || (regionTeam(before, act.to) as string) !== team };
  }
  if (isSea(act.to)) {
    const tid = after?.units.find((u) => u.id === first.id)?.loadedOn;
    if (tid) return { chain: { transportId: tid, role: "load" } };
  }
  return {};
}

export interface OrderOdds { win: number; draw: number; lose: number }

/**
 * Win / draw / loss odds for each planned order that causes a battle, keyed by the order's `index`. Orders that only
 * reposition get no entry. Every order that moves into the same hostile territory shares one result: the odds of the
 * combined attack as it stands once all planned orders are in. Bombing raids fight no ground battle and are skipped.
 */
export function plannedOrderOdds(orders: PlannedOrder[], history: GameState[], current: GameState, trials = 150): Map<number, OrderOdds> {
  const out = new Map<number, OrderOdds>(), byPlace = new Map<string, OrderOdds | null>();
  for (const o of orders) {
    const a = o.act, first = o.units[0], before = history[o.index];
    if (a.type !== "move" || a.raid || !first || !before) continue;
    if (o.chain?.role === "load") continue;
    if (!isSea(a.to) && o.units.length && o.units.every(isShellShip)) continue; // shelling starts no battle
    if (!hostileAt(before, a.to, unitTeam(first) as Team).length) continue;
    if (!byPlace.has(a.to)) {
      let r: OrderOdds | null = null;
      try { const s = simulateBattle({ ...current, diary: [], history: [], log: [], chat: [] } as GameState, a.to, trials); r = { win: s.win, draw: s.draw, lose: s.lose }; } catch { r = null; }
      byPlace.set(a.to, r);
    }
    const r = byPlace.get(a.to);
    if (r) out.set(o.index, r);
  }
  return out;
}

export interface OrderGroup {
  /** Set for a transport trip; plain orders sit alone with no transport id. */
  transportId?: string;
  title: string;
  orders: PlannedOrder[];
  /** Set when two or more plain orders attack the same zone: they sit together and can be cancelled as one assault. */
  attackOn?: string;
}

/**
 * Planned orders as the panels show them: all orders of one transport's trip together under one heading, in the order
 * they were given, placed where the trip's first order stood. Other orders stay as single rows.
 */
export function groupPlannedOrders(orders: PlannedOrder[]): OrderGroup[] {
  const out: OrderGroup[] = [], trips = new Map<string, OrderGroup>(), hits = new Map<string, OrderGroup>();
  const nAttack = new Map<string, number>();
  for (const o of orders) if (o.attack) nAttack.set(o.attack, (nAttack.get(o.attack) ?? 0) + 1);
  for (const o of orders) {
    const id = o.chain?.transportId;
    if (!id && o.attack && (nAttack.get(o.attack) ?? 0) > 1) {
      let g = hits.get(o.attack);
      if (!g) { g = { title: `Attack on ${place(o.attack)}`, orders: [], attackOn: o.attack }; hits.set(o.attack, g); out.push(g); }
      g.orders.push(o); continue;
    }
    if (!id) { out.push({ title: "", orders: [o] }); continue; }
    let g = trips.get(id);
    if (!g) { g = { transportId: id, title: "", orders: [] }; trips.set(id, g); out.push(g); }
    g.orders.push(o);
  }
  const n = [...trips.values()].length;
  [...trips.values()].forEach((g, i) => { g.title = n > 1 ? `Transport trip ${i + 1}` : "Transport trip"; });
  return out;
}

export interface CancelResult {
  game: GameState;
  history: GameState[];
  acts: Action[];
  /** Later orders that no longer made sense without the cancelled one and were cancelled with it (original order). */
  dropped: Action[];
  /** A load order was cancelled: the transport whose cargo the player should pick again. */
  returnTo?: string;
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
  const plan = plannedOrders(history, acts, game.phase, game), role = new Map(plan.map((o) => [o.index, o.chain] as const));
  const mine = role.get(index);
  // Orders of the same transport that only make sense because of the cancelled one.
  const gone = new Set<number>();
  const cut = (from: number, tid: string, roles: ChainRole[]) => {
    for (let j = from + 1; j < acts.length; j++) { const c = role.get(j); if (c && c.transportId === tid && roles.includes(c.role)) gone.add(j); }
  };
  // Without the load there is no cargo to sail or land; without a sail, everything the transport did after it is moot.
  if (mine?.role === "load") cut(index, mine.transportId, ["sail", "unload"]);
  else if (mine?.role === "sail") cut(index, mine.transportId, ["load", "sail", "unload"]);
  let g = history[index]!;
  const hist = history.slice(0, index), kept = acts.slice(0, index), dropped: Action[] = [];
  for (let j = index + 1; j < acts.length; j++) {
    const a = acts[j]!;
    if (gone.has(j)) { dropped.push(a); continue; }
    try {
      const next = apply(g, a);
      hist.push(g); kept.push(a); g = next;
    } catch {
      dropped.push(a);
      // A load that no longer works takes the rest of that trip with it.
      const c = role.get(j);
      if (c?.role === "load") cut(j, c.transportId, ["sail", "unload"]);
    }
  }
  // chat is not part of the replay; keep the live conversation.
  return { game: { ...g, chat: game.chat }, history: hist, acts: kept, dropped, returnTo: mine?.role === "load" ? mine.transportId : undefined };
}

/**
 * Cancel several planned orders at once (e.g. a whole assault on one zone). Orders that depended on them go too.
 * Goes from the latest down so the other indices stay valid.
 */
export function cancelOrders(game: GameState, history: GameState[], acts: Action[], indices: number[]): CancelResult {
  let cur: CancelResult = { game, history, acts, dropped: [] };
  for (const i of [...new Set(indices)].sort((a, b) => b - a)) {
    const r = cancelOrder(cur.game, cur.history, cur.acts, i);
    cur = { ...r, dropped: [...cur.dropped, ...r.dropped], returnTo: r.returnTo ?? cur.returnTo };
  }
  return cur;
}

const LABEL: Record<string, string> = { aa_gun: "Anti Air Gun", mobile_aa_gun: "Mobile Anti Air Gun" };
const label = (t: string) => LABEL[t] ?? t[0]!.toUpperCase() + t.slice(1).replace("_", " ");
const place = (id: string) => RULES.regions[id]?.name ?? SEA_NAMES[id] ?? id.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const tally = (us: { type: string }[]) => { const c = new Map<string, number>(); for (const u of us) c.set(u.type, (c.get(u.type) ?? 0) + 1); return [...c].map(([t, n]) => `${n} ${label(t)}`).join(", "); };

/**
 * Stack key for the territory panels. Units with the same key share one row with a +/- counter. A transport or carrier
 * that has troops or planes aboard gets a row of its own (keyed by id), so each loaded ship can be picked and sent
 * separately; empty identical ships still group.
 */
export function stackKey(game: GameState, u: Unit): string {
  const base = `${u.owner}|${u.type}|${u.loadedOn ? "L" : ""}${u.landPlan ?? ""}|${u.moves}|${u.dmg}`;
  return (u.type === "transport" || u.type === "carrier") && cargoOf(game, u.id).length ? `${base}|${u.id}` : base;
}

/** What a transport or carrier carries, e.g. "1 Infantry, 1 Artillery"; "" when empty or not a carrier. */
export function cargoText(game: GameState, u: Unit): string {
  return u.type === "transport" || u.type === "carrier" ? tally(cargoOf(game, u.id)) : "";
}

/** One line of text and a sub-line for a planned order, shared by the web panel and the iOS bridge. */
export function describeOrder(o: PlannedOrder): { text: string; sub: string } {
  const a = o.act;
  switch (a.type) {
    case "move": {
      const route = `${place(o.units[0]?.loc ?? "")} → ${place(a.to)}`;
      if (!isSea(a.to) && o.units.length && o.units.every(isShellShip)) return { text: `Shell ${place(a.to)} with ${tally(o.units)}`, sub: `from ${place(o.units[0]?.loc ?? "")}, in a landing only` };
      if (o.chain?.role === "load") return { text: `Load ${tally(o.units)}`, sub: `from ${place(o.units[0]?.loc ?? "")}` };
      if (o.chain?.role === "sail") return { text: o.aboard ? `Sail with ${o.aboard} aboard` : "Sail empty", sub: route };
      if (o.chain?.role === "unload") return { text: `${o.assault ? "Land (assault)" : "Land"} ${tally(o.units)}`, sub: `onto ${place(a.to)}${o.seaFirst ? ", after the sea battle is won" : ""}` };
      return { text: tally(o.units) || "Units", sub: route };
    }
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


// ---- Auto-load: fill a transport from the territory beside it -------------------------------------------------------

export interface AutoLoadOption {
  transportId: string;
  /** Unique within one transport's options. */
  id: string;
  /** The first territory the troops come from (the free one). */
  from: string;
  /** Where the troops come from, e.g. "Taiwan" or "Taiwan + Japan". */
  fromName: string;
  /** One entry per territory, in loading order. */
  parts: { from: string; fromName: string; unitIds: string[] }[];
  unitIds: string[];
  /** e.g. "2 Infantry", or "1 Infantry from Taiwan + 1 Artillery from Japan" when it calls at two shores. */
  text: string;
  /** Movement the transport spends: 1 for each shore after the first. */
  cost: number;
}

const FILL_ORDER = ["infantry", "artillery", "tank"];
/** Default loads, best first: infantry + artillery, infantry + tank, then two infantry. */
const FILL_PAIRS: string[][] = [["infantry", "artillery"], ["infantry", "tank"], ["infantry", "infantry"]];

/** The default cargo for a transport with `room` free slots, taken from `pool`. */
export function pickAutoLoad(pool: Unit[], room: number, aboard: string[] = []): Unit[] {
  const left = [...pool];
  const take = (type: string) => { const i = left.findIndex((u) => u.type === type); return i < 0 ? null : left.splice(i, 1)[0]!; };
  const out: Unit[] = [];
  for (const pair of FILL_PAIRS) {
    if (pair.length > room || !cargoFits(aboard, pair)) continue;
    const have = new Map<string, number>();
    for (const t of pair) have.set(t, (have.get(t) ?? 0) + 1);
    if ([...have].every(([t, n]) => left.filter((u) => u.type === t).length >= n)) { for (const t of pair) out.push(take(t)!); break; }
  }
  // spare room (a bigger hull) or only one kind on hand: top up in the same order
  for (const t of FILL_ORDER) while (out.length < room && cargoFits(aboard, [...out.map((x) => x.type), t])) { const u = take(t); if (!u) break; out.push(u); }
  return out;
}

/**
 * Every legal way to fill a transport from land beside its sea zone: each territory alone (free), plus mixes of two
 * territories, which cost the transport 1 movement (each shore after the first). Empty when it can't be loaded now.
 * Loading in later sea zones along the path is not offered here; do that by hand after sailing.
 */
export function autoLoadOptions(game: GameState, transportId: string): AutoLoadOption[] {
  const tr = unitById(game, transportId);
  if (!tr || tr.type !== "transport" || tr.owner !== game.active || !isSea(tr.loc) || tr.offloaded) return [];
  if (game.phase !== "combat_move" && game.phase !== "noncombat") return [];
  const aboard = cargoOf(game, tr.id).map((c) => c.type as string);
  const room = carrierCap(game, tr) - aboard.length;
  if (room <= 0) return [];
  const team = powerTeam(game.active as PowerId);
  if (hostileAt(game, tr.loc, team).length && game.phase !== "combat_move") return [];
  const done = tr.loadedFrom ?? [];
  const pools = new Map<string, Unit[]>();
  for (const r of coastRegions(tr.loc)) {
    if (regionTeam(game, r) !== team || hostileAt(game, r, team).length) continue;
    const pool = game.units.filter((u) => u.loc === r && !u.loadedOn && u.owner === game.active && FILL_ORDER.includes(u.type) && u.moves > 0 && reachable(game, u).has(tr.loc));
    if (pool.length) pools.set(r, pool);
  }
  const mk = (parts: { from: string; units: Unit[] }[]): AutoLoadOption => {
    const ps = parts.map((p) => ({ from: p.from, fromName: place(p.from), unitIds: p.units.map((u) => u.id) }));
    const fresh = ps.filter((p) => !done.includes(p.from)).length;
    return {
      transportId, id: ps.map((p) => p.from + ":" + p.unitIds.join(",")).join("|"), from: ps[0]!.from, fromName: ps.map((p) => p.fromName).join(" + "),
      parts: ps, unitIds: ps.flatMap((p) => p.unitIds),
      text: ps.length === 1 ? tally(parts[0]!.units) : parts.map((p) => `${tally(p.units)} from ${place(p.from)}`).join(" + "),
      cost: Math.max(0, fresh - (done.length ? 0 : 1)),
    };
  };
  const out: AutoLoadOption[] = [];
  const seen = new Set<string>();
  const add = (o: AutoLoadOption) => {
    // identical cargo from the same shores is one option, whichever units are named
    const k = o.parts.map((p) => p.from + ":" + tally(p.unitIds.map((id) => unitById(game, id)!))).join("|");
    if (seen.has(k) || (o.cost > 0 && tr.moves < o.cost)) return;
    seen.add(k); out.push(o);
  };
  const open = (r: string) => !done.length || done.includes(r) || tr.moves >= 1;
  for (const [r, pool] of pools) if (open(r)) add(mk([{ from: r, units: pickAutoLoad(pool, room, aboard) }]));
  if (room >= 2) {
    for (const [r1, p1] of pools) {
      if (!open(r1)) continue;
      for (const t1 of FILL_ORDER) {
        const first = p1.find((u) => u.type === t1);
        if (!first) continue;
        for (const [r2, p2] of pools) {
          if (r2 === r1) continue;
          const rest = pickAutoLoad(p2, room - 1, [...aboard, first.type]);
          if (!rest.length) continue;
          // every single-unit choice from the second shore too, e.g. infantry or artillery
          const choices = room === 2 ? FILL_ORDER.filter((t) => cargoFits(aboard, [first.type, t])).map((t) => p2.find((u) => u.type === t)).filter((u): u is Unit => !!u).map((u) => [u]) : [rest];
          for (const c of choices) add(mk([{ from: r1, units: [first] }, { from: r2, units: c }]));
        }
      }
    }
  }
  const rank = (o: AutoLoadOption) => { const ts = o.unitIds.map((id) => unitById(game, id)!.type); return ts.includes("artillery") ? 0 : ts.includes("tank") ? 1 : 2; };
  return out.sort((a, b) => a.cost - b.cost || rank(a) - rank(b) || b.unitIds.length - a.unitIds.length || a.fromName.localeCompare(b.fromName));
}

/** The orders that carry out an auto-load option: one move per territory, in loading order. */
export const autoLoadActions = (o: AutoLoadOption, game: GameState): Action[] =>
  o.parts.map((p) => ({ type: "move", unitIds: p.unitIds, to: unitById(game, o.transportId)!.loc, onto: o.transportId }));


// ---- Move arrows: what the map draws for the moves made this turn ------------------------------------------------------

export interface MoveLeg {
  from: string; to: string; n: number;
  /** How many of each unit type moved along this leg (shown when the number badge is tapped). */
  cargo: Record<string, number>;
  /** On a transport or carrier's own leg: the units riding aboard, by type. */
  aboard?: Record<string, number>;
}

/**
 * The legs to draw for the active power's moves. Units that crossed by transport are drawn as two legs, land to
 * transport and transport to land, instead of one land-to-land line. `startAt` gives where each unit stood when the
 * phase began (default: where it started the turn).
 */
export function moveLegs(game: GameState, startAt?: Map<string, string>): MoveLeg[] {
  const m = new Map<string, MoveLeg>();
  const add = (from: string, to: string, type: string) => {
    const k = `${from}>${to}`;
    const e = m.get(k) ?? { from, to, n: 0, cargo: {} as Record<string, number> };
    e.n++; e.cargo[type] = (e.cargo[type] ?? 0) + 1;
    m.set(k, e);
  };
  const mine = game.units.filter((u) => u.owner === game.active);
  for (const u of mine) {
    const origin = startAt?.get(u.id) ?? u.from;
    if (origin === u.loc) continue;
    const ferry = def(u.type).dom === "land" && !isSea(origin)
      ? (u.loadedOn ? mine.find((x) => x.id === u.loadedOn) : mine.find((x) => x.type === "transport" && x.landedAt === u.loc))
      : undefined;
    if (ferry && isSea(ferry.loc)) {
      const boardAt = isSea(ferry.from) && regionCoast(origin).includes(ferry.from) ? ferry.from : ferry.loc;
      add(origin, boardAt, u.type);
      if (!u.loadedOn) add(ferry.loc, u.loc, u.type);
      continue;
    }
    add(origin, u.loc, u.type);
    if (u.type === "transport" || u.type === "carrier") {
      const leg = m.get(`${origin}>${u.loc}`)!;
      for (const c of game.units) if (c.loadedOn === u.id) { leg.aboard ??= {}; leg.aboard[c.type] = (leg.aboard[c.type] ?? 0) + 1; }
    }
  }
  return [...m.values()];
}

/** What to ask a player who moves on from a phase without having done anything in it. */
export interface IdleAdvance { phase: Phase; title: string; body: string; confirm: string }

/**
 * The confirmation owed when the active power presses "next phase" having taken no action in the current one, else null.
 * Purely a UI aid for the web and iOS apps (so both agree): the engine itself still lets any phase be skipped, and bots never ask.
 * Combat and deploy never ask: battles are mandatory, and unplaced units get their own warning.
 * Purchase and combat-move read the game state itself (units bought, diary of this turn's moves), so they survive a reload and an undo.
 * Noncombat has to read the undo stack and its action log, which only line up one-to-one in a live session; when they don't, it stays quiet rather than guess.
 */
export function idleAdvance(game: GameState, history: GameState[], acts: Action[]): IdleAdvance | null {
  const p = game.active, phase = game.phase;
  const aligned = canCancelOrders(history, acts);
  const did = aligned && acts.some((a, i) => history[i]!.phase === phase && a.type !== "endPhase" && a.type !== "chat");
  const turnNotes = (kinds: string[]) => (game.diary ?? []).some((d) => d.round === game.round && d.power === p && kinds.includes(d.kind));
  switch (phase) {
    case "purchase":
      if (game.reserve[p].length || turnNotes(["industry"])) return null;
      return { phase, title: "Buy nothing this turn?", body: "You have not bought any units or touched a facility. Moving on means nothing will be deployed at the end of this turn.", confirm: "Skip purchase" };
    case "combat_move":
      if (turnNotes(["move", "raid"])) return null;
      return { phase, title: "Make no attacks or advances?", body: "You have not moved any units yet. Moving on means there will be no battles this turn.", confirm: "Skip to combat" };
    case "noncombat":
      if (!aligned || did) return null;
      return { phase, title: "Finish without any support moves?", body: "You have not moved any units in this phase. Moving on goes to deployment.", confirm: "Skip support moves" };
    default: return null;
  }
}
