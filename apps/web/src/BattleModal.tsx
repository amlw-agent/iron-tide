import { ArmiesEditor } from "./LossOrder";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { useModal } from "./a11y/modal";
import {
  RULES, SEA_NAMES, apply, roundLoss, battleLoss, battleLuck, previewBattle, def, retreatOptions, submergeable, type Action, type Casualty, type DieRoll, type GameState, type PowerId, type RoundDetail, type UnitSnap, type UnitType,
} from "@game/engine";
import { powerColor, unitAbbr } from "./MapView";
import { BattleCalc, useSim } from "./BattleCalc";
import { stageRegistry } from "./battleStage";
import { BattleBoard, CostTable, LossLine, OutcomeBanner, SpecialEvents } from "./BattleBoard";

const nm = (id: string) => RULES.regions[id]?.name ?? SEA_NAMES[id] ?? id.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
const label = (t: UnitType) => (t === "aa_gun" ? "Anti Air Gun" : t === "mobile_aa_gun" ? "Mobile Anti Air Gun" : t.replace("_", " "));
const owner = (o: PowerId | "N") => (o === "N" ? "Neutral" : RULES.factions[o].name);

export function BattleModal({ game, loc, act, onClose, onNext, defenderHuman }: { game: GameState; loc: string; act: (a: Action) => boolean; onClose: () => void; onNext: () => void; defenderHuman?: boolean }) {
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
  // Modal: Escape is the same as the ✕ (the battle stays pending and can be reopened from the panel)
  const box = useRef<HTMLDivElement>(null), head = useId();
  useModal(box, { onEscape: onClose });

  return (
    <div className="modal" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={head} className="battlebox" onClick={() => rolling && setRolling(false)}>
        <header>
          <div>
            <h2 id={head}>Battle for {nm(loc)}</h2>
            <small>{live.amphib ? "Amphibious assault · " : ""}{live.sea ? "Naval battle" : "Land battle"} · Round {live.round + (finished ? 0 : 1)}</small>
          </div>
          <label className="fastchk" onClick={(e) => e.stopPropagation()}><input type="checkbox" checked={fast} onChange={toggleFast} /> Skip animations</label>
          <button onClick={onClose} aria-label="Close">✕</button>
        </header>

        {finished && report ? <OutcomeBanner outcome={report.outcome} place={nm(loc)} kind={`${report.amphib ? "Amphibious assault · " : ""}${live.sea ? "Naval battle" : "Land battle"}`} rounds={report.rounds} /> : <div className="oddsbar" title="Estimated chance the attacker wins, from simulating the battle 150 times">
          <div style={{ width: `${Math.round(p * 100)}%`, background: powerColor(game.active) }} />
          <span>{finished ? (report!.outcome === "attacker_won" ? "Attacker victorious" : report!.outcome === "retreated" ? "Attackers retreated" : "Defenders held") : `Attacker win chance ≈ ${Math.round(p * 100)}%`}</span>
        </div>}

        {!finished && live.att.length > 0 && live.def.length > 0 && (<>
          <ArmiesEditor game={game} loc={loc} act={act} />
          <details className="calcwrap"><summary>Battle calculator</summary><BattleCalc game={game} loc={loc} act={act} sim={sim} compact /></details>
        </>)}
        {stageRegistry.Component && <div className="stage"><stageRegistry.Component game={game} loc={loc} detail={last} rolling={rolling} fast={fast} /></div>}
        <BattleBoard owners={{ att: game.active, def: (defOwner ?? "N") as PowerId | "N" }} live={{ att: live.att, def: live.def }} history={history} start={report?.start ?? game.battles[loc]?.start} rolling={rolling} finished={!!finished} />
        <div className="legend">ℹ️ Each row is one unit. "≤N" means it hits on a d10 roll of N or lower. Green = hit, red = miss; fallen units are crossed out.</div>

        {live.aa && !last && <div className="special">⚠ Anti-air guns will fire at attacking aircraft before the first round.</div>}
        {live.bombard.length > 0 && !last && <div className="special">⚓ Shore bombardment before round one: {live.bombard.map((b) => `${b.type} (${b.shots} shot${b.shots > 1 ? "s" : ""} at ${b.need})`).join(", ")}. Hits remove defenders.</div>}

        {showResult && last && <SpecialEvents history={history} />}

        {history.length > 1 && (
          <details className="hist"><summary>Round by round ({history.length})</summary>
            {history.map((h) => {
              const ah = h.attRolls.filter((r) => r.hit).length + h.pre.filter((x) => x.side === "attacker").reduce((a, x) => a + x.rolls.filter((r) => r.hit).length, 0);
              const dh = h.defRolls.filter((r) => r.hit).length + h.pre.filter((x) => x.side === "defender").reduce((a, x) => a + x.rolls.filter((r) => r.hit).length, 0);
              const rl = roundLoss(h);
              return <div key={h.n} className="histrow"><b>Round {h.n}</b>: attacker {ah} hit{ah === 1 ? "" : "s"}, defender {dh} · left {h.attLeft.length} vs {h.defLeft.length}
                <LossLine l={rl.att} title="Attacker" /><LossLine l={rl.def} title="Defender" /></div>;
            })}
          </details>
        )}
        {report && finished && history.length > 0 && (() => { const t = battleLoss(history), lk = battleLuck(history); return <CostTable att={t.att} def={t.def} attName={attacker.name} defName={defName} lAtt={lk.att} lDef={lk.def} />; })()}

        <footer>
          {!finished && live.att.length > 0 && live.def.length > 0 ? (
            <>
              {live.round > 0 && (() => {
                const opts = retreatOptions(game, loc);
                const go = (to: string) => { if (act({ type: "retreat", loc, to })) onClose(); };
                if (!opts.length) return <button disabled title={RULES.seaZones.includes(loc) ? "No adjacent sea zone is free of enemies where every aircraft could still land" : "Units that landed from ships cannot retreat, and there is no friendly neighbouring territory open"}>Retreat</button>;
                if (opts.length === 1) return <button onClick={() => go(opts[0]!)} disabled={rolling}>Retreat to {nm(opts[0]!)}</button>;
                return <span className="retreatpick">
                  <button onClick={() => setChoosing(!choosing)} disabled={rolling}>Retreat…</button>
                  {choosing && <span className="retreatmenu">{opts.map((o) => <button key={o} onClick={() => go(o)}>{nm(o)}</button>)}</span>}
                </span>;
              })()}
              {live.round > 0 && submergeable(game, loc, "attacker").length > 0 && (
                <button onClick={() => { if (act({ type: "submerge", loc, side: "attacker" })) onClose(); }} disabled={rolling} title="Your submarines dive out of the fight and stay hidden until they sail again">Submerge subs ({submergeable(game, loc, "attacker").length})</button>
              )}
              {defenderHuman && live.round > 0 && submergeable(game, loc, "defender").length > 0 && (
                <button onClick={() => { if (act({ type: "submerge", loc, side: "defender" })) onClose(); }} disabled={rolling} title="The defending submarines dive out of the fight and stay hidden">Defender subs dive ({submergeable(game, loc, "defender").length})</button>
              )}
              <button className="primary" onClick={() => fight("round")} disabled={rolling}>{live.round === 0 ? "Begin battle" : "Press the attack"}</button>
            </>
          ) : <button className="primary" onClick={onNext}>Continue</button>}
        </footer>
      </div>
    </div>
  );
}
export type { UnitSnap };
