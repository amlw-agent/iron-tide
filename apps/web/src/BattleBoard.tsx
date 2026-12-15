// The per-unit battle board: one row per unit with the die it rolled this round (green hit, red miss), a
// crossed-out row for the fallen, and running hit and loss totals for each side.
import { Coin } from "./Coin";
import { useEffect, useState, type ReactNode } from "react";
import { RULES, battleLuck, battleLoss, battleProfit, roundLoss, boardRows, sideHits, def, type BoardRow, type DieRoll, type PowerId, type RoundDetail, type SideLoss, type UnitSnap, type UnitType } from "@game/engine";
import { powerColor, unitAbbr } from "./MapView";

const label = (t: UnitType) => (t === "aa_gun" ? "Anti Air Gun" : t === "mobile_aa_gun" ? "Mobile Anti Air Gun" : t.replace("_", " "));
const nm = (o: PowerId | "N") => (o === "N" ? "Neutral" : RULES.factions[o].name);

export interface BoardUnit extends UnitSnap { need?: number; note?: string }

function Roll({ r, rolling, seed, target }: { r: DieRoll; rolling: boolean; seed: number; target?: UnitType }) {
  const [shown, setShown] = useState(r.roll);
  useEffect(() => {
    if (!rolling) { setShown(r.roll); return; }
    const id = setInterval(() => setShown(1 + Math.floor(Math.random() * 10)), 60 + (seed % 5) * 9);
    return () => clearInterval(id);
  }, [rolling, r.roll, seed]);
  return (
    <span className={`rdie ${rolling ? "rolling" : r.hit ? "hit" : "miss"}`} title={`Rolled ${r.roll}, needed ${r.need} or less: ${r.hit ? "hit" : "miss"}${r.note ? " (" + r.note + ")" : ""}`}>
      <b>{shown}</b>{!rolling && <i>{r.hit ? "HIT" : "miss"}</i>}{!rolling && r.hit && target && <small>→{unitAbbr[target]}</small>}
    </span>
  );
}

function Row({ r: u, rolling, targets, idx }: { r: BoardRow; rolling: boolean; targets: Map<string, UnitType>; idx: number }) {
  const hp = def(u.type).hp, fate = u.fate;
  const dead = fate === "destroyed" && !rolling;
  return (
    <div className={`brow ${dead ? "dead" : ""} ${fate === "damaged" && !rolling ? "hurt" : ""}`}>
      <span className="bbadge" style={{ background: powerColor(u.owner) }}>{unitAbbr[u.type]}</span>
      <span className="bname">{label(u.type)}{u.support ? " (support)" : ""}{hp > 1 && <span className="bhp">{Array.from({ length: hp }, (_, i) => <i key={i} className={i < hp - u.dmg - (fate === "damaged" && !rolling ? 1 : 0) ? "on" : ""} />)}</span>}</span>
      <span className="bneed">{u.need > 0 ? `≤${u.need}` : "—"}</span>
      <span className="brolls">{u.rolls.map((r, i) => <Roll key={i} r={r} rolling={rolling} seed={idx + i} target={r.targetId ? targets.get(r.targetId) : undefined} />)}</span>
      {dead && <b className="bx">✕ lost</b>}
      {fate === "damaged" && !rolling && <b className="bx dmg">damaged</b>}
    </div>
  );
}

export function LossLine({ l, title }: { l: SideLoss; title?: string }) {
  if (!l.units && !l.damaged) return <div className="lossline none">{title ? `${title}: ` : ""}no losses</div>;
  return (
    <div className="lossline">
      {title && <b>{title}: </b>}
      {l.units} unit{l.units === 1 ? "" : "s"} lost
      <span title="Purchase value of the units destroyed">{l.cost}<Coin /></span>
      <span title="Attack strength removed from the army">⚔ −{l.atk} atk</span>
      <span title="Defence strength removed from the army">🛡 −{l.def} def</span>
      {l.damaged > 0 && <small> · {l.damaged} damaged</small>}
    </div>
  );
}

/** Dice luck: hits scored against the hits the target numbers predicted. */
export function LuckLine({ l, title }: { l: { dice: number; hits: number; expected: number; luck: number }; title?: string }) {
  if (!l.dice) return null;
  const cls = l.luck > 0.05 ? "lucky" : l.luck < -0.05 ? "unlucky" : "";
  return (
    <div className={`luckline ${cls}`} title="Luck factor = hits scored minus hits expected from the target numbers. Positive: lucky dice, negative: unlucky.">
      {title && <b>{title}: </b>}Luck {l.luck > 0.05 ? "+" : ""}{l.luck.toFixed(1)}<small> · {l.hits} hit{l.hits === 1 ? "" : "s"} from {l.dice} dice, {l.expected.toFixed(1)} expected</small>
    </div>
  );
}

function Tile({ icon, value, label, tone, sub }: { icon: ReactNode; value: ReactNode; label: string; tone?: "good" | "bad"; sub?: string }) {
  return (
    <div className={`stile ${tone ?? ""}`}>
      <i aria-hidden>{icon}</i><b>{value}</b><span>{label}</span>{sub && <small>{sub}</small>}
    </div>
  );
}

/** Icon-led stat tiles for one side: what it lost and how its dice ran. */
export function LossTiles({ l, luck }: { l: SideLoss; luck: { dice: number; hits: number; expected: number; luck: number } }) {
  const lk = luck.luck > 0.05 ? "good" : luck.luck < -0.05 ? "bad" : undefined;
  return (
    <div className="tiles">
      <Tile icon="🪖" value={String(l.units)} label={l.units === 1 ? "unit lost" : "units lost"} tone={l.units ? "bad" : undefined} sub={l.damaged ? `${l.damaged} damaged` : undefined} />
      <Tile icon={<Coin />} value={<>{l.cost}<Coin /></>} label="cost lost" />
      <Tile icon="⚔️" value={`−${l.atk}`} label="attack lost" />
      <Tile icon="🛡️" value={`−${l.def}`} label="defence lost" />
      {luck.dice > 0 && <Tile icon="🎲" value={`${luck.luck > 0.05 ? "+" : ""}${luck.luck.toFixed(1)}`} label="luck" tone={lk} sub={`${luck.hits} hit${luck.hits === 1 ? "" : "s"} / ${luck.expected.toFixed(1)} exp.`} />}
    </div>
  );
}

export function BattleBoard({ owners, live, history, start, rolling, finished }: {
  owners: { att: PowerId; def: PowerId | "N" };
  live: { att: BoardUnit[]; def: BoardUnit[] };
  history: RoundDetail[]; start?: { att: UnitSnap[]; def: UnitSnap[] }; rolling: boolean; finished?: boolean;
}) {
  const last = history[history.length - 1];
  const rows = { att: boardRows("att", live.att, history, start), def: boardRows("def", live.def, history, start) };
  const targets = new Map<string, UnitType>();
  for (const r of [...rows.att, ...rows.def]) targets.set(r.id, r.type);
  const loss = last ? roundLoss(last) : null, total = battleLoss(history), luck = battleLuck(history), lastLuck = last ? battleLuck([last]) : null;
  const col = (side: "att" | "def") => {
    const o = side === "att" ? owners.att : owners.def;
    const hits = sideHits(history, side);
    const whole = finished || history.length < 2;
    return (
      <section className="bcol">
        <header className="bchead" style={{ borderColor: o === "N" ? "#888" : powerColor(o) }}>
          <i className="dot" style={{ background: o === "N" ? "#888" : powerColor(o) }} />
          <div><h3>{nm(o)}</h3><small>{side === "att" ? "⚔️ Attacking" : "🛡️ Defending"}</small></div>
          {last && <span className="bhits" title="Hits that landed on a unit, this round and in the whole battle">{rolling ? "rolling…" : `🎯 ${hits.round} this round · ${hits.total} total${hits.wasted > 0 ? ` (+${hits.wasted} wasted)` : ""}`}</span>}
        </header>
        {last && !rolling && loss && lastLuck && (
          <>
            <div className="tileshead">{whole ? "Losses" : "Losses this round"}</div>
            <LossTiles l={whole ? total[side] : loss[side]} luck={whole ? luck[side] : lastLuck[side]} />
            {!whole && <div className="tileshead sub">Whole battle: {total[side].units} unit{total[side].units === 1 ? "" : "s"} · {total[side].cost}<Coin /> · −{total[side].atk} attack · −{total[side].def} defence</div>}
          </>
        )}
        <div className="tileshead">Units</div>
        <div className="brows">
          {rows[side].length ? rows[side].map((r, i) => <Row key={r.id} r={r} rolling={rolling} targets={targets} idx={i} />) : <div className="note">None left</div>}
        </div>
      </section>
    );
  };
  return <div className="bboard">{col("att")}{col("def")}</div>;
}

const BANNER: Record<string, { icon: string; word: string; tone: string }> = {
  attacker_won: { icon: "🏴", word: "Victory", tone: "win" }, defender_won: { icon: "🛡️", word: "Attack repelled", tone: "lose" },
  retreated: { icon: "↩️", word: "Attackers retreated", tone: "retreat" }, draw: { icon: "💥", word: "Mutual destruction", tone: "draw" },
  stalemate: { icon: "⚖️", word: "Stalemate", tone: "draw" },
};
export function OutcomeBanner({ outcome, place, kind, rounds }: { outcome: string; place: string; kind: string; rounds: number }) {
  const b = BANNER[outcome] ?? { icon: "⚔️", word: "Battle over", tone: "draw" };
  return (
    <div className={`outcome ${b.tone}`}>
      <span className="oi" aria-hidden>{b.icon}</span>
      <div><h3>{b.word}</h3><small>{kind} · {place} · {rounds} round{rounds === 1 ? "" : "s"}</small></div>
    </div>
  );
}

/** Attacker and defender side by side, one metric per row. */
const sgn = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");
const pcls = (n: number) => (n > 0 ? "good" : n < 0 ? "bad" : "");
export function CostTable({ att, def: dfn, attName, defName, lAtt, lDef }: { att: SideLoss; def: SideLoss; attName: string; defName: string; lAtt: { luck: number; hits: number; expected: number; dice: number }; lDef: { luck: number; hits: number; expected: number; dice: number } }) {
  const profit = { att: dfn.cost - att.cost, def: att.cost - dfn.cost };
  const fmt = (l: { luck: number }) => `${l.luck > 0.05 ? "+" : ""}${l.luck.toFixed(1)}`;
  const cls = (l: { luck: number }) => (l.luck > 0.05 ? "good" : l.luck < -0.05 ? "bad" : "");
  const rows: [ReactNode, string, ReactNode, ReactNode, string, string][] = [
    ["🪖", "Units lost", String(att.units), String(dfn.units), "", ""],
    [<Coin />, "Cost lost", <>{att.cost}<Coin /></>, <>{dfn.cost}<Coin /></>, "", ""],
    ["⚔️", "Attack lost", `−${att.atk}`, `−${dfn.atk}`, "", ""],
    ["🛡️", "Defence lost", `−${att.def}`, `−${dfn.def}`, "", ""],
    ["🎲", "Luck factor", fmt(lAtt), fmt(lDef), cls(lAtt), cls(lDef)],
    ["💰", "Profit", sgn(profit.att), sgn(profit.def), pcls(profit.att), pcls(profit.def)],
  ];
  return (
    <div className="costtable">
      <h4>Cost of the battle</h4>
      <div className="cthead"><b>{attName}</b><span /><b>{defName}</b></div>
      {rows.map(([ic, lab, a, d, ca, cd]) => (
        <div key={lab} className="ctrow"><span className={`v ${ca}`}>{a}</span><span className="l"><i aria-hidden>{ic}</i>{lab}</span><span className={`v ${cd}`}>{d}</span></div>
      ))}
    </div>
  );
}

/** Pre-round events (anti-air, bombardment, first strikes) that already cost someone units. */
export function SpecialEvents({ history }: { history: RoundDetail[] }) {
  const evs = history.flatMap((h) => h.pre.map((p) => ({ n: h.n, p }))).filter(({ p }) => p.rolls.length);
  if (!evs.length) return null;
  const ic = (k: string) => (k === "aa" ? "🎯" : k === "bombard" ? "⚓" : "🌊");
  return (
    <div className="events">
      <h4>Before the main fight</h4>
      {evs.map(({ n, p }, i) => {
        const hits = p.rolls.filter((r) => r.hit).length;
        const lost = p.casualties.filter((c) => c.fate === "destroyed");
        return (
          <div key={i} className="event">
            <span className="ei" aria-hidden>{ic(p.kind)}</span>
            <div><b>{p.label}</b><small> · {p.side === "attacker" ? "attacker" : "defender"} fired {p.rolls.length} · {hits} hit{hits === 1 ? "" : "s"}{history.length > 1 ? ` · round ${n}` : ""}</small></div>
            <span className={`eres ${lost.length ? "bad" : ""}`}>{lost.length ? `${p.side === "attacker" ? "defender" : "attacker"} lost ${lost.map((c) => label(c.type)).join(", ")}` : "no losses"}</span>
          </div>
        );
      })}
    </div>
  );
}
