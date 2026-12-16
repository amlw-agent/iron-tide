import type React from "react";
import { memo, useMemo } from "react";
import { facilityMap, facilityDamage, facilityMax, hubCapacity, powerTeam, RULES, type GameState, type PowerId, type UnitType } from "@game/engine";
import { regionGeo, seaAnchors, W } from "./geo";
import { PIECE_DEFS } from "./pieces";
import { CHIP_GLYPH, CHIP_GLYPH_STYLE } from "./chipGlyphs";

/** Original unit glyphs on a 16x16 grid, drawn with currentColor. */
export const GLYPH: Record<UnitType, React.JSX.Element> = {
  infantry: <><circle cx="9.8" cy="3.1" r="1.6" /><path d="M8.1 2.8a1.9 1.9 0 0 1 3.8 0z" /><path d="M8.3 5.1h3.4l.9 5.3-1.2.2.2 4.4H9.9L9.3 11.8 8.2 15H6.8l.6-4.5z" /><rect x="0.8" y="6.2" width="10.4" height="1.25" rx=".4" /><path d="M9.4 5.7h2.4l.4 2.9H9.7z" /><path d="M4.6 7.4 8.6 6.3l.5 1.5-4.2 1.3z" /><rect x="0.8" y="5.6" width="1.1" height="0.9" /></>,
  artillery: <><circle cx="5" cy="11.2" r="2.7" /><path d="M5 9.6 12.6 4l1.2 1.9L7 11.4z" /><rect x="8.5" y="11.5" width="5.5" height="1.6" rx=".6" /></>,
  tank: <><path d="M1.6 10h12.8l-1.6 3.4H3.2z" /><rect x="4.6" y="6.6" width="5.6" height="3.2" rx=".8" /><rect x="10" y="7.5" width="5" height="1.3" /></>,
  mobile_aa_gun: <><circle cx="4.6" cy="14.1" r="1.4" /><circle cx="11.4" cy="14.1" r="1.4" /><rect x="2.4" y="11.6" width="11.2" height="1.6" rx=".7" /><circle cx="8" cy="10" r="1.9" /><path d="M6.4 9 4.6 3.2l1.5-.4 2.2 6zM9.6 9l1.8-6.2 1.5.4-2 6z" /></>,
  aa_gun: <><rect x="2.4" y="12.8" width="11.2" height="1.8" rx=".7" /><circle cx="8" cy="11.2" r="2.3" /><path d="M6.1 10 3.9 2.9l1.7-.5 2.7 7zM9.9 10l2.2-7.1 1.7.5-2.4 7z" /></>,
  fighter: <path d="M8 1l1.2 5 5.8 3.6v1.5l-5.8-1.6-.4 3.6 2 1.4v1L8 14.2l-2.8.3v-1l2-1.4-.4-3.6L1 11.1V9.6L6.8 6z" />,
  bomber: <><path d="M8 1l1.3 4 6.2 3.2v2l-6.2-1-.5 3 2.4 1.5v1.2L8 14.4l-3.2.5v-1.2l2.4-1.5-.5-3-6.2 1v-2L6.7 5z" /><circle cx="4.2" cy="8.6" r="1.1" /><circle cx="11.8" cy="8.6" r="1.1" /></>,
  submarine: <><ellipse cx="8" cy="10" rx="7" ry="2.7" /><rect x="5.8" y="5.8" width="3.8" height="3.4" rx=".8" /><rect x="9" y="3.8" width="1" height="2.4" /></>,
  destroyer: <><path d="M1 9.4h14l-2.2 3.8H3.2z" /><rect x="5.6" y="6.2" width="4.4" height="3.2" rx=".6" /><rect x="10.8" y="7.2" width="2" height="2.2" /></>,
  cruiser: <><path d="M.8 9.6h14.4l-2.2 3.8H3z" /><rect x="3" y="7.2" width="3" height="2.4" rx=".5" /><rect x="10" y="7.2" width="3" height="2.4" rx=".5" /><rect x="6.6" y="4.8" width="2.8" height="4.8" rx=".6" /></>,
  carrier: <><rect x="1" y="7.6" width="14" height="2" rx=".5" /><path d="M2 9.6h12l-1.6 3.6H3.6z" /><rect x="10.2" y="4.4" width="2.2" height="3.2" /></>,
  battleship: <><path d="M.6 10h14.8l-1.8 3.6H2.4z" /><rect x="2.6" y="7.4" width="3" height="2.6" rx=".5" /><rect x="10.4" y="7.4" width="3" height="2.6" rx=".5" /><rect x="6.4" y="3.6" width="3.2" height="6.4" rx=".6" /></>,
  transport: <><path d="M1.2 10.4h13.6l-2 3H3.2z" /><rect x="3.4" y="6.4" width="3.2" height="3.4" /><rect x="7.4" y="6.4" width="3.2" height="3.4" /><rect x="11.2" y="4.6" width="1.8" height="5.2" /></>,
};
export const ORDER: UnitType[] = ["infantry", "artillery", "tank", "aa_gun", "mobile_aa_gun", "fighter", "bomber", "submarine", "destroyer", "cruiser", "carrier", "battleship", "transport"];
const NAME: Record<UnitType, string> = {
  infantry: "Infantry", artillery: "Artillery", tank: "Tank", aa_gun: "Anti Air Gun", mobile_aa_gun: "Mobile Anti Air Gun", fighter: "Fighter", bomber: "Bomber",
  submarine: "Submarine", destroyer: "Destroyer", cruiser: "Cruiser", carrier: "Carrier", battleship: "Battleship", transport: "Transport",
};

interface Item { owner: PowerId | "N"; type: UnitType | null; n: number; cargo: number; dmg: number; cargoBy: (PowerId | "N")[] }
interface Placed { sc: number; loc: string; ax: number; ay: number; x: number; y: number; w: number; h: number; items: Item[]; slots: { x: number; w: number; y: number }[]; alt?: Placed }

interface Props { game: GameState; k: number; ppu: number; color: (p: PowerId | "N") => string; detail: boolean }

const GAP = 3;
/** Reference map-pane width (CSS px) the chip sizes were tuned on; smaller panes (tablets, phones) shrink chips to match. */
const REF_PANE = 1080;
const CHIP_W = 40, CHIP_H = 25;
const glyphUrl = (t: UnitType) => `${import.meta.env.BASE_URL}glyphs/${t === "mobile_aa_gun" ? "aa_gun" : t}.png`;
const darkGlyph = (c: string) => c.toLowerCase() === "#d4a017";

function UnitLayerBase({ game, k, ppu, color, detail }: Props) {
  const s = 1 / (ppu * k); // svg units per screen pixel
  const zb = Math.round(k * 4) / 4;
  // chip scale follows the pane size and (gently) the zoom, so a tablet map is never swamped
  const mScale = Math.min(1, Math.max(0.42, Math.pow((ppu * W) / REF_PANE, 1.15) * Math.pow(zb / 1.6, 0.22)));
  const chip = 0.72 + 0.28 * mScale;
  const CW = Math.round(CHIP_W * chip), CH = Math.round(CHIP_H * chip);
  const T = detail ? CH : 19;

  const groups = useMemo(() => {
    const byLoc = new Map<string, Map<string, Item>>();
    for (const u of game.units) {
      if (u.submerged && powerTeam(u.owner as PowerId) !== powerTeam(game.active)) continue; // enemy subs below the waves stay hidden
      const m = byLoc.get(u.loc) ?? new Map<string, Item>();
      byLoc.set(u.loc, m);
      if (u.loadedOn) {
        const c = game.units.find((x) => x.id === u.loadedOn);
        if (c && detail) { const it = m.get(c.owner + ":" + c.type); if (it) { it.cargo++; it.cargoBy.push(u.owner); } }
        continue;
      }
      const key = detail ? u.owner + ":" + u.type : u.owner;
      const it = m.get(key) ?? { owner: u.owner, type: detail ? u.type : null, n: 0, cargo: 0, dmg: 0, cargoBy: [] };
      it.n++; if (u.dmg > 0) it.dmg++;
      m.set(key, it);
    }
    return byLoc;
  }, [game.units, detail]);

  // per-owner totals, used where detailed chips would not fit inside a small territory
  const totals = useMemo(() => {
    const byLoc = new Map<string, Map<string, Item>>();
    for (const u of game.units) {
      if (u.loadedOn) continue;
      if (u.submerged && powerTeam(u.owner as PowerId) !== powerTeam(game.active)) continue;
      const m = byLoc.get(u.loc) ?? new Map<string, Item>();
      byLoc.set(u.loc, m);
      const it = m.get(u.owner) ?? { owner: u.owner, type: null, n: 0, cargo: 0, dmg: 0, cargoBy: [] };
      it.n++; m.set(u.owner, it);
    }
    return byLoc;
  }, [game.units]);

  const placed = useMemo(() => {
    const anchors = new Map<string, { x: number; y: number; r: number }>();
    for (const r of regionGeo) anchors.set(r.id, { x: r.x, y: r.y, r: r.size });
    for (const a of seaAnchors) anchors.set(a.id, { x: a.x, y: a.y, r: 40 });
    const out: Placed[] = [];
    const layout = (loc: string, an: { x: number; y: number; r: number }, items: Item[], det: boolean): Placed => {
      const isLand = RULES.regions[loc] !== undefined;
      // land stacks must stay inside their own territory: fewer columns when it is narrow, then shrink to fit
      const avail = isLand ? an.r * 2.3 * ppu * zb : Infinity;
      let cols = det ? Math.min(items.length, items.length > 6 ? 4 : 3) : Math.min(items.length, 4);
      if (det && isLand) while (cols > 1 && cols * (CW + GAP) > avail * 1.2) cols--;
      const slots: Placed["slots"] = [];
      let rows = 0;
      const rowW: number[] = [];
      items.forEach((it, i) => {
        const row = Math.floor(i / cols); rows = Math.max(rows, row + 1);
        const w = det ? CW : Math.max(T, 9 + String(it.n).length * 6.5);
        rowW[row] = (rowW[row] ?? 0) + w + (i % cols ? GAP : 0);
        slots.push({ x: 0, w, y: row * (T + GAP) });
      });
      items.forEach((_, i) => {
        const row = Math.floor(i / cols); const sl = slots[i]!;
        let x = 0; for (let j = row * cols; j < i; j++) x += slots[j]!.w + GAP;
        sl.x = x + (Math.max(...rowW) - rowW[row]!) / 2;
      });
      const wmax = Math.max(...rowW);
      const sc = det && isLand ? Math.min(1, Math.max(0.6, (avail * 1.2) / wmax)) : 1;
      const dy = (isLand ? (detail ? 26 : 14) : 8) * s;
      return { sc, loc, ax: an.x, ay: an.y, x: an.x - (wmax * sc / 2) * s, y: an.y + dy, w: wmax * sc * s, h: (rows * (T + GAP) - GAP) * sc * s, items, slots };
    };
    for (const [loc, m] of groups) {
      const an = anchors.get(loc); if (!an) continue;
      const items = [...m.values()].sort((a, b) => a.owner.localeCompare(b.owner) || ORDER.indexOf(a.type ?? "infantry") - ORDER.indexOf(b.type ?? "infantry"));
      if (!items.length) continue;
      const p = layout(loc, an, items, detail);
      // where detailed chips would collide with a neighbour, the land stack collapses to per-owner totals
      if (detail && RULES.regions[loc] !== undefined) {
        const tm = totals.get(loc);
        if (tm) p.alt = layout(loc, an, [...tm.values()].sort((a, b) => a.owner.localeCompare(b.owner)), false);
      }
      out.push(p);
    }
    // resolve overlaps: biggest clusters first, then ring-search for a free spot
    out.sort((a, b) => b.w * b.h - a.w * a.h);
    const PAD = detail ? 7 : 3;
    const taken: Placed[] = [];
    const facIds = new Set(Object.keys(facilityMap(game)));
    const boxes: (Placed & { own: string })[] = regionGeo.map((r) => {
      if (!detail) { // production / star / facility markers sit in a row on the anchor; totals keep clear of it
        const wide = facIds.has(r.id) || RULES.regions[r.id]!.vp > 0;
        return { sc: 1, own: r.id, loc: "", ax: 0, ay: 0, x: r.x - 11 * s, y: r.y - 9 * s, w: (wide ? 78 : 30) * s, h: 22 * s, items: [], slots: [] };
      }
      const w = (RULES.regions[r.id]!.name.length * 7 + 10) * s;
      return { sc: 1, own: r.id, loc: "", ax: 0, ay: 0, x: r.x - w / 2 - 4 * s, y: r.y - 26 * s, w: w + 8 * s, h: 42 * s, items: [], slots: [] };
    });
    let cur = "";
    const collapsed = new Set<string>();
    const hit = (a: Placed, x: number, y: number) => boxes.some((b) => b.own !== cur && x - PAD * s < b.x + b.w && x + a.w + PAD * s > b.x && y - PAD * s < b.y + b.h && y + a.h + PAD * s > b.y) || taken.some((b) => x - PAD * s < b.x + b.w + PAD * s && x + a.w + PAD * s > b.x - PAD * s && y - PAD * s < b.y + b.h + PAD * s && y + a.h + PAD * s > b.y - PAD * s);
    for (const p of out) {
      cur = p.loc;
      if (p.alt && hit(p, p.x, p.y)) { const alt = p.alt; Object.assign(p, alt, { alt: undefined }); collapsed.add(p.loc); }
      if (hit(p, p.x, p.y) && (!detail || RULES.regions[p.loc] === undefined || collapsed.has(p.loc))) {
        let best: { x: number; y: number } | null = null;
        search: for (let ring = 1; ring <= (RULES.regions[p.loc] !== undefined ? 2 : 5); ring++) {
          for (let a = 0; a < 24; a++) {
            const ang = (a / 24) * Math.PI * 2 + Math.PI / 2;
            const x = p.x + Math.cos(ang) * (p.w * 0.5 + ring * T * s * 0.75) * (ring > 2 ? 1.2 : 1);
            const y = p.y + Math.sin(ang) * (p.h * 0.5 + ring * T * s * 0.6);
            if (!hit(p, x, y)) { best = { x, y }; break search; }
          }
        }
        if (best) { p.x = best.x; p.y = best.y; }
      }
      taken.push(p);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groups, totals, zb, ppu, detail, mScale, game.facilities]);

  const facs = useMemo(() => Object.keys(facilityMap(game)).map((id) => {
    const r = regionGeo.find((g) => g.id === id); if (!r || !RULES.regions[id]) return null;
    const dmg = facilityDamage(game, id);
    return { id, x: r.x, y: r.y, vp: RULES.regions[id]!.vp, owner: game.owners[id] as PowerId | "N", cap: hubCapacity(game, id), max: facilityMax(game, id), dmg };
  }).filter(Boolean) as { id: string; x: number; y: number; vp: number; owner: PowerId | "N"; cap: number; max: number; dmg: number }[], [game.owners, game.facilities]);

  return (
    <g pointerEvents="none" className="ulayer">
      <defs dangerouslySetInnerHTML={{ __html: PIECE_DEFS }} />
      {facs.map((f) => {
        const txt = f.dmg ? `${f.cap}/${f.max}` : String(f.max);
        const w = 20 + txt.length * 6.2;
        return (
          <g key={"f" + f.id} transform={`translate(${f.x + ((k < 1.6 ? 6 : 9) + (f.vp ? (k < 1.6 ? 7.5 : 10.5) : 0) + 4 + w / 2) * s} ${f.y + 3 * s}) scale(${s})`}>
            <title>{`Industrial facility: capacity ${f.cap} of ${f.max}${f.dmg ? ` (${f.dmg} damage)` : ""}`}</title>
            <rect x={-w / 2} y={-8} width={w} height={16} rx={5} className={`fchip ${f.dmg ? "hurt" : ""}`} />
            <g transform={`translate(${-w / 2 + 4} -6) scale(.75)`} className="fglyph"><path d="M0 16V6l5 3V6l5 3V2h5v14z" /><rect x="10.5" y="-2" width="2" height="4" /></g>
            <text x={w / 2 - 5} y={3.6} className="fchip-t" textAnchor="end">{txt}</text>
          </g>
        );
      })}
      {placed.map((p) => {
        const far = detail && Math.hypot(p.x + p.w / 2 - p.ax, p.y + p.h / 2 - p.ay) > (T + 22) * s;
        return (
          <g key={p.loc}>
            {far && <g><line x1={p.ax} y1={p.ay} x2={p.x + p.w / 2} y2={p.y + p.h / 2} className="uleader" strokeWidth={1 * s} /><circle cx={p.ax} cy={p.ay} r={2.2 * s} className="uleaderdot" /></g>}
            <g transform={`translate(${p.x} ${p.y}) scale(${s * p.sc})`}>
              {[0, 1].flatMap((pass) => p.items.map((it, i) => {
                const sl = p.slots[i]!;
                const c = color(it.owner);
                const fg = darkGlyph(c) ? "#2a1d00" : "#fff";
                const label = it.type ? `${NAME[it.type]} ×${it.n}` : `${it.n} units`;
                return (
                  <g key={`${pass}-${i}`} transform={`translate(${sl.x} ${sl.y})`}>
                    {pass === 0 && <title>{label}</title>}
                    {pass === 0 && (it.type ? (
                      <g color={c}>
                        <>
                          <rect x={1} y={2.2} width={sl.w} height={CH - 2} rx={5} fill="rgba(20,14,6,.34)" />
                          <rect x={.5} y={.5} width={sl.w - 1} height={CH - 2} rx={5} fill="currentColor" className="utok" />
                          <rect x={.5} y={.5} width={sl.w - 1} height={CH - 2} rx={5} fill="url(#pc-sheen)" />
                          <svg x={2.5} y={1.5} width={sl.w - 5} height={CH - 5} viewBox="0 0 40 22" preserveAspectRatio="xMidYMid meet"><g dangerouslySetInnerHTML={{ __html: `<g ${CHIP_GLYPH_STYLE}>${CHIP_GLYPH[it.type]}</g>` }} /></svg>
                        </>
                      </g>
                    ) : (
                      <g color={c}>
                        <ellipse cx={sl.w / 2 + 1} cy={T / 2 + 2.4} rx={sl.w / 2} ry={T / 2 - 1} fill="rgba(20,14,6,.32)" />
                        <rect width={sl.w} height={T - 2} y={1} rx={(T - 2) / 2} fill="currentColor" className="utok" />
                        <rect width={sl.w} height={T - 2} y={1} rx={(T - 2) / 2} fill="url(#pc-sheen)" />
                        <text x={sl.w / 2} y={T / 2 + 4} className="utot" fill={fg}>{it.n}</text>
                      </g>
                    ))}
                    {pass === 1 && it.type && it.n > 1 && (
                      <g transform={`translate(${sl.w - 3} 3)`}><circle r={7.5} className="ucnt" /><text y={3.8} className="ucnt-t">{it.n}</text></g>
                    )}
                    {pass === 1 && it.type && it.cargo > 0 && (
                      <g transform={`translate(1 ${T - 1})`}><title>{`Carrying ${it.cargo}`}</title><rect x={-1} y={-9} width={15 + (it.cargoBy.some((o) => o !== it.owner) ? 6 : 0)} height={10} rx={3} className="ucargo" /><text x={6.5} y={-1.4} className="ucargo-t">+{it.cargo}</text>{it.cargoBy.some((o) => o !== it.owner) && <circle cx={17} cy={-4} r={2.6} fill={color(it.cargoBy.find((o) => o !== it.owner)!)} stroke="#fff" strokeWidth={.6} />}</g>
                    )}
                    {pass === 1 && it.dmg > 0 && <rect x={2} y={T - 1.6} width={sl.w - 4} height={2.4} rx={1.2} fill="#b3261e" stroke="#1b140a" strokeWidth={.5} />}
                  </g>
                );
              }))}
            </g>
          </g>
        );
      })}
    </g>
  );
}
export const UnitLayer = memo(UnitLayerBase);
