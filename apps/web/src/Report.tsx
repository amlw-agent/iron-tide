import { useState } from "react";
import { RULES, POWERS, powerStats, teamStats, powerLuck, powerProfit, knownTech, TECH_INFO, techText, type Breakthrough, type GameState, type PowerId, type RoundStat, type UnitType, POWER_ABILITIES, lendLeaseStatus, recapView } from "@game/engine";
import { powerColor } from "./MapView";
import { teamColors } from "@game/design";

const TEAM_COLOR = { Axis: teamColors.Axis, Allies: teamColors.Allies } as const;
const Swatch = ({ team }: { team: "Axis" | "Allies" }) => <i className="tsw" style={{ background: TEAM_COLOR[team] }} />;
const TYPES: UnitType[] = ["infantry", "artillery", "tank", "aa_gun", "mobile_aa_gun", "fighter", "bomber", "submarine", "destroyer", "cruiser", "carrier", "battleship", "transport"];
const SHORT: Record<UnitType, string> = { infantry: "Inf", artillery: "Art", tank: "Tank", aa_gun: "AA", mobile_aa_gun: "mAA", fighter: "Ftr", bomber: "Bmb", submarine: "Sub", destroyer: "DD", cruiser: "CA", carrier: "CV", battleship: "BB", transport: "TR" };

function Duel({ label, a, b, fmt = (n: number) => String(n) }: { label: string; a: number; b: number; fmt?: (n: number) => string }) {
  const t = a + b || 1;
  return (
    <div className="duel">
      <div className="dl"><b>{fmt(a)}</b><span>{label}</span><b>{fmt(b)}</b></div>
      <div className="bar"><i className="tb" style={{ width: `${(a / t) * 100}%`, background: TEAM_COLOR.Axis }} /><i style={{ width: `${(b / t) * 100}%`, background: TEAM_COLOR.Allies }} /></div>
    </div>
  );
}

type Metric = "income" | "regions" | "value" | "vp" | "luck";
const METRICS: { id: Metric; label: string }[] = [{ id: "income", label: "Income" }, { id: "regions", label: "Territories" }, { id: "value", label: "Army value" }, { id: "vp", label: "Victory points" }, { id: "luck", label: "Luck" }];

function Trend({ hist, metric }: { hist: RoundStat[]; metric: Metric }) {
  const W = 440, H = 150, P = 22;
  const rounds = [...new Set(hist.map((h) => h.round))].sort((a, b) => a - b);
  const val = (h: RoundStat | undefined) => h == null ? null : metric === "luck" ? (h.luck ?? 0) / 10 : h[metric];
  const series = POWERS.map((p) => ({ p, pts: rounds.map((r) => val(hist.find((h) => h.round === r && h.power === p))) }));
  const all = series.flatMap((s) => s.pts.filter((v): v is number => v != null));
  const max = Math.max(metric === "luck" ? 1 : 1, ...all), min = metric === "luck" ? Math.min(-1, ...all) : 0;
  const x = (i: number) => P + (rounds.length < 2 ? 0 : (i / (rounds.length - 1)) * (W - P * 2));
  const y = (v: number) => H - P - ((v - min) / (max - min)) * (H - P * 2);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="trend">
      {[0, 0.5, 1].map((f) => { const v = min + (max - min) * f; return <g key={f}><line x1={P} x2={W - P} y1={y(v)} y2={y(v)} className="tgrid" /><text x={P - 4} y={y(v) + 3} className="tax" textAnchor="end">{metric === "luck" ? v.toFixed(1) : Math.round(v)}</text></g>; })}
      {metric === "luck" && <line x1={P} x2={W - P} y1={y(0)} y2={y(0)} className="tgrid" strokeDasharray="4 3" />}
      {rounds.map((r, i) => (rounds.length <= 8 || i % 2 === 0) && <text key={r} x={x(i)} y={H - 6} className="tax" textAnchor="middle">R{r}</text>)}
      {series.map(({ p, pts }) => {
        const d = pts.map((v, i) => v == null ? "" : `${i && pts[i - 1] != null ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join("");
        const last = pts.length - 1, lv = pts[last];
        return <g key={p}><path d={d} fill="none" stroke={powerColor(p)} strokeWidth={2} strokeLinejoin="round" />{lv != null && <circle cx={x(last)} cy={y(lv)} r={3} fill={powerColor(p)} />}</g>;
      })}
    </svg>
  );
}

/** Dashboard of every power's and both alliances' current economy and military. */
export function Report({ game, viewer = null }: { game: GameState; viewer?: PowerId | null }) {
  const ps = powerStats(game), ts = teamStats(game);
  const [ax, al] = [ts[0]!, ts[1]!];
  const [metric, setMetric] = useState<Metric>("income");
  const [openTech, setOpenTech] = useState<{ p: PowerId; t: Breakthrough; secret: boolean } | null>(null);
  const chip = (p: PowerId, t: Breakthrough, secret: boolean) => {
    const on = openTech?.p === p && openTech.t === t;
    return (
      <button key={t} type="button" className={`tchip ${secret ? "secret" : "known"}${on ? " on" : ""}`} aria-expanded={on}
        title="Tap to see what it does" onClick={() => setOpenTech(on ? null : { p, t, secret })}>
        {TECH_INFO[t].name}<em>{secret ? "secret · not yet used" : "revealed"}</em><span aria-hidden>ⓘ</span>
      </button>
    );
  };
  const hist = game.history ?? [];
  const row = (p: PowerId) => ps.find((x) => x.power === p)!;
  return (
    <div className="report">
      <section>
        <h4>The balance of power</h4>
        <div className="vsh"><b><Swatch team="Axis" />Axis</b><b>Allies<Swatch team="Allies" /></b></div>
        <Duel label={`Victory points (${ax.vpToWin} to win)`} a={ax.vp} b={al.vp} />
        <Duel label="Income / turn" a={ax.income} b={al.income} />
        <Duel label="Territories" a={ax.regions} b={al.regions} />
        <Duel label="Industrial facilities" a={ax.hubs} b={al.hubs} />
        <Duel label="Army value" a={ax.value} b={al.value} />
        <Duel label="Land units" a={ax.land} b={al.land} />
        <Duel label="Air units" a={ax.air} b={al.air} />
        <Duel label="Naval units" a={ax.sea} b={al.sea} />
      </section>
      <section>
        <h4>Powers</h4>
        <div className="tablewrap">
          <table className="rtable">
            <thead><tr><th></th><th>Income</th><th>Treasury</th><th>Land</th><th>VP</th><th>Hubs</th><th>Units</th><th>Value</th></tr></thead>
            <tbody>{POWERS.map((p) => { const r = row(p); return (
              <tr key={p} className={game.active === p ? "act" : ""}>
                <th><i style={{ background: powerColor(p) }} />{RULES.factions[p].name}<small>{r.team}{!r.capital && <b style={{ color: "#b3261e" }}> · capital lost, half income</b>}</small></th>
                <td>{r.income}</td><td>{r.credits}</td><td>{r.regions}</td><td>{r.vp}</td><td>{r.hubs}</td><td>{r.units}</td><td>{r.value}</td>
              </tr>); })}</tbody>
          </table>
        </div>
      </section>
      {game.toggles.power_abilities && (
        <section>
          <h4>National abilities <small className="hint">Each power's built-in edge in this game</small></h4>
          <div className="techlist">{POWERS.map((p) => (
            <div key={p} className="techrow">
              <span className="tname"><i style={{ background: powerColor(p) }} />{RULES.factions[p].name}</span>
              <span className="abil"><b>{POWER_ABILITIES[p].name}.</b> {POWER_ABILITIES[p].text}</span>
            </div>))}</div>
          {(() => { const ll = lendLeaseStatus(game); return (
            <div className="techlist lendlease">
              <span className="abil"><b>Lend-Lease routes this round.</b> US mobilisation +{ll.bonus}; this turn it would send {ll.aid} ({ll.ukAid} to the UK, {ll.ruAid} to Russia).</span>
              {ll.routes.map((r) => (
                <span key={r.id} className="abil"><b>{r.open ? "Open" : "Cut"}:</b> {r.name} ({RULES.factions[r.to].name}){r.open ? "" : `, ${r.why}`}</span>))}
            </div>); })()}
        </section>
      )}
      {game.toggles.research && (
        <section>
          <h4>Breakthroughs <small className="hint">A breakthrough becomes known to other powers only once it is used</small></h4>
          <div className="techlist">{POWERS.map((p) => {
            const mineView = viewer === p;
            const kn = knownTech(game, p, viewer ?? ("" as PowerId));
            return (
              <div key={p} className="techrow">
                <span className="tname"><i style={{ background: powerColor(p) }} />{RULES.factions[p].name}</span>
                <span className="techchips">
                  {kn.known.map((t) => chip(p, t, false))}
                  {mineView && kn.secret.map((t) => chip(p, t, true))}
                  {!kn.known.length && !(mineView && kn.secret.length) && <span className="tnone">{mineView ? "No breakthroughs yet" : "Nothing revealed"}</span>}
                </span>
              </div>
            );
          })}</div>
          {openTech && (
            <div className="techdetail" role="note">
              <b>{TECH_INFO[openTech.t].name}</b> <small>{RULES.factions[openTech.p].name}{openTech.secret ? " · secret until first used" : " · revealed"}</small>
              <p>{techText(openTech.t, viewer === openTech.p ? "Your" : `${RULES.factions[openTech.p].name}'s`)}</p>
              {viewer !== openTech.p && <p className="hint">{TECH_INFO[openTech.t].counter}</p>}
            </div>
          )}
        </section>
      )}
      <section>
        <h4>Forces by type</h4>
        <div className="tablewrap">
          <table className="rtable">
            <thead><tr><th></th>{TYPES.map((t) => <th key={t}>{SHORT[t]}</th>)}</tr></thead>
            <tbody>{POWERS.map((p) => (
              <tr key={p}><th><i style={{ background: powerColor(p) }} />{RULES.factions[p].name}</th>{TYPES.map((t) => { const n = row(p).byType[t] ?? 0; return <td key={t} className={n ? "" : "z"}>{n || "·"}</td>; })}</tr>
            ))}</tbody>
          </table>
        </div>
      </section>
      {POWERS.some((p) => powerProfit(game, p).battles > 0 || powerProfit(game, p).loot > 0) && (
        <section>
          <h4>Total war profit <small className="hint">Enemy value destroyed minus your own value lost in every battle, plus credits seized by capturing industrial facilities</small></h4>
          <div className="tablewrap">
            <table className="rtable">
              <thead><tr><th></th><th>Battles</th><th>Battle profit</th><th>Seized</th><th>Total</th></tr></thead>
              <tbody>{POWERS.map((p) => { const w = powerProfit(game, p); const s = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0"); const c = (n: number) => (n > 0 ? "good" : n < 0 ? "bad" : "z"); return (
                <tr key={p}><th><i style={{ background: powerColor(p) }} />{RULES.factions[p].name}</th>
                  <td>{w.battles}</td><td className={c(w.net)}>{s(w.net)}</td><td className={c(w.loot)}>{s(w.loot)}</td><td className={c(w.total)}><b>{s(w.total)}</b></td></tr>); })}</tbody>
            </table>
          </div>
        </section>
      )}
      {ps.some((p) => powerLuck(game, p.power).dice > 0) && (
        <section>
          <h4>Luck of the dice <small className="hint">Hits scored against the hits the target numbers predicted. Positive means lucky.</small></h4>
          <div className="tablewrap">
            <table className="rtable">
              <thead><tr><th></th><th>Dice</th><th>Hits</th><th>Expected</th><th>Luck</th></tr></thead>
              <tbody>{POWERS.map((p) => { const l = powerLuck(game, p); return (
                <tr key={p}><th><i style={{ background: powerColor(p) }} />{RULES.factions[p].name}</th>
                  <td>{l.dice}</td><td>{l.hits}</td><td>{l.expected.toFixed(1)}</td>
                  <td className={l.luck > 0.05 ? "lucky" : l.luck < -0.05 ? "unlucky" : ""}><b>{l.dice ? `${l.luck > 0.05 ? "+" : ""}${l.luck.toFixed(1)}` : "·"}</b></td></tr>); })}</tbody>
            </table>
          </div>
        </section>
      )}
      {(() => { const rv = recapView(game); return rv.cards.length || rv.regions.length ? (
        <section className="recaps">
          <h4>Battle recaps <small className="hint">The standout fights of the war, from every side. Luck is hits scored minus hits the target numbers predicted.</small></h4>
          <div className="recapcards">{rv.cards.map((c) => (
            <div key={c.id} className={`recapcard ${c.tone}`}><small>{c.title}</small><b>{c.place}</b><span>Round {c.round} · {c.headline}</span><em>{c.detail}</em></div>
          ))}</div>
          {rv.regions.length > 0 && (<>
            <h4>Most contested territories</h4>
            <div className="tablewrap"><table className="rtable">
              <thead><tr><th></th><th>Battles</th><th>Rounds</th><th>Dice</th><th>Value lost</th><th>Fought</th></tr></thead>
              <tbody>{rv.regions.map((c) => (<tr key={c.place}><th>{c.place}<small>{c.attackers}</small></th><td>{c.battles}</td><td>{c.rounds}</td><td>{c.dice}</td><td>{c.valueLost}</td><td>{c.span}</td></tr>))}</tbody>
            </table></div>
          </>)}
        </section>
      ) : null; })()}
      <section>
        <h4>Trends</h4>
        <div className="chips">{METRICS.map((m) => <button key={m.id} className={metric === m.id ? "on" : ""} onClick={() => setMetric(m.id)}>{m.label}</button>)}</div>
        <Trend hist={hist} metric={metric} />
        <div className="legend">{POWERS.map((p) => <span key={p}><i style={{ background: powerColor(p) }} />{RULES.factions[p].name}</span>)}</div>
      </section>
    </div>
  );
}
