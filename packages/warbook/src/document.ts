// The final war report as one self-contained HTML document (inline CSS and SVG, no scripts, no network). Web shows it
// in a frame and prints or shares it as PDF; iOS shows it in a web view and renders the PDF from the same HTML, so
// both platforms produce an identical document. It never leaves the device unless the player shares it.
import {
  RULES, POWERS, powerStats, teamStats, powerProfit, powerLuck, warTotals, recapView, seasonOf, knownTech, TECH_NAME, POWER_ABILITIES,
  type GameState, type PowerId, type Team, type UnitType, type Owner, type RoundStat,
} from "@game/engine";
import { powerColors, teamColors } from "@game/design";
import { APPARATUS } from "./emblems";

/** Territory outlines for the final map: the web's `world.json` (regions by id, each with an SVG path `d`, plus `land`). */
export interface MapGeometry { w: number; h: number; land: string; regions: Record<string, { d: string; lx: number; ly: number }> }
export interface ReportOptions { viewer: PowerId; /** Every power the viewing player controlled (a 2-player game has several each); the cover shows them all. Defaults to just the viewer. */ powers?: PowerId[]; geometry: MapGeometry; /** ISO time the war ended; shown on the cover. */ finishedAt: string }

const esc = (t: string) => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const TYPES: UnitType[] = ["infantry", "artillery", "tank", "aa_gun", "mobile_aa_gun", "fighter", "bomber", "submarine", "destroyer", "cruiser", "carrier", "battleship", "transport"];
const UNIT_NAME: Record<UnitType, string> = {
  infantry: "Infantry", artillery: "Artillery", tank: "Tanks", aa_gun: "Anti Air Guns", mobile_aa_gun: "Mobile Anti Air", fighter: "Fighters", bomber: "Bombers",
  submarine: "Submarines", destroyer: "Destroyers", cruiser: "Cruisers", carrier: "Carriers", battleship: "Battleships", transport: "Transports",
};
const pName = (p: Owner) => (p === "N" ? "Neutral nations" : RULES.factions[p].name);
const sgn = (n: number) => (n > 0 ? `+${n}` : n < 0 ? `−${-n}` : "0");
const cls = (n: number) => (n > 0 ? "good" : n < 0 ? "bad" : "");
const shortPath = (d: string) => d.replace(/-?\d+\.\d+/g, (m) => String(Math.round(Number(m))));

export type Verdict = "win" | "loss" | "draw";
export function verdictOf(game: GameState, viewer: PowerId): Verdict {
  if (game.winner === "draw" || game.winner == null) return "draw";
  return game.winner === RULES.factions[viewer].team ? "win" : "loss";
}

function mapSvg(g: GameState, geo: MapGeometry): string {
  const paths = Object.entries(geo.regions).map(([id, r]) => {
    const o = (g.owners[id] ?? "N") as Owner;
    return `<path d="${shortPath(r.d)}" fill="${powerColors[o]}" fill-opacity="${o === "N" ? 0.35 : 0.88}" stroke="#2c2110" stroke-width="0.8" stroke-linejoin="round"/>`;
  }).join("");
  const hubs = Object.entries(geo.regions).filter(([id]) => g.facilities ? !!g.facilities[id] : RULES.regions[id]?.hub).map(([, r]) => `<circle cx="${Math.round(r.lx)}" cy="${Math.round(r.ly)}" r="4.5" fill="#fff6d8" stroke="#2c2110" stroke-width="1.4"/>`).join("");
  return `<svg viewBox="0 0 ${geo.w} ${geo.h}" class="map" role="img" aria-label="Final map of the war"><rect width="${geo.w}" height="${geo.h}" fill="#cbd6d2"/><path d="${shortPath(geo.land)}" fill="#e7dcc0"/>${paths}${hubs}</svg>`;
}

function trendSvg(hist: RoundStat[]): string {
  const W = 640, H = 200, P = 30;
  const rounds = [...new Set(hist.map((h) => h.round))].sort((a, b) => a - b);
  if (rounds.length < 2) return "";
  const val = (p: PowerId, r: number) => hist.find((h) => h.round === r && h.power === p)?.income ?? null;
  const all = POWERS.flatMap((p) => rounds.map((r) => val(p, r))).filter((v): v is number => v != null);
  const max = Math.max(1, ...all);
  const x = (i: number) => P + (i / (rounds.length - 1)) * (W - P * 2), y = (v: number) => H - P - (v / max) * (H - P * 2);
  const grid = [0, 0.5, 1].map((f) => `<line x1="${P}" x2="${W - P}" y1="${y(max * f)}" y2="${y(max * f)}" stroke="#b9a97c" stroke-width="0.8"/><text x="${P - 6}" y="${y(max * f) + 4}" text-anchor="end">${Math.round(max * f)}</text>`).join("");
  const xs = rounds.map((r, i) => (rounds.length <= 10 || i % 2 === 0) ? `<text x="${x(i)}" y="${H - 8}" text-anchor="middle">R${r}</text>` : "").join("");
  const lines = POWERS.map((p) => {
    const d = rounds.map((r, i) => { const v = val(p, r); return v == null ? "" : `${i ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`; }).join("");
    return `<path d="${d}" fill="none" stroke="${powerColors[p]}" stroke-width="2.6" stroke-linejoin="round"/>`;
  }).join("");
  return `<svg viewBox="0 0 ${W} ${H}" class="trend">${grid}${xs}${lines}</svg>`;
}

const swatch = (p: Owner) => `<i class="sw" style="background:${powerColors[p]}"></i>`;

export function buildWarReportHtml(g: GameState, opt: ReportOptions): string {
  const v = opt.viewer, ap = APPARATUS[v], fac = RULES.factions[v], team = fac.team as Team;
  const verdict = verdictOf(g, v);
  const commanded = POWERS.filter((p) => p === v || ((opt.powers ?? []).includes(p) && RULES.factions[p].team === fac.team));
  const names = commanded.map((p) => RULES.factions[p].name);
  const listNames = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}` : names[0]!;
  const allies = POWERS.filter((p) => RULES.factions[p].team === team);
  const foes = POWERS.filter((p) => RULES.factions[p].team !== team);
  const ps = powerStats(g), ts = teamStats(g), row = (p: PowerId) => ps.find((x) => x.power === p)!;
  const last = seasonOf(g.round), first = seasonOf(1);
  const mine = warTotals(g, commanded), side = warTotals(g, allies);
  const when = new Date(opt.finishedAt);
  const dateText = isNaN(+when) ? "" : when.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  const verdictText = verdict === "win" ? "VICTORY" : verdict === "loss" ? "DEFEAT" : "STALEMATE";
  const resultLine = g.winner === "draw" || !g.winner ? "The war ended without a victor." : `${g.winner} win${g.winner === "Allies" ? "" : "s"}${g.winReason ? ` — ${g.winReason}` : ""}.`;
  const [ax, al] = [ts.find((t) => t.team === "Axis")!, ts.find((t) => t.team === "Allies")!];

  const lostByType = TYPES.filter((t) => (mine.lost[t] ?? 0) > 0 || (side.lost[t] ?? 0) > 0);
  const maxLost = Math.max(1, ...lostByType.map((t) => side.lost[t] ?? 0));
  const lostRows = lostByType.map((t) => `<tr><th>${UNIT_NAME[t]}</th><td>${mine.lost[t] ?? 0}</td><td>${side.lost[t] ?? 0}</td><td class="barcell"><i style="width:${Math.round(((side.lost[t] ?? 0) / maxLost) * 100)}%;background:${ap.bg}"></i></td></tr>`).join("");

  const spendRows = POWERS.map((p) => { const t = warTotals(g, [p]); return `<tr class="${p === v ? "me" : ""}"><th>${swatch(p)}${esc(pName(p))}</th><td>${t.spent.units}</td><td>${t.spent.research}</td><td>${t.spent.facilities}</td><td><b>${t.spent.total}</b></td><td>${t.lostUnits}</td><td>${t.lostValue}</td></tr>`; }).join("");

  const vsRows = (t: ReturnType<typeof warTotals>) => t.vs.length ? t.vs.map((r) => `<tr><th>${swatch(r.opponent)}${esc(pName(r.opponent))}</th><td>${r.battles}</td><td>${r.won}</td><td>${r.lost}</td><td>${r.drawn}</td><td>${r.killed}</td><td>${r.lostUnits}</td><td class="${cls(r.killedValue - r.lostValue)}"><b>${sgn(r.killedValue - r.lostValue)}</b></td></tr>`).join("") : `<tr><td colspan="8" class="none">No battles were fought.</td></tr>`;
  const vsHead = `<thead><tr><th></th><th>Battles</th><th>Won</th><th>Lost</th><th>Drawn</th><th>Destroyed</th><th>Lost</th><th>Net value</th></tr></thead>`;

  const profitRows = POWERS.map((p) => { const w = powerProfit(g, p); return `<tr class="${p === v ? "me" : ""}"><th>${swatch(p)}${esc(pName(p))}</th><td>${w.battles}</td><td class="${cls(w.net)}">${sgn(w.net)}</td><td class="${cls(w.loot)}">${sgn(w.loot)}</td><td class="${cls(w.total)}"><b>${sgn(w.total)}</b></td></tr>`; }).join("");
  const luckRows = POWERS.map((p) => { const l = powerLuck(g, p); return `<tr class="${p === v ? "me" : ""}"><th>${swatch(p)}${esc(pName(p))}</th><td>${l.dice}</td><td>${l.hits}</td><td>${l.expected.toFixed(1)}</td><td class="${cls(l.luck)}"><b>${l.dice ? (l.luck > 0 ? "+" : "") + l.luck.toFixed(1) : "·"}</b></td></tr>`; }).join("");
  const rv = recapView(g);
  const recapCards = rv.cards.map((c) => `<div class="rc ${c.tone}"><small>${esc(c.title)}</small><b>${esc(c.place)}</b><span>Round ${c.round} · ${esc(c.headline)}</span><em>${esc(c.detail)}</em></div>`).join("");
  const contestedRows = rv.regions.map((c) => `<tr><th>${esc(c.place)}<small>${esc(c.attackers)}</small></th><td>${c.battles}</td><td>${c.rounds}</td><td>${c.dice}</td><td>${c.unitsValue}</td><td>${c.valueLost}</td><td>${esc(c.span)}</td></tr>`).join("");
  const recapSection = recapCards || contestedRows ? `<h2>Battle recaps</h2><p>The standout fights of the war. Luck is hits scored minus the hits the target numbers predicted.</p><div class="rcs">${recapCards}</div>${contestedRows ? `<h3>Most contested territories</h3><table><thead><tr><th></th><th>Battles</th><th>Rounds</th><th>Dice</th><th>Value fielded</th><th>Value lost</th><th>Fought</th></tr></thead><tbody>${contestedRows}</tbody></table>` : ""}` : "";
  const forcesHead = TYPES.map((t) => `<th>${UNIT_NAME[t].split(" ")[0]}</th>`).join("");
  const forcesRows = POWERS.map((p) => `<tr class="${p === v ? "me" : ""}"><th>${swatch(p)}${esc(pName(p))}</th>${TYPES.map((t) => { const n = row(p).byType[t] ?? 0; return `<td class="${n ? "" : "z"}">${n || "·"}</td>`; }).join("")}</tr>`).join("");
  const powersRows = POWERS.map((p) => { const r = row(p); return `<tr class="${p === v ? "me" : ""}"><th>${swatch(p)}${esc(pName(p))}<small>${r.team}</small></th><td>${r.income}</td><td>${r.credits}</td><td>${r.regions}</td><td>${r.vp}</td><td>${r.hubs}</td><td>${r.units}</td><td>${r.value}</td></tr>`; }).join("");
  const tech = g.toggles.research ? POWERS.map((p) => { const k = knownTech(g, p, v); const names = [...k.known.map((t) => TECH_NAME[t]), ...k.secret.map((t) => `${TECH_NAME[t]} (kept secret)`)]; return `<tr><th>${swatch(p)}${esc(pName(p))}</th><td>${names.length ? esc(names.join(", ")) : "—"}</td></tr>`; }).join("") : "";
  const abil = g.toggles.power_abilities ? POWERS.map((p) => `<tr><th>${swatch(p)}${esc(pName(p))}</th><td><b>${esc(POWER_ABILITIES[p].name)}.</b> ${esc(POWER_ABILITIES[p].text)}</td></tr>`).join("") : "";
  const legend = POWERS.map((p) => `<span>${swatch(p)}${esc(pName(p))} ${row(p).regions}</span>`).join("") + `<span>${swatch("N")}Neutral</span><span><i class="hubdot"></i>Industrial facility</span>`;
  const emblem = commanded.length > 1
    ? `<div class="emblems">${commanded.map((p) => `<svg viewBox="0 0 200 200" class="emblem small" style="background:${APPARATUS[p].bg};border-radius:50%">${APPARATUS[p].emblem(APPARATUS[p].accent, APPARATUS[p].ink)}</svg>`).join("")}</div>`
    : `<svg viewBox="0 0 200 200" class="emblem">${ap.emblem(ap.accent, ap.ink)}</svg>`;

  const css = `
@page{size:A4;margin:0}
*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}html,body{margin:0;background:#8d7f5f}
body{font:14px/1.45 Georgia,"Times New Roman",serif;color:#2c2110}
.sheet{width:210mm;min-height:297mm;margin:12px auto;background:#f3ead0;padding:16mm 15mm;position:relative;overflow:hidden;break-after:page;page-break-after:always;box-shadow:0 2px 14px #0005}
.sheet:last-child{break-after:auto;page-break-after:auto}
@media print{html,body{background:none}.sheet{margin:0;box-shadow:none}}
@media screen and (max-width:820px){.sheet{width:auto;min-height:0;margin:8px;padding:14px}.foot{position:static;margin-top:14px}}
.rcs{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:6px 0 10px}.rc{background:#fff8e2;border:1px solid #cdbb8a;border-radius:4px;padding:7px 9px;font-size:12px}.rc small{text-transform:uppercase;letter-spacing:.1em;font-size:9px}.rc b{display:block;font-size:14px}.rc em{display:block;font-style:normal;color:#6c5c3a;font-size:10.5px}.rc.good span{color:#2e7d4f}.rc.bad span{color:#b0392b}
h1,h2,h3{font-weight:700;margin:0}
h2{font-size:19px;letter-spacing:.14em;text-transform:uppercase;border-bottom:2px solid ${ap.bg};padding-bottom:5px;margin:0 0 12px;color:${ap.bg}}
h3{font-size:13px;letter-spacing:.1em;text-transform:uppercase;margin:16px 0 6px;color:#5a4a2a}
p{margin:0 0 8px}small{color:#7a6a48;display:block;font-weight:400;font-size:10px}
.cover{background:linear-gradient(160deg,${ap.bg},${ap.deep});color:${ap.ink};text-align:center;display:flex;flex-direction:column;align-items:center;justify-content:space-between;padding:20mm 16mm}
.cover:before{content:"";position:absolute;inset:8mm;border:2px solid ${ap.accent};opacity:.8;pointer-events:none}
.cover:after{content:"";position:absolute;inset:11mm;border:1px solid ${ap.accent};opacity:.5;pointer-events:none}
.cover .body{font-size:14px;letter-spacing:.32em;text-transform:uppercase;color:${ap.accent}}
.cover .office{font-size:12px;letter-spacing:.14em;font-style:italic;opacity:.85;margin-top:4px}
.emblem{width:62mm;height:62mm;margin:10mm 0}.emblems{display:flex;justify-content:center;gap:6mm;margin:10mm 0;flex-wrap:wrap}.emblem.small{width:40mm;height:40mm;margin:0}
.cover h1{font-size:40px;letter-spacing:.12em;text-transform:uppercase;line-height:1.1}
.cover .sub{font-size:18px;letter-spacing:.2em;text-transform:uppercase;color:${ap.accent};margin-top:8px}
.cover .motto{font-style:italic;margin-top:14px;opacity:.9}
.stamp{display:inline-block;border:3px double ${ap.accent};color:${ap.accent};padding:5px 22px;letter-spacing:.3em;font-weight:700;font-size:22px;transform:rotate(-4deg);margin:12px 0}
.cover .meta{font-size:12px;letter-spacing:.12em;opacity:.85}
.fine{font-size:10px;letter-spacing:.18em;text-transform:uppercase;opacity:.7}
.kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:8px;margin:10px 0 14px}
.kpi{background:#fff8e2;border:1px solid #cdbb8a;border-radius:4px;padding:8px 6px;text-align:center}.kpi b{display:block;font-size:22px;color:${ap.bg}}.kpi span{font-size:10px;letter-spacing:.1em;text-transform:uppercase;color:#6c5c3a}
table{border-collapse:collapse;width:100%;font-size:12px;margin:4px 0 10px}
th,td{padding:4px 6px;border-bottom:1px solid #d7c898;text-align:right;white-space:nowrap}
thead th{font-size:10px;letter-spacing:.08em;text-transform:uppercase;color:#6c5c3a;border-bottom:2px solid #b9a97c}
tbody th{text-align:left;font-weight:600}td:first-child:not(.none){text-align:left}
td.none{text-align:center;color:#7a6a48;font-style:italic}
tr.me{background:#fff3c4}td.z{color:#b3a581}.good{color:#2e7d4f}.bad{color:#b0392b}
.sw{display:inline-block;width:10px;height:10px;border-radius:50%;margin-right:6px;border:1px solid #2c211055;vertical-align:-1px}
.barcell{width:34%;text-align:left}.barcell i{display:block;height:9px;border-radius:2px}
.map{width:100%;height:auto;display:block;border:2px solid ${ap.bg};border-radius:3px}
.legend{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:11px;margin:8px 0 0}.hubdot{display:inline-block;width:9px;height:9px;border-radius:50%;background:#fff6d8;border:1.5px solid #2c2110;margin-right:5px}
.trend{width:100%;height:auto}.trend text{font:10px Georgia,serif;fill:#6c5c3a}
.wrap td{white-space:normal;text-align:left;font-size:11px}.wrap tbody th{width:26%;vertical-align:top}
.forces{font-size:10px}.forces th,.forces td{padding:3px 2px}.forces thead th{font-size:7px;letter-spacing:0}
.foot{position:absolute;left:15mm;right:15mm;bottom:8mm;font-size:9px;letter-spacing:.14em;text-transform:uppercase;color:#8a7a56;display:flex;justify-content:space-between}
`;
  const foot = (n: number) => `<div class="foot"><span>${esc(ap.body)} · ${esc(fac.name)} · Final war report</span><span>Page ${n}</span></div>`;

  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(fac.name)} — Final war report</title><style>${css}</style></head><body>
<section class="sheet cover">
  <div><div class="body">${esc(ap.body)}</div><div class="office">${esc(commanded.length > 1 ? `Combined command of the ${team} powers: ${listNames}` : ap.office)}</div></div>
  <div>${emblem}<h1>Final War Report</h1><div class="sub">${esc(commanded.length > 1 ? names.join(" · ") : fac.name)}</div><div class="motto">“${esc(ap.motto)}”</div></div>
  <div><div class="stamp">${verdictText}</div><div class="meta">${first.label} – ${last.label} · ${g.round} round${g.round === 1 ? "" : "s"}${dateText ? ` · filed ${esc(dateText)}` : ""}</div><div class="fine" style="margin-top:10px">A work of fiction — Iron Tide 1942</div></div>
</section>
<section class="sheet">
  <h2>The outcome</h2>
  <p><b>${verdictText}.</b> ${esc(resultLine)} You commanded ${esc(listNames)} for the ${team}.</p>
  <div class="kpis"><div class="kpi"><b>${al.vp}–${ax.vp}</b><span>Victory points (Allies–Axis)</span></div><div class="kpi"><b>${commanded.reduce((n, p) => n + row(p).regions, 0)}</b><span>Territories held</span></div><div class="kpi"><b>${mine.spent.total}</b><span>Credits spent</span></div><div class="kpi"><b>${mine.lostUnits}</b><span>Units lost</span></div></div>
  <h2>Final map</h2>
  ${mapSvg(g, opt.geometry)}
  <div class="legend">${legend}</div>
  ${foot(2)}
</section>
<section class="sheet">
  <h2>The cost of the war</h2>
  <p>Credits each power poured into the war, and what it lost in return.</p>
  <table><thead><tr><th></th><th>Units</th><th>Research</th><th>Facilities</th><th>Total spent</th><th>Units lost</th><th>Value lost</th></tr></thead><tbody>${spendRows}</tbody></table>
  <h3>Units lost by type</h3>
  ${lostRows ? `<table><thead><tr><th></th><th>${esc(fac.name)}</th><th>${team}</th><th></th></tr></thead><tbody>${lostRows}</tbody></table>` : `<p class="none">No units were lost.</p>`}
  <h3>Your battles against each opposing nation</h3>
  <table>${vsHead}<tbody>${vsRows(mine)}</tbody></table>
  <h3>The ${team} together</h3>
  <table>${vsHead}<tbody>${vsRows(warTotals(g, allies, [...foes, "N"]))}</tbody></table>
  ${foot(3)}
</section>
${recapSection ? `<section class="sheet">${recapSection}${foot(4)}</section>` : ""}
<section class="sheet">
  <h2>The war in figures</h2>
  <h3>Powers at the end</h3>
  <table><thead><tr><th></th><th>Income</th><th>Treasury</th><th>Land</th><th>VP</th><th>Hubs</th><th>Units</th><th>Value</th></tr></thead><tbody>${powersRows}</tbody></table>
  <h3>Forces by type</h3>
  <table class="forces"><thead><tr><th></th>${forcesHead}</tr></thead><tbody>${forcesRows}</tbody></table>
  <h3>Total war profit</h3>
  <table><thead><tr><th></th><th>Battles</th><th>Battle profit</th><th>Seized</th><th>Total</th></tr></thead><tbody>${profitRows}</tbody></table>
  <h3>Luck of the dice</h3>
  <table><thead><tr><th></th><th>Dice</th><th>Hits</th><th>Expected</th><th>Luck</th></tr></thead><tbody>${luckRows}</tbody></table>
  ${foot(recapSection ? 5 : 4)}
</section>
<section class="sheet">
  <h2>The course of the war</h2>
  <h3>Income by round</h3>
  ${trendSvg(g.history ?? [])}
  <div class="legend">${POWERS.map((p) => `<span>${swatch(p)}${esc(pName(p))}</span>`).join("")}</div>
  ${tech ? `<div class="wrap"><h3>Breakthroughs</h3><table><tbody>${tech}</tbody></table></div>` : ""}${abil ? `<div class="wrap"><h3>National abilities</h3><table><tbody>${abil}</tbody></table></div>` : ""}
  ${foot(recapSection ? 6 : 5)}
</section>
</body></html>`;
}
