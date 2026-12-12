import { memo, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPE } from "react";
import { RULES, type GameState, type PowerId } from "@game/engine";
import { buildSeaCells, regionGeo, seaAnchors, seaName, world, W, H } from "./geo";
import { UnitLayer } from "./UnitLayer";
import reliefUrl from "./data/relief.jpg";
import "@fontsource/cinzel/500.css";
import "@fontsource/cinzel/700.css";
import "@fontsource/cormorant-garamond/500-italic.css";
import "@fontsource/cormorant-garamond/600.css";

export const unitAbbr: Record<string, string> = {
  infantry: "INF", artillery: "ART", tank: "TNK", aa_gun: "AA", fighter: "FTR", bomber: "BMB",
  submarine: "SUB", destroyer: "DD", cruiser: "CA", carrier: "CV", battleship: "BB", transport: "TR",
};
const PALETTE: Record<string, string> = { J: "#d4a017", B: "#7a3fb0", G: "#4a5d73", A: "#2f9e4f", R: "#c0392b" };
export const powerColor = (p: PowerId | "N") => (p === "N" ? "#9a8f6c" : PALETTE[p] ?? RULES.factions[p].color);

interface Props {
  game: GameState;
  selected: string | null;
  sources: Set<string>;
  targets: Set<string>;
  battles: Set<string>;
  onPick: (id: string) => void;
  arrows?: { from: string; to: string; n: number; kind: "done" | "plan"; color: string }[];
  costs?: Map<string, number>;
  onHover?: (id: string | null) => void;
  focus?: { id: string; n: number } | null;
}

function MapViewBase({ game, selected, sources, targets, battles, onPick, arrows = [], costs, onHover, focus }: Props) {
  const seaCells = useMemo(() => buildSeaCells(), []);
  const [t, setT] = useState({ k: 1, x: 0, y: 0 });
  const wrap = useRef<HTMLDivElement>(null);
  const ptrs = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<{ moved: boolean; sx: number; sy: number; tx: number; ty: number; dist: number; k: number } | null>(null);

  const [ppu, setPpu] = useState(0.8);
  useLayoutEffect(() => {
    const el = wrap.current; if (!el) return;
    const ro = new ResizeObserver(() => { const r = el.getBoundingClientRect(); if (r.width) setPpu(Math.min(r.width / W, r.height / H)); });
    ro.observe(el);
    const fit = () => {
      const r = el.getBoundingClientRect();
      const k = Math.max(1, r.height / ((r.width * H) / W));
      if (r.width / r.height < 1.1 && k > 1.05) setT({ k, x: (r.width / 2) * (1 - k), y: (r.height / 2) * (1 - k) });
    };
    fit();
    return () => ro.disconnect();
  }, []);

  const clamp = (n: { k: number; x: number; y: number }, rect: DOMRect) => {
    const k = Math.min(6, Math.max(1, n.k));
    return { k, x: Math.min(0, Math.max(rect.width - rect.width * k, n.x)), y: Math.min(0, Math.max(rect.height - rect.height * k, n.y)) };
  };
  const zoomAt = (cx: number, cy: number, f: number) => {
    const rect = wrap.current!.getBoundingClientRect();
    setT((p) => {
      const k = Math.min(6, Math.max(1, p.k * f));
      const r = k / p.k;
      return clamp({ k, x: cx - (cx - p.x) * r, y: cy - (cy - p.y) * r }, rect);
    });
  };

  const down = (e: RPE) => {
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...ptrs.current.values()];
    drag.current = { moved: false, sx: e.clientX, sy: e.clientY, tx: t.x, ty: t.y, k: t.k,
      dist: pts.length === 2 ? Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y) : 0 };
  };
  const move = (e: RPE) => {
    if (!ptrs.current.has(e.pointerId) || !drag.current) return;
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const rect = wrap.current!.getBoundingClientRect();
    const pts = [...ptrs.current.values()];
    const d = drag.current;
    if (pts.length === 2) {
      const dist = Math.hypot(pts[0]!.x - pts[1]!.x, pts[0]!.y - pts[1]!.y);
      if (!d.dist) { d.dist = dist; d.k = t.k; }
      d.moved = true;
      const k = d.k * (dist / d.dist);
      const mx = (pts[0]!.x + pts[1]!.x) / 2 - rect.left, my = (pts[0]!.y + pts[1]!.y) / 2 - rect.top;
      setT((p) => { const r = Math.min(6, Math.max(1, k)) / p.k; return clamp({ k, x: mx - (mx - p.x) * r, y: my - (my - p.y) * r }, rect); });
      return;
    }
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (!d.moved && Math.abs(dx) + Math.abs(dy) > 6) { d.moved = true; try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* */ } }
    if (d.moved) setT((p) => clamp({ k: p.k, x: d.tx + dx, y: d.ty + dy }, rect));
  };
  const up = (e: RPE) => {
    ptrs.current.delete(e.pointerId);
    if (ptrs.current.size === 0) setTimeout(() => { drag.current = null; }, 0);
  };
  const clickCell = (id: string) => { if (!drag.current?.moved) onPick(id); };

  useLayoutEffect(() => {
    if (!focus) return;
    const el = wrap.current; if (!el) return;
    const r = el.getBoundingClientRect();
    const g = regionGeo.find((x) => x.id === focus.id); const a = g ? { x: g.x, y: g.y } : seaAnchors.find((x) => x.id === focus.id); if (!a) return;
    const k = Math.max(2.6, t.k);
    const bx = a.x * ppu + (r.width - W * ppu) / 2, by = a.y * ppu + (r.height - H * ppu) / 2;
    setT(clamp({ k, x: r.width / 2 - bx * k, y: r.height / 2 - by * k }, r));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.n]);

  const showLabels = t.k >= 1.25;

  const world_ = world as unknown as { land: string; lakes: string; rivers: string; graticule: string; frame: string };
  const landAll = useMemo(() => regionGeo.map((r) => r.d).join("") + world_.land, []);
  const sea = (id: string) => seaAnchors.find((a) => a.id === id)!;
  const anchor = (id: string): { x: number; y: number } => { const r = regionGeo.find((g) => g.id === id); return r ? { x: r.x, y: r.y } : sea(id); };
  const arc = (a: string, b: string, i: number) => {
    const p = anchor(a), q = anchor(b);
    const dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy) || 1;
    const off = Math.min(60, len * 0.22) * (i % 2 ? -1 : 1);
    const cx = (p.x + q.x) / 2 - (dy / len) * off, cy = (p.y + q.y) / 2 + (dx / len) * off;
    const shrink = 9 / len; // stop short of the token
    const ex = q.x - dx * shrink, ey = q.y - dy * shrink;
    return { d: `M${p.x.toFixed(1)},${p.y.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${ex.toFixed(1)},${ey.toFixed(1)}`, mx: (p.x + 2 * cx + q.x) / 4, my: (p.y + 2 * cy + q.y) / 4 };
  };
  const zoom = t.k;
  const zb = Math.round(zoom * 4) / 4;
  const labels = useMemo(() => {
    const placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
    const out = new Map<string, number>();
    for (const r of [...regionGeo].sort((a, b) => b.size - a.size)) {
      const name = RULES.regions[r.id]!.name;
      const fs = Math.max(5, Math.min(15, (r.size * 1.8) / (name.length * 0.55)));
      if (fs * zb * ppu < 7.2) continue; // too small to read at this zoom
      const w = name.length * fs * 0.52, h = fs * 1.15;
      const b = { x0: r.x - w / 2, x1: r.x + w / 2, y0: r.y - h - 3, y1: r.y + 6 };
      if (placed.some((p) => b.x0 < p.x1 && b.x1 > p.x0 && b.y0 < p.y1 && b.y1 > p.y0)) continue;
      placed.push(b); out.set(r.id, fs);
    }
    return out;
  }, [zb, ppu]);

  return (
    <div className="map" ref={wrap}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
      onWheel={(e) => { const r = wrap.current!.getBoundingClientRect(); zoomAt(e.clientX - r.left, e.clientY - r.top, e.deltaY < 0 ? 1.15 : 1 / 1.15); }}>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" className="mapsvg" style={{ transform: `translate(${t.x}px,${t.y}px) scale(${t.k})` }}>
        <defs>
          <radialGradient id="ocean" cx="50%" cy="45%" r="75%"><stop offset="0%" stopColor="#bcd3d6" /><stop offset="100%" stopColor="#8fb1bb" /></radialGradient>
          <marker id="arr-done" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="#1b140a" /></marker>
          <marker id="arr-plan" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse"><path d="M0 0 L10 5 L0 10 z" fill="#b9791a" /></marker>
          <filter id="paper" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.9" numOctaves="2" seed="4" result="n" /><feColorMatrix in="n" type="matrix" values="0 0 0 0 0.35  0 0 0 0 0.27  0 0 0 0 0.12  0 0 0 0.16 0" /></filter>
          <pattern id="p-mtn" width="14" height="12" patternUnits="userSpaceOnUse"><path d="M2 9 L5 3 L8 9 M7 9 L10 5 L13 9" fill="none" stroke="#6b5636" strokeWidth=".9" opacity=".55" /></pattern>
          <pattern id="p-des" width="9" height="9" patternUnits="userSpaceOnUse"><circle cx="2" cy="2" r=".7" fill="#a5844a" opacity=".6" /><circle cx="6.5" cy="6" r=".6" fill="#a5844a" opacity=".5" /></pattern>
          <pattern id="p-jun" width="12" height="12" patternUnits="userSpaceOnUse"><path d="M3 8 q1.5-4 3 0 M8 4 q1.5-4 3 0" fill="none" stroke="#3f6a3a" strokeWidth=".9" opacity=".5" /></pattern>
          <pattern id="p-for" width="12" height="12" patternUnits="userSpaceOnUse"><path d="M3 9 l2-5 l2 5 z M9 5 l1.5-4 l1.5 4 z" fill="#4c7a4a" opacity=".35" /></pattern>
          <pattern id="p-tun" width="10" height="10" patternUnits="userSpaceOnUse"><path d="M1 3 h3 M6 7 h3" stroke="#8aa0a8" strokeWidth=".8" opacity=".6" /></pattern>
        </defs>
        <clipPath id="landclip"><path d={landAll} /></clipPath>
        <rect width={W} height={H} fill="url(#ocean)" />
        <path d={world_.graticule} className="grat" />
        {/* coastal shallows */}
        <path d={landAll} className="shoal3" /><path d={landAll} className="shoal2" /><path d={landAll} className="shoal1" />
        <path d={landAll} className="landshadow" transform="translate(1.2 2)" />
        {/* sea zones */}
        <g>{seaCells.map((c) => (
          <path key={c.id} data-id={c.id} d={c.path} className={`cell sea ${selected === c.id ? "sel" : ""} ${targets.has(c.id) ? "tgt" : ""} ${sources.has(c.id) ? "src" : ""} ${battles.has(c.id) ? "bat" : ""}`}
            onClick={() => clickCell(c.id)} />
        ))}</g>
        {/* land */}
        <path d={world_.land} className="wild" />
        {regionGeo.map((r) => <path key={r.id} d={r.d} className={`parch t-${RULES.regions[r.id]!.terrain}`} pointerEvents="none" />)}
        <image href={reliefUrl} x={0} y={0} width={W} height={H} preserveAspectRatio="none" className="relief" clipPath="url(#landclip)" pointerEvents="none" />
        {regionGeo.map((r) => {
          const o = game.owners[r.id] as PowerId | "N";
          const isSel = selected === r.id, isT = targets.has(r.id), isS = sources.has(r.id), isB = battles.has(r.id);
          return (
            <g key={r.id} onClick={() => clickCell(r.id)} onPointerEnter={() => onHover?.(r.id)} onPointerLeave={() => onHover?.(null)}>
              {o !== "N" && <path d={r.d} className="tint" style={{ fill: powerColor(o) }} />}
              <path d={r.d} data-id={r.id} className={`rborder ${o === "N" ? "neutral" : ""} ${isSel ? "sel" : ""} ${isT ? "tgt" : ""} ${isS ? "src" : ""} ${isB ? "bat" : ""}`}
                style={o === "N" ? undefined : { stroke: powerColor(o) }} />
            </g>
          );
        })}
        <path d={world_.lakes} className="lake" /><path d={world_.rivers} className="river" />
        <rect width={W} height={H} filter="url(#paper)" pointerEvents="none" />
        {/* labels */}
        <g pointerEvents="none">
          {seaAnchors.map((a) => <text key={a.id} x={a.x} y={a.y - 6} className="sname" fontSize={11}>{seaName(a.id)}</text>)}
          {regionGeo.map((r) => {
            const reg = RULES.regions[r.id]!;
            const fs = labels.get(r.id);
            if (!fs) return null;
            return <text key={r.id} x={r.x} y={r.y - 3} className="rname" fontSize={fs}>{reg.name}</text>;
          })}
        </g>
        <g pointerEvents="none" className="arrows">
          {arrows.map((a, i) => {
            const { d, mx, my } = arc(a.from, a.to, i);
            return (
              <g key={`${a.from}-${a.to}-${a.kind}`}>
                <path d={d} className={`arrow ${a.kind}`} style={{ stroke: a.kind === "done" ? a.color : undefined }} markerEnd={`url(#arr-${a.kind === "plan" ? "plan" : "done"})`} />
                <g transform={`translate(${mx} ${my})`}><circle r={6.5} className="abadge" /><text className="atext" y={2.6} fontSize={7.5}>{a.n}</text></g>
              </g>
            );
          })}
          {costs && [...costs.entries()].map(([id, c]) => { const p = anchor(id); return <g key={id} transform={`translate(${p.x + 11} ${p.y - 12})`}><rect x={-7} y={-7} width={14} height={14} rx={3} className="costbadge" /><text className="costtext" y={3} fontSize={8}>{c}</text></g>; })}
        </g>
        <g pointerEvents="none">
          {regionGeo.map((r) => {
            const reg = RULES.regions[r.id]!;
            return (
              <g key={r.id} transform={`translate(${r.x} ${r.y})`}>
                {r.size < 9 && <circle r={9} className="isle" style={{ fill: powerColor(game.owners[r.id] as PowerId | "N") }} />}
                <g transform={`translate(0 ${r.size * zoom < 14 ? -14 : 4})`} className="prod">
                  <circle cx={0} r={4.4} className="coin" /><text x={0} y={2.6} className="coin-t" fontSize={6.6}>{reg.income}</text>
                </g>
              </g>
            );
          })}
        </g>
        <UnitLayer game={game} k={t.k} ppu={ppu} color={powerColor} detail={t.k >= 1.6} />
        <g pointerEvents="none">
          {regionGeo.filter((r) => RULES.regions[r.id]!.vp > 0).map((r) => {
            const sc = Math.min(3, Math.max(1, 1.5 / (t.k * ppu)));
            return (
              <g key={r.id} transform={`translate(${r.x} ${r.y - 9 * sc}) scale(${sc})`} className="vpmed">
                <circle r={11} className="vphalo" />
                <circle r={7.6} className="vpdisc" style={{ stroke: powerColor(game.owners[r.id] as PowerId | "N") }} />
                <path className="vpstar5" d="M0,-5.2 L1.5,-1.6 L5.3,-1.5 L2.3,0.9 L3.3,4.6 L0,2.5 L-3.3,4.6 L-2.3,0.9 L-5.3,-1.5 L-1.5,-1.6 Z" />
              </g>
            );
          })}
        </g>
        {/* neatline + cartouche */}
        <rect x={4} y={4} width={W - 8} height={H - 8} className="neat" pointerEvents="none" />
        <rect x={9} y={9} width={W - 18} height={H - 18} className="neat2" pointerEvents="none" />
        <g transform={`translate(${W - 330} ${H - 70})`} pointerEvents="none">
          <rect width={310} height={52} rx={3} className="cart" />
          <text x={155} y={24} className="cart-t" fontSize={19}>THE IRON TIDE</text>
          <text x={155} y={42} className="cart-s" fontSize={11}>An Atlas of the World at War</text>
        </g>
        <text x={20} y={H - 16} className="credit" fontSize={8} pointerEvents="none">Coastlines and borders: Natural Earth (public domain)</text>
      </svg>
      <div className="maplegend"><span className="vpmini">★</span> Victory point territory <span className="coinmini">3</span> Production</div>
      <div className="zoomctl">
        <button aria-label="zoom in" onClick={() => { const r = wrap.current!.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, 1.4); }}>+</button>
        <button aria-label="zoom out" onClick={() => { const r = wrap.current!.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, 1 / 1.4); }}>−</button>
      </div>
    </div>
  );
}
export const MapView = memo(MapViewBase);
