import { ArmiesEditor } from "./LossOrder";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  RULES, apply, previewBattle, def, retreatOptions, type Action, type Casualty, type DieRoll, type GameState, type PowerId, type RoundDetail, type UnitSnap, type UnitType,
} from "@game/engine";
import { powerColor, unitAbbr } from "./MapView";
import { BattleCalc, useSim } from "./BattleCalc";
import { stageRegistry } from "./battleStage";

const nm = (id: string) => RULES.regions[id]?.name ?? id.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const label = (t: UnitType) => (t === "aa_gun" ? "AA gun" : t.replace("_", " "));
const owner = (o: PowerId | "N") => (o === "N" ? "Neutral" : RULES.factions[o].name);

function Card({ u, value, note, dead, hurt, flash }: { u: { type: UnitType; owner: PowerId | "N"; dmg: number }; value?: number; note?: string; dead?: boolean; hurt?: boolean; flash?: "hit" | "miss" | null }) {
  const hp = def(u.type).hp;
  return (
    <div className={`bcard ${dead ? "dead" : ""} ${hurt ? "hurt" : ""} ${flash ?? ""}`} title={`${label(u.type)} (${owner(u.owner)})${note ? " · " + note : ""}`}>
      <span className="bbadge" style={{ background: powerColor(u.owner) }}>{unitAbbr[u.type]}</span>
      <span className="bval">{value !== undefined ? `${value}` : ""}</span>
      {hp > 1 && <span className="bhp">{Array.from({ length: hp }, (_, i) => <i key={i} className={i < hp - u.dmg ? "on" : ""} />)}</span>}
      {note && <em>{note}</em>}
      {dead && <b className="x">✕</b>}
    </div>
  );
}

function Die({ r, rolling, seed }: { r: DieRoll; rolling: boolean; seed: number }) {
  const [shown, setShown] = useState(r.roll);
  useEffect(() => {
    if (!rolling) { setShown(r.roll); return; }
    const id = setInterval(() => setShown(1 + Math.floor(Math.random() * 10)), 60 + (seed % 5) * 8);
    return () => clearInterval(id);
  }, [rolling, r.roll, seed]);
  if (!r.need) return null;
  return (
    <div className={`die ${rolling ? "rolling" : r.hit ? "hit" : "miss"}`} title={`${label(r.type)}: needs ${r.need} or less${r.note ? " (" + r.note + ")" : ""}`}>
      <small>{unitAbbr[r.type]}</small>
      <b>{shown}</b>
      <small>≤{r.need}</small>
    </div>
  );
}

function Dice({ rolls, rolling }: { rolls: DieRoll[]; rolling: boolean }) {
  const real = rolls.filter((r) => r.need > 0);
  if (!real.length) return <div className="note">No dice</div>;
  return <div className="dice">{real.map((r, i) => <Die key={i} r={r} rolling={rolling} seed={i} />)}</div>;
}

function CasList({ cas, side }: { cas: Casualty[]; side: string }) {
  if (!cas.length) return <div className="cas none">{side}: no losses</div>;
  const tally = new Map<string, number>();
  for (const c of cas) { const k = `${c.fate === "destroyed" ? "lost" : "damaged"} ${label(c.type)}`; tally.set(k, (tally.get(k) ?? 0) + 1); }
  return <div className="cas">{side}: {[...tally.entries()].map(([k, n]) => `${n}× ${k}`).join(", ")}</div>;
}

export function BattleModal({ game, loc, act, onClose, onNext }: { game: GameState; loc: string; act: (a: Action) => boolean; onClose: () => void; onNext: () => void }) {
  const [fast, setFast] = useState(() => localStorage.getItem("ironTide.fast") === "1");
  const [rolling, setRolling] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const lastRound = useRef(0);
  const report = game.lastReport?.loc === loc ? game.lastReport : undefined;
  const history: RoundDetail[] = report?.history ?? game.battles[loc]?.history ?? [];
  const live = useMemo(() => previewBattle(game, loc), [game, loc]);
  const sim = useSim(game, loc, 200);
  const p = sim?.win ?? 0;
  const last = history[history.length - 1];
  const finished = report && report.outcome !== "ongoing";

  // dice animation on each new round
  useEffect(() => {
    if (history.length > lastRound.current && !fast) {
      setRolling(true);
      const t = setTimeout(() => setRolling(false), 1100);
      lastRound.current = history.length;
      return () => clearTimeout(t);
    }
    lastRound.current = history.length;
  }, [history.length, fast]);

  const toggleFast = () => { const v = !fast; setFast(v); localStorage.setItem("ironTide.fast", v ? "1" : "0"); };
  const defOwner = live.def[0]?.owner ?? report?.start?.def[0]?.owner ?? game.battles[loc]?.start?.def[0]?.owner;
  const defName = defOwner ? owner(defOwner) : "Defender";
  const attacker = RULES.factions[game.active];
  const lostIds = new Set([...(last?.attCas ?? []), ...(last?.defCas ?? [])].filter((c) => c.fate === "destroyed").map((c) => c.unitId));
  const ghosts = (cas: Casualty[]) => cas.filter((c) => c.fate === "destroyed");
  const showResult = !rolling;

  const fight = (mode: "round" | "all") => { lastRound.current = history.length; act({ type: "fight", loc, mode }); };

  return (
    <div className="modal" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="battlebox" onClick={() => rolling && setRolling(false)}>
        <header>
          <div>
            <h2>Battle for {nm(loc)}</h2>
            <small>{live.amphib ? "Amphibious assault · " : ""}{live.sea ? "Naval battle" : "Land battle"} · Round {live.round + (finished ? 0 : 1)}</small>
          </div>
          <label className="fastchk" onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={fast} onChange={toggleFast} /> Skip animations</label>
          <button onClick={onClose} aria-label="Close">✕</button>
        </header>

        <div className="oddsbar" title="Estimated chance the attacker wins, from simulating the battle 150 times">
          <div style={{ width: `${Math.round(p * 100)}%`, background: powerColor(game.active) }} />
          <span>{finished ? (report!.outcome === "attacker_won" ? "Attacker victorious" : report!.outcome === "retreated" ? "Attackers retreated" : "Defenders held") : `Attacker win chance ≈ ${Math.round(p * 100)}%`}</span>
        </div>

        {!finished && live.att.length > 0 && live.def.length > 0 && (<>
          <ArmiesEditor game={game} loc={loc} act={act} />
          <details className="calcwrap"><summary>Battle calculator</summary><BattleCalc game={game} loc={loc} act={act} sim={sim} compact /></details>
        </>)}
        {stageRegistry.Component && <div className="stage"><stageRegistry.Component game={game} loc={loc} detail={last} rolling={rolling} fast={fast} /></div>}
        <div className="sides">
          <section>
            <h3 style={{ borderColor: powerColor(game.active) }}>Attacking · {attacker.name}</h3>
            <div className="cards">
              {live.att.map((u) => <Card key={u.id} u={u} value={u.need} note={u.note} hurt={u.dmg > 0} />)}
              {last && showResult && ghosts(last.attCas).map((c) => <Card key={c.unitId} u={{ ...c, dmg: 0 }} dead />)}
              {!live.att.length && <div className="note">No attackers left</div>}
            </div>
          </section>
          <section>
            <h3 style={{ borderColor: defOwner ? powerColor(defOwner) : "#888" }}>Defending · {defName}</h3>
            <div className="cards">
              {live.def.map((u) => <Card key={u.id} u={u} value={u.need} note={u.note} hurt={u.dmg > 0} />)}
              {last && showResult && ghosts(last.defCas).map((c) => <Card key={c.unitId} u={{ ...c, dmg: 0 }} dead />)}
              {!live.def.length && <div className="note">No defenders left</div>}
            </div>
          </section>
        </div>
        <div className="legend">Numbers on cards: a unit hits on this roll or lower (d10).</div>

        {live.aa && !last && <div className="special">⚠ Anti-air guns will fire at attacking aircraft before the first round.</div>}
        {live.bombard.length > 0 && !last && <div className="special">⚓ Shore bombardment before round one: {live.bombard.map((b) => `${b.type} (${b.shots} shot${b.shots > 1 ? "s" : ""} at ${b.need})`).join(", ")}. Hits remove defenders.</div>}

        {last && (
          <div className="rounddetail">
            <h4>Round {last.n} {rolling ? "· rolling…" : ""}</h4>
            {last.pre.map((pe, i) => (
              <div key={i} className="pre">
                <b>{pe.label}</b> <small>({pe.side})</small>
                <Dice rolls={pe.rolls} rolling={rolling} />
                {showResult && <CasList cas={pe.casualties} side="Result" />}
              </div>
            ))}
            <div className="twocol">
              <div><b style={{ color: powerColor(game.active) }}>Attacker dice</b><Dice rolls={last.attRolls} rolling={rolling} /></div>
              <div><b>Defender dice</b><Dice rolls={last.defRolls} rolling={rolling} /></div>
            </div>
            {showResult && (
              <div className="casrow">
                <CasList cas={last.defCas} side="Defender casualties" />
                <CasList cas={last.attCas} side="Attacker casualties" />
              </div>
            )}
          </div>
        )}

        {history.length > 1 && (
          <details className="hist"><summary>Round by round ({history.length})</summary>
            {history.map((h) => {
              const ah = h.attRolls.filter((r) => r.hit).length + h.pre.filter((x) => x.side === "attacker").reduce((a, x) => a + x.rolls.filter((r) => r.hit).length, 0);
              const dh = h.defRolls.filter((r) => r.hit).length + h.pre.filter((x) => x.side === "defender").reduce((a, x) => a + x.rolls.filter((r) => r.hit).length, 0);
              return <div key={h.n}>Round {h.n}: attacker {ah} hit{ah === 1 ? "" : "s"}, defender {dh} · left {h.attLeft.length} vs {h.defLeft.length}</div>;
            })}
          </details>
        )}
        {report && finished && <div className="verdict">{report.lines.slice(-1)[0]}</div>}

        <footer>
          {!finished && live.att.length > 0 && live.def.length > 0 ? (
            <>
              {live.round > 0 && (() => {
                const opts = retreatOptions(game, loc);
                const go = (to: string) => { if (act({ type: "retreat", loc, to })) onClose(); };
                if (!opts.length) return <button disabled title="Units that landed from ships cannot retreat, and there is no friendly neighbouring territory open">Retreat</button>;
                if (opts.length === 1) return <button onClick={() => go(opts[0]!)} disabled={rolling}>Retreat to {nm(opts[0]!)}</button>;
                return <span className="retreatpick">
                  <button onClick={() => setChoosing(!choosing)} disabled={rolling}>Retreat…</button>
                  {choosing && <span className="retreatmenu">{opts.map((o) => <button key={o} onClick={() => go(o)}>{nm(o)}</button>)}</span>}
                </span>;
              })()}
              <button className="primary" onClick={() => fight("round")} disabled={rolling}>{live.round === 0 ? "Begin battle" : "Press the attack"}</button>
            </>
          ) : <button className="primary" onClick={onNext}>Continue</button>}
        </footer>
      </div>
    </div>
  );
}
export type { UnitSnap };
