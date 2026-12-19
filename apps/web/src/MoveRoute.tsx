// A complete move without the map: step through territories with units to move (or pick any place from a list),
// pick units with the territory card's buttons, then choose a destination from "Move to:". Choosing a row does exactly
// what a map click on that place does (App's onPick), so attacks open the same attack card with its odds.
// Spoken confirmations go through the live region (a11y/announce.tsx). iOS twin: MoveRouteView in MoveRoute.swift.
import { useEffect, useId, useMemo, useRef } from "react";
import type { GameState, Unit } from "@game/engine";
import type { Session } from "./store";
import { announce } from "./a11y/announce";
import { allPlaces, attackOdds, destinationLabel, destinations, movableStops, orderAnnouncement, placeName, stepStop, territoryLabel, unitSummary } from "./routeData";
import "./a11y/a11y.css";

/** Keyboard (not pointer) focus is inside `el`: the phone sheet then stays open while units are picked. */
export function keyboardInside(el: Element | null | undefined): boolean {
  const a = document.activeElement;
  return !!el && !!a && el.contains(a) && a.matches(":focus-visible");
}

interface RouteProps {
  game: GameState; session: Session; picked: Unit[]; selected: string | null; targets: Set<string>; uk: boolean;
  plan: string | null; boardAsk: string | null;
  /** Select a place to see and pick its units (never a move): like tapping a place with nothing picked. */
  onSelect: (id: string) => void;
  /** The same as a map click on `id` with the units picked. */
  onChoose: (id: string) => void;
}

export function MoveRoute({ game, session, picked, selected, targets, uk, plan, boardAsk, onSelect, onChoose }: RouteProps) {
  const head = useId(), listId = useId();
  const stops = useMemo(() => movableStops(game), [game]);
  const places = useMemo(() => allPlaces().map((id) => [id, territoryLabel(game, id)] as const), [game]);
  const next = useRef<HTMLButtonElement>(null);
  const pos = selected ? stops.indexOf(selected) : -1;
  const go = (back: boolean) => {
    const id = stepStop(stops, selected, back); if (!id) return;
    onSelect(id);
    announce(territoryLabel(game, id));
  };

  // Spoken confirmations: what was picked, and each order as it is given (from the map or from this list)
  const acts = session.acts ?? [];
  const lastActs = useRef(acts.length), lastPick = useRef(picked.map((u) => u.id).join());
  useEffect(() => {
    const ids = picked.map((u) => u.id).join();
    if (acts.length > lastActs.current) {
      const said = orderAnnouncement(session.history, acts, game);
      // the chosen row (or the attack card's Confirm) has gone: carry on from Next, unless the player is on the map
      const at = document.activeElement;
      if (said) { announce(said); if (!at || at === document.body || keyboardInside(document.querySelector(".panel"))) next.current?.focus(); }
    } else if (ids !== lastPick.current) announce(picked.length ? `${unitSummary(picked)} picked` : "Nothing picked");
    lastActs.current = acts.length; lastPick.current = ids;
  }, [acts.length, picked]); // eslint-disable-line react-hooks/exhaustive-deps

  // The attack card or the transport question takes focus when it opens from this list
  const fromList = useRef(false);
  useEffect(() => {
    if (!fromList.current) return;
    fromList.current = false;
    const card = plan ? document.querySelector<HTMLElement>(".panel .plan h3") : boardAsk ? document.querySelector<HTMLElement>(".panel .autoload h4") : null;
    if (card) { card.tabIndex = -1; card.focus(); announce(plan ? `Plan attack on ${placeName(plan)}. Check the odds, then Confirm attack or Cancel.` : "Choose the transport to load onto."); }
  }, [plan, boardAsk]);
  // Closing the attack card without an order (Cancel) brings focus back to the destination list
  const hadPlan = useRef<string | null>(null);
  useEffect(() => {
    const was = hadPlan.current; hadPlan.current = plan;
    if (was && !plan && picked.length && acts.length === lastActs.current) document.getElementById(listId)?.querySelector<HTMLElement>("button")?.focus();
  }, [plan]); // eslint-disable-line react-hooks/exhaustive-deps

  return <section className="route" aria-labelledby={head} onKeyDown={(e) => { if (e.key === "Escape" && picked.length) { e.stopPropagation(); onSelect(selected ?? picked[0]!.loc); } }}>
    <h4 id={head}>Units to move <small>{stops.length ? (pos >= 0 ? `${pos + 1} of ${stops.length}` : `${stops.length} places`) : "none left"}</small></h4>
    <div className="routenav">
      <button type="button" onClick={() => go(true)} disabled={!stops.length} aria-label="Previous territory with units to move">‹ Previous</button>
      <button type="button" ref={next} onClick={() => go(false)} disabled={!stops.length} aria-label="Next territory with units to move">Next ›</button>
      <label className="routepick"><span className="sr-only">Any territory or sea zone</span>
        <select value={selected ?? ""} onChange={(e) => { if (e.target.value) onSelect(e.target.value); }} title="Show any territory or sea zone">
          <option value="">Find a territory…</option>
          {places.map(([id, l]) => <option key={id} value={id}>{l}</option>)}
        </select>
      </label>
    </div>
    {picked.length > 0 && <DestinationList id={listId} game={game} picked={picked} targets={targets} uk={uk} onChoose={(id) => { fromList.current = true; onChoose(id); }} />}
  </section>;
}

/** "Move to:" — every legal destination of the picked units, attacks marked, with a quick odds estimate. */
export function DestinationList({ id, game, picked, targets, uk = false, onChoose, compact }: { id?: string; game: GameState; picked: Unit[]; targets: Set<string>; uk?: boolean; onChoose: (id: string) => void; compact?: boolean }) {
  const head = useId();
  const list = useMemo(() => destinations(game, picked, targets, uk), [game, picked, targets, uk]);
  // a quick estimate for up to eight attacks (the attack card runs the full simulation once one is chosen)
  const odds = useMemo(() => new Map(list.filter((d) => d.attack && !d.raid).slice(0, 8).map((d) => [d.id, attackOdds(game, picked, d.id)])), [list]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!list.length) return <p className="note" role="status">These units can't move anywhere from here.</p>;
  const body = <ul id={id} className="destlist" aria-labelledby={head}>
    {list.map((d) => {
      const o = odds.get(d.id);
      return <li key={d.id}><button type="button" data-id={d.id} data-attack={d.attack || undefined} className={d.attack ? "attack" : ""} onClick={() => onChoose(d.id)} aria-label={destinationLabel(d, o)}>
        <span className="dn">{d.attack ? <b aria-hidden>{d.raid && !d.defenders ? "✈" : "⚔"} </b> : null}{d.name}</span>
        <small aria-hidden>{[d.defenders || null, o != null ? `≈${Math.round(o * 100)}% win` : null, d.cost ? `move ${d.cost}` : null].filter(Boolean).join(" · ")}</small>
      </button></li>;
    })}
  </ul>;
  if (compact) return <details className="destwrap compact"><summary id={head}>Move to… ({list.length})</summary>{body}</details>;
  return <div className="destwrap"><h5 id={head}>Move to: <small>{list.length} place{list.length === 1 ? "" : "s"}{list.some((d) => d.attack) ? `, ${list.filter((d) => d.attack).length} attack${list.filter((d) => d.attack).length === 1 ? "" : "s"}` : ""}</small></h5>{body}</div>;
}
