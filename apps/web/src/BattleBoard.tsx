// The per-unit battle board: one row per unit with the die it rolled this round (green hit, red miss), a
// crossed-out row for the fallen, and running hit and loss totals for each side.
import { Coin } from "./Coin";
import { useEffect, useState } from "react";
import { RULES, battleLuck, battleLoss, roundLoss, boardRows, sideHits, def, type BoardRow, type DieRoll, type PowerId, type RoundDetail, type SideLoss, type UnitSnap, type UnitType } from "@game/engine";
import { powerColor, unitAbbr } from "./MapView";

const label = (t: UnitType) => (t === "aa_gun" ? "AA gun" : t.replace("_", " "));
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

export function BattleBoard({ owners, live, history, start, rolling }: {
  owners: { att: PowerId; def: PowerId | "N" };
  live: { att: BoardUnit[]; def: BoardUnit[] };
  history: RoundDetail[]; start?: { att: UnitSnap[]; def: UnitSnap[] }; rolling: boolean;
}) {
  const last = history[history.length - 1];
  const rows = { att: boardRows("att", live.att, history, start), def: boardRows("def", live.def, history, start) };
  const targets = new Map<string, UnitType>();
  for (const r of [...rows.att, ...rows.def]) targets.set(r.id, r.type);
  const loss = last ? roundLoss(last) : null, total = battleLoss(history), luck = battleLuck(history);
  const col = (side: "att" | "def") => {
    const o = side === "att" ? owners.att : owners.def;
    const hits = sideHits(history, side);
    const here = loss?.[side];
    return (
      <section className="bcol">
        <h3 style={{ borderColor: o === "N" ? "#888" : powerColor(o) }}>{side === "att" ? "Attacking" : "Defending"} · {nm(o)}
          {last && <span className="bhits" title="Hits scored this round / in the battle">{rolling ? "rolling…" : `${hits.round} hit${hits.round === 1 ? "" : "s"} this round · ${hits.total} total${hits.wasted > 0 ? ` (+${hits.wasted} wasted)` : ""}`}</span>}
        </h3>
        <div className="brows">
          {rows[side].length ? rows[side].map((r, i) => <Row key={r.id} r={r} rolling={rolling} targets={targets} idx={i} />) : <div className="note">None left</div>}
        </div>
        {here && !rolling && <LossLine l={here} title="Lost this round" />}
        {history.length > 1 && !rolling && <LossLine l={total[side]} title="Lost in battle" />}
        {last && !rolling && <LuckLine l={luck[side]} />}
      </section>
    );
  };
  return <div className="bboard">{col("att")}{col("def")}</div>;
}
