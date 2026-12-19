import { useMemo, useState } from "react";
import { canLand, def, moveHint, plannedOrders, describeOrder, groupPlannedOrders, plannedOrderOdds, isSea, RULES, SEA_NAMES, unitById, type GameState, type Unit } from "@game/engine";
import type { Session } from "./store";
import { OddsTriple } from "./BattleCalc";

const NAME: Record<string, string> = { infantry: "Infantry", artillery: "Artillery", tank: "Tank", aa_gun: "Anti Air Gun", mobile_aa_gun: "Mobile Anti Air Gun", fighter: "Fighter", bomber: "Bomber", submarine: "Submarine", destroyer: "Destroyer", cruiser: "Cruiser", carrier: "Carrier", battleship: "Battleship", transport: "Transport" };
const nm = (id: string) => RULES.regions[id]?.name ?? SEA_NAMES[id] ?? id.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const sum = (us: { type: string }[]) => { const c = new Map<string, number>(); for (const u of us) c.set(u.type, (c.get(u.type) ?? 0) + 1); return [...c].map(([t, n]) => `${n} ${NAME[t] ?? t}`).join(", "); };

/** Aircraft of the active power that are not yet somewhere they can safely end the turn. */
export function unlandedAir(game: GameState): Unit[] {
  return game.units.filter((u) => u.owner === game.active && def(u.type).dom === "air" && !(u.loadedOn ? !!unitById(game, u.loadedOn) : canLand(game, u, u.loc)));
}

export function AircraftList({ game, onFocus }: { game: GameState; onFocus: (loc: string) => void }) {
  const air = game.units.filter((u) => u.owner === game.active && def(u.type).dom === "air");
  if (!air.length) return null;
  const bad = new Set(unlandedAir(game).map((u) => u.id));
  const byLoc = new Map<string, Unit[]>();
  for (const u of air) (byLoc.get(u.loc) ?? byLoc.set(u.loc, []).get(u.loc)!).push(u);
  const rows = [...byLoc.entries()].sort((a, b) => Number(b[1].some((u) => bad.has(u.id))) - Number(a[1].some((u) => bad.has(u.id))));
  const where = (loc: string) => (isSea(loc) ? (RULES.regions[loc] ? nm(loc) : loc.replace(/_/g, " ")) : nm(loc));
  return (
    <div className="aircraft">
      <h5>Aircraft {bad.size ? <span className="warn">· {bad.size} still to land</span> : <span className="okc">· all landed</span>}</h5>
      {rows.map(([loc, us]) => {
        const b = us.filter((u) => bad.has(u.id)), g = us.filter((u) => !bad.has(u.id));
        return (
          <button key={loc} className={`acrow ${b.length ? "bad" : "good"}`} onClick={() => onFocus(loc)}>
            <span className="ic">{b.length ? "⚠" : "✓"}</span>
            <span className="tx">{b.length ? `${sum(b)} must land` : `${sum(g)} landed`}<em>{where(loc)}{b.length ? ` · ${Math.max(...b.map((u) => u.moves))} move left` : ""}</em></span>
          </button>
        );
      })}
    </div>
  );
}

/** This phase's planned orders (moves, deployments, facilities, bombardments), each cancellable. A transport's load, sail and unload orders sit together as one trip. */
export function MoveList({ session, game, cancelAt, undo }: { session: Session; game: GameState; cancelAt?: (i: number | number[]) => boolean; undo: () => void }) {
  const items = plannedOrders(session.history, session.acts ?? [], game.phase, game);
  // Odds of the combined attack on each territory; simulating is costly, so only when the orders change.
  const odds = useMemo(() => plannedOrderOdds(items, session.history, game), [session.history, session.acts, game.phase]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!items.length) return null;
  const row = (o: (typeof items)[number], step?: number) => {
    const d = describeOrder(o), od = odds.get(o.index);
    return (
      <div key={o.index} className={`mrow${o.chain ? ` trip ${o.chain.role}` : ""}`}>
        {step ? <b className="stepno" aria-hidden>{step}</b> : null}
        <span className="tx">{d.text}<em>{d.sub}</em></span>
        {cancelAt && <button aria-label={`Cancel: ${d.text}, ${d.sub}`} title={o.chain?.role === "load" ? "Cancel this load (later steps of this trip are cancelled too)" : "Cancel this order"} onClick={() => cancelAt(o.index)}>×</button>}
        {od && <div className="orderodds"><OddsTriple win={od.win} draw={od.draw} lose={od.lose} /></div>}
      </div>
    );
  };
  return (
    <div className="movelist">
      <h5>Planned orders <button className="undo1" onClick={undo}>↶ Undo last</button></h5>
      {groupPlannedOrders(items).map((g, i) => g.attackOn ? (
        <div key={"a" + g.attackOn} className="tripbox assaultbox" role="group" aria-label={g.title}>
          <div className="triphead">⚔ {g.title}<small>{g.orders.length} orders</small>
            {cancelAt && <button className="cancelall" onClick={() => cancelAt(g.orders.map((o) => o.index))}>Cancel all {g.orders.length} attack orders</button>}
          </div>
          {g.orders.map((o) => row(o))}
        </div>
      ) : g.transportId ? (
        <div key={g.transportId} className="tripbox" role="group" aria-label={g.title}>
          <div className="triphead">⚓ {g.title}<small>Cancelling a step cancels the steps after it</small></div>
          {g.orders.map((o, k) => row(o, k + 1))}
        </div>
      ) : row(g.orders[0]!))}
    </div>
  );
}

/**
 * An advance button while the last advance is on its way to the server (remote `advancing`): it stays focusable and
 * clickable (presses are ignored by the online client), says it is busy, and the header's live region says
 * "Waiting for server…". iOS: `advanceBusy` in PanelView.swift.
 */
export const busyAttrs = (busy?: boolean) => (busy ? { "aria-busy": true, "aria-disabled": true } as const : {});

/** "Finish moves" that asks before aircraft are lost to fuel. */
export function FinishMoves({ game, endPhase, label, busy }: { game: GameState; endPhase: () => void; label: string; busy?: boolean }) {
  const [ask, setAsk] = useState(false);
  const n = game.phase === "noncombat" ? unlandedAir(game).length : 0;
  if (!n) return <button className="primary" {...busyAttrs(busy)} onClick={endPhase}>{label}</button>;
  return ask
    ? <div className="row"><div className="muted">Sail a carrier with free deck space to the aircraft to catch them, or they are lost.</div><button className="danger" {...busyAttrs(busy)} onClick={() => { setAsk(false); endPhase(); }}>Yes, lose {n} aircraft</button><button onClick={() => setAsk(false)}>Go back</button></div>
    : <button className="primary warnbtn" {...busyAttrs(busy)} onClick={() => setAsk(true)}>{label} · {n} aircraft not landed</button>;
}

const HINT_KEY = "ironTide.moveHint";
/** Move-phase coach (wording from the engine's moveHint, shared with iOS): three numbered steps with the current one lit,
 * and what the map highlights mean. Collapses to one line; the choice is remembered on this device. */
export function MoveHint({ game, selected, picked, planning }: { game: GameState; selected: string | null; picked: number; planning: boolean }) {
  const [open, setOpen] = useState(() => { try { return localStorage.getItem(HINT_KEY) !== "closed"; } catch { return true; } });
  const toggle = () => { const v = !open; setOpen(v); try { localStorage.setItem(HINT_KEY, v ? "open" : "closed"); } catch { /* private mode */ } };
  const canMoveHere = !!selected && game.units.some((u) => u.loc === selected && u.owner === game.active && (u.moves > 0 || (!!u.loadedOn && def(u.type).dom === "land")));
  const h = moveHint({ phase: game.phase === "noncombat" ? "noncombat" : "combat_move", selected: !!selected, canMoveHere, picked, planning, verb: "Click" });
  if (!open) return <button type="button" className="movehint closed" onClick={toggle} aria-expanded={false} title="Show how to move and what the map highlights mean"><span>{h.step}. {h.steps[h.step - 1]}</span><em>Help</em></button>;
  return (
    <div className="movehint" role="note" aria-label="How to move">
      <div className="mhhead"><b>{h.title}</b><button type="button" onClick={toggle} aria-expanded aria-label="Hide the move help">Hide</button></div>
      <ol>{h.steps.map((t, k) => <li key={k} className={k + 1 === h.step ? "on" : k + 1 < h.step ? "done" : ""}>{t}</li>)}</ol>
      <ul className="mhlegend" aria-label="Map highlights">
        {h.legend.map((l) => <li key={l.kind}><i className={`sw ${l.kind}`} />{l.text}</li>)}
        <li className="mhnote">{h.note}</li>
      </ul>
    </div>
  );
}
