// Battle board: who fights, who has rolled, what they rolled, hit or miss, who has fallen.
// Driven by the same callbacks as the 3D scene, so a die lights up on the board the moment it appears in the fight.
import type { Beat, Replay, RUnit, Side } from "./replay";

export interface Roll { roll: number; hit: boolean; need: number }
export interface BoardState { rolls: Record<string, Roll>; flash: string | null; flashSeq: number; dead: Record<string, true>; hits: { atk: number; def: number }; shots: { atk: number; def: number }; round: number }
export const emptyBoard = (): BoardState => ({ rolls: {}, flash: null, flashSeq: 0, dead: {}, hits: { atk: 0, def: 0 }, shots: { atk: 0, def: 0 }, round: 0 });
export const boardReduce = {
  roll: (s: BoardState, b: Beat): BoardState => ({ ...s, rolls: { ...s.rolls, [b.shooterId]: { roll: b.roll, hit: b.hit, need: b.need } }, shots: { ...s.shots, [b.shooterSide]: s.shots[b.shooterSide] + 1 }, hits: b.hit ? { ...s.hits, [b.shooterSide]: s.hits[b.shooterSide] + 1 } : s.hits }),
  fire: (s: BoardState, b: Beat): BoardState => ({ ...s, flash: b.shooterId, flashSeq: s.flashSeq + 1 }),
  death: (s: BoardState, id: string): BoardState => ({ ...s, dead: { ...s.dead, [id]: true } }),
  round: (s: BoardState, n: number): BoardState => ({ ...s, rolls: {}, flash: null, hits: { atk: 0, def: 0 }, shots: { atk: 0, def: 0 }, round: n }),
};

const ORDER = ["infantry", "artillery", "tank", "aa_gun", "mobile_aa_gun", "fighter", "bomber", "submarine", "destroyer", "cruiser", "battleship", "carrier", "transport"];
const LABEL: Record<string, string> = { infantry: "Infantry", artillery: "Artillery", tank: "Tanks", aa_gun: "Anti Air Guns", mobile_aa_gun: "Mobile Anti Air Guns", fighter: "Fighters", bomber: "Bombers", submarine: "Submarines", destroyer: "Destroyers", cruiser: "Cruisers", battleship: "Battleships", carrier: "Carriers", transport: "Transports" };
const BASE = import.meta.env.BASE_URL;

function Column({ side, replay, st, name, color }: { side: Side; replay: Replay; st: BoardState; name: string; color: string }) {
  const units = replay.units.filter((u) => u.side === side);
  const need = new Map<string, number>();
  for (const r of replay.rounds) for (const b of r.beats) if (b.shooterSide === side && b.need > 0 && !need.has(b.shooterType)) need.set(b.shooterType, b.need);
  const types = ORDER.filter((t) => units.some((u) => u.type === t));
  const alive = units.filter((u) => !st.dead[u.id]).length;
  return (
    <section className={`c3d-bd-col ${side}`} aria-label={`${name} units`}>
      <header style={{ borderColor: color }}><b style={{ color: `color-mix(in srgb, ${color} 55%, white)` }}>{name}</b><span>{alive}/{units.length}</span><em title="Hits this round">{st.hits[side]} hit{st.hits[side] === 1 ? "" : "s"}</em></header>
      {types.map((t) => {
        const us = units.filter((u) => u.type === t); const n = us.filter((u) => !st.dead[u.id]).length; const nd = need.get(t);
        return (
          <div className="c3d-bd-row" key={t}>
            <img src={`${BASE}pieces/${us[0]!.owner}_${t === "mobile_aa_gun" ? "aa_gun" : t}.png`} alt="" onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = "hidden"; }} />
            <div className="c3d-bd-meta"><span className="nm">{LABEL[t] ?? t}<b> ×{n}</b></span><span className="on">{nd ? `hits on ≤${nd}` : "no attack"}</span></div>
            <div className="c3d-bd-dice">{us.map((u: RUnit) => <Chip key={u.id} u={u} st={st} canRoll={!!nd} />)}</div>
          </div>
        );
      })}
    </section>
  );
}
function Chip({ u, st, canRoll }: { u: RUnit; st: BoardState; canRoll: boolean }) {
  const r = st.rolls[u.id]; const dead = !!st.dead[u.id];
  const cls = ["c3d-chip", dead ? "dead" : "", r ? (r.hit ? "hit" : "miss") : canRoll ? "wait" : "none", st.flash === u.id ? "fire" : ""].join(" ");
  return <span key={st.flash === u.id ? st.flashSeq : "k"} className={cls} title={`${LABEL[u.type] ?? u.type}${r ? `: rolled ${r.roll}, ${r.hit ? "hit" : "miss"}` : ""}${dead ? " (destroyed)" : ""}`}>{r ? r.roll : canRoll ? "" : "–"}</span>;
}

export function Board({ replay, st, atk, def }: { replay: Replay; st: BoardState; atk: { name: string; color: string }; def: { name: string; color: string } }) {
  return (
    <div className="c3d-board" role="region" aria-label="Battle board">
      <Column side="atk" replay={replay} st={st} name={atk.name} color={atk.color} />
      <Column side="def" replay={replay} st={st} name={def.name} color={def.color} />
    </div>
  );
}
