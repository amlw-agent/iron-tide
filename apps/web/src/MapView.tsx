import { powerColor as designPowerColor } from "@game/design";
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type PointerEvent as RPE } from "react";
import { RULES, arcticFrozen, isIceZone, type GameState, type PowerId } from "@game/engine";
import { buildSeaCells, regionGeo, seaAnchors, seaName, world, W, H } from "./geo";
import { UnitLayer } from "./UnitLayer";
import { BarrierLayer, CanalLayer, CapitalLayer, ControlLayer } from "./MapMarkers";
import { MAX_ZOOM, clampCam, fitCam, flingStep, minZoom, wrapX as wrapCamX, type View } from "./mapCamera";
import reliefUrl from "./data/relief.jpg";
import "@fontsource/cinzel/500.css";
import "@fontsource/cinzel/700.css";
import "@fontsource/cormorant-garamond/500-italic.css";
import "@fontsource/cormorant-garamond/600.css";

export const unitAbbr: Record<string, string> = {
  infantry: "INF", artillery: "ART", tank: "TNK", aa_gun: "AA", mobile_aa_gun: "MAA", fighter: "FTR", bomber: "BMB",
  submarine: "SUB", destroyer: "DD", cruiser: "CA", carrier: "CV", battleship: "BB", transport: "TR",
};
export const powerColor = (p: PowerId | "N") => designPowerColor(p);

export interface Arrow { from: string; to: string; n: number; kind: "done" | "plan" | "ghost"; color: string; cargo?: Record<string, number>; aboard?: Record<string, number> }
interface Props {
  game: GameState;
  selected: string | null;
  sources: Set<string>;
  targets: Set<string>;
  battles: Set<string>;
  onPick: (id: string) => void;
  arrows?: Arrow[];
  /** A numbered transport-leg badge was tapped: where, in screen pixels. */
  onBadge?: (a: Arrow, x: number, y: number) => void;
  /** locations holding aircraft that still need a safe landing */
  warn?: Set<string>;
  costs?: Map<string, number>;
  onHover?: (id: string | null) => void;
  focus?: { id: string; n: number } | null;
}

interface BaseProps { owners: GameState["owners"]; selected: string | null; targets: Set<string>; sources: Set<string>; battles: Set<string>; frozen: boolean; seaCells: ReturnType<typeof buildSeaCells>; click: (id: string) => void; hover: (id: string | null) => void; landAll: string; shoal: string | null }
/** Coastal shallows are baked once into a bitmap: three wide strokes of the whole coastline are far too expensive to re-rasterise every time the camera settles. */
function useShoal(landAll: string) {
  const [shoal, setShoal] = useState<string | null>(null);
  useEffect(() => {
    const sc = 1.25, c = document.createElement("canvas"); c.width = Math.round(W * sc); c.height = Math.round(H * sc);
    const g = c.getContext("2d"); if (!g) return;
    const path = new Path2D(landAll); g.scale(sc, sc); g.lineJoin = "round"; g.strokeStyle = "#d6e6e4";
    // the world wraps east-west: stroke the coast on both neighbours too so shallows continue across the seam
    for (const [w, a] of [[28, 0.14], [14, 0.28], [6, 0.55]] as const) { g.lineWidth = w; g.globalAlpha = a; for (const dx of [-W, 0, W]) { g.save(); g.translate(dx, 0); g.stroke(path); g.restore(); } }
    c.toBlob((b) => { if (b) setShoal(URL.createObjectURL(b)); });
  }, [landAll]);
  return shoal;
}
const BaseLayer = memo(function BaseLayer({ owners, selected, targets, sources, battles, frozen, seaCells, click, hover, landAll, shoal }: BaseProps) {
  const world_ = world as unknown as { land: string; lakes: string; rivers: string; graticule: string; frame: string };
  return (
    <>
        <rect width={W} height={H} fill="url(#ocean)" />
        <path d={world_.graticule} className="grat" />
        {/* coastal shallows */}
        {shoal && <image href={shoal} x={0} y={0} width={W} height={H} preserveAspectRatio="none" pointerEvents="none" />}
        <path d={landAll} className="landshadow" transform="translate(1.2 2)" />
        {/* sea zones */}
        <g>{seaCells.map((c) => (
          <g key={c.id}>
            <path data-id={c.id} d={c.path} className={`cell sea fillonly ${selected === c.id ? "sel" : ""} ${targets.has(c.id) ? "tgt" : ""} ${sources.has(c.id) ? "src" : ""} ${battles.has(c.id) ? "bat" : ""} ${frozen && isIceZone(c.id) ? "frozen" : ""}`}
              onClick={() => click(c.id)} />
            <path d={c.edge} className={`cell sea edge ${selected === c.id ? "sel" : ""} ${targets.has(c.id) ? "tgt" : ""} ${sources.has(c.id) ? "src" : ""} ${battles.has(c.id) ? "bat" : ""} ${frozen && isIceZone(c.id) ? "frozen" : ""}`} pointerEvents="none" />
          </g>
        ))}</g>
        {/* land */}
        <path d={world_.land} className="wild" />
        {regionGeo.map((r) => <path key={r.id} d={r.d} className={`parch t-${RULES.regions[r.id]!.terrain}`} pointerEvents="none" />)}
        <image href={reliefUrl} x={0} y={0} width={W} height={H} preserveAspectRatio="none" className="relief" clipPath="url(#landclip)" pointerEvents="none" />
        {regionGeo.map((r) => {
          const o = owners[r.id] as PowerId | "N";
          const isSel = selected === r.id, isT = targets.has(r.id), isS = sources.has(r.id), isB = battles.has(r.id);
          return (
            <g key={r.id} onClick={() => click(r.id)} onPointerEnter={() => hover(r.id)} onPointerLeave={() => hover(null)}>
              {o !== "N" && <path d={r.d} className="tint" style={{ fill: powerColor(o) }} />}
              <path d={r.d} className="rhit" />
              {r.size < 9 && <circle cx={r.x} cy={r.y} r={12} className="rhit" />}
              <path d={r.d} data-id={r.id} className={`rborder ${o === "N" ? "neutral" : ""} ${isSel ? "sel" : ""} ${isT ? "tgt" : ""} ${isS ? "src" : ""} ${isB ? "bat" : ""}`}
                style={o === "N" ? undefined : { stroke: powerColor(o) }} />
            </g>
          );
        })}
        <path d={world_.lakes} className="lake" /><path d={world_.rivers} className="river" />
    </>
  );
});

function MapViewBase({ game, selected, sources, targets, battles, onPick, arrows = [], onBadge, warn, costs, onHover, focus }: Props) {
  const seaCells = useMemo(() => buildSeaCells(), []);
  type T = { k: number; x: number; y: number };
  const [t, setTState] = useState<T>({ k: 1, x: 0, y: 0 });
  const tRef = useRef<T>(t);
  const svgRef = useRef<SVGSVGElement>(null);
  /** Scale the SVG is laid out at. At rest the camera zoom is baked into the SVG's size so it is rasterised sharply at
      device resolution (a CSS-scaled layer stays blurry on high-DPR WebKit); while moving only a GPU transform relative to it is used. */
  const kb = useRef(0);
  if (!kb.current) kb.current = t.k;
  const camStyle = (n: T, moving: boolean): React.CSSProperties => ({ width: `${kb.current * 100}%`, height: `${kb.current * 100}%`, transform: moving ? `translate3d(${n.x}px,${n.y}px,0) scale(${n.k / kb.current})` : `translate(${n.x}px,${n.y}px)`, ["--ik" as string]: kb.current / n.k });
  const wrap = useRef<HTMLDivElement>(null);
  const raf = useRef(0), commit = useRef(0), fling = useRef(0);
  /** Camera updates are imperative (GPU transform in one rAF per frame); React state, labels and tokens
      only re-layout once the gesture settles, so panning and zooming never re-render the SVG tree. */
  const autoFit = useRef(true); // true until the player pans or zooms; the initial world fit then follows pane resizes
  const ppuRef = useRef(0.8);
  /** The viewport for the camera math (mapCamera.ts): its size and pixels per map unit at zoom 1. */
  const view = (): View => { const el = wrap.current; return { w: el?.clientWidth || 1, h: el?.clientHeight || 1, ppu: ppuRef.current }; };
  const WORLD = { W, H };
  /** Smallest zoom: the world must span the whole viewport so no territory shows twice at once (endless scrolling still works). */
  const minK = () => (wrap.current ? minZoom(view(), WORLD) : 1);
  /** The world is one cylinder: panning east or west never stops (mapCamera.wrapX). */
  const wrapX = (x: number, k: number) => (wrap.current ? wrapCamX(x, k, view(), WORLD) : x);
  const setT = (v: T | ((p: T) => T), auto = false) => {
    if (!auto) autoFit.current = false;
    const raw = typeof v === "function" ? v(tRef.current) : v;
    const next = { ...raw, x: wrapX(raw.x, raw.k) };
    tRef.current = next;
    wrap.current?.classList.add("moving");
    if (!raf.current) raf.current = requestAnimationFrame(() => {
      raf.current = 0; const n = tRef.current;
      if (svgRef.current) { const sv = svgRef.current; sv.style.transform = `translate3d(${n.x}px,${n.y}px,0) scale(${n.k / kb.current})`; sv.style.setProperty("--ik", String(kb.current / n.k)); }
    });
    clearTimeout(commit.current);
    commit.current = window.setTimeout(() => {
      const n = tRef.current, sv = svgRef.current;
      kb.current = n.k;
      if (sv) { sv.style.width = sv.style.height = `${n.k * 100}%`; sv.style.transform = `translate(${n.x}px,${n.y}px)`; sv.style.setProperty("--ik", "1"); }
      wrap.current?.classList.remove("moving"); setTState(n);
    }, 140);
  };
  const ptrs = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<{ moved: boolean; sx: number; sy: number; tx: number; ty: number; dist: number; k: number; touch: boolean; lx: number; ly: number; lt: number; vx: number; vy: number } | null>(null);

  const [ppu, setPpu] = useState(0.8);
  const [boxW, setBoxW] = useState(1000);
  /** The starting view; also the Recentre button (and the 0 / Home keys), which hands the camera back to the auto fit. */
  const fit = () => { if (!wrap.current) return; autoFit.current = true; setT(fitCam(view(), WORLD), true); };
  useLayoutEffect(() => {
    const el = wrap.current; if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect(); if (!r.width) return;
      ppuRef.current = Math.min(r.width / W, r.height / H); setPpu(ppuRef.current); setBoxW(r.width);
      if (autoFit.current) fit(); else { cancelAnimationFrame(fling.current); setT((p) => clampCam(p, view(), WORLD)); } // a resized pane re-applies the bounds
    });
    ro.observe(el);
    fit();
    return () => ro.disconnect();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Bounds by the world's rendered extent (mapCamera.clampCam): never dragged, pinched or flung off the screen. */
  const clamp = (n: { k: number; x: number; y: number }, _rect?: DOMRect) => clampCam(n, view(), WORLD);
  const zoomAt = (cx: number, cy: number, f: number) => {
    const rect = wrap.current!.getBoundingClientRect();
    setT((p) => {
      const k = Math.min(MAX_ZOOM, Math.max(minK(), p.k * f));
      const r = k / p.k;
      return clamp({ k, x: cx - (cx - p.x) * r, y: cy - (cy - p.y) * r }, rect);
    });
  };

  const down = (e: RPE) => {
    ptrs.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const pts = [...ptrs.current.values()];
    cancelAnimationFrame(fling.current);
    const tt = tRef.current;
    drag.current = { moved: false, sx: e.clientX, sy: e.clientY, tx: tt.x, ty: tt.y, k: tt.k, touch: e.pointerType !== "mouse", lx: e.clientX, ly: e.clientY, lt: performance.now(), vx: 0, vy: 0,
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
      if (!d.dist) { d.dist = dist; d.k = tRef.current.k; }
      d.moved = true;
      const k = d.k * (dist / d.dist);
      const mx = (pts[0]!.x + pts[1]!.x) / 2 - rect.left, my = (pts[0]!.y + pts[1]!.y) / 2 - rect.top;
      setT((p) => { const r = Math.min(MAX_ZOOM, Math.max(minK(), k)) / p.k; return clamp({ k, x: mx - (mx - p.x) * r, y: my - (my - p.y) * r }, rect); });
      return;
    }
    const dx = e.clientX - d.sx, dy = e.clientY - d.sy;
    if (!d.moved && Math.abs(dx) + Math.abs(dy) > (d.touch ? 10 : 5)) { d.moved = true; try { (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId); } catch { /* */ } }
    if (d.moved) {
      const now = performance.now(), dt = Math.max(1, now - d.lt);
      d.vx = 0.7 * d.vx + 0.3 * ((e.clientX - d.lx) / dt); d.vy = 0.7 * d.vy + 0.3 * ((e.clientY - d.ly) / dt);
      d.lx = e.clientX; d.ly = e.clientY; d.lt = now;
      setT((p) => clamp({ k: p.k, x: d.tx + dx, y: d.ty + dy }, rect));
    }
  };
  const up = (e: RPE) => {
    ptrs.current.delete(e.pointerId);
    const d = drag.current;
    if (ptrs.current.size === 0 && d?.moved && performance.now() - d.lt < 80 && Math.hypot(d.vx, d.vy) > 0.25) {
      let vx = d.vx, vy = d.vy, last = performance.now();
      // the same bounds as a drag; a fling that reaches the top or bottom of the world stops there (mapCamera.flingStep)
      const step = () => {
        const now = performance.now(), dt = Math.min(48, now - last); last = now;
        const s = flingStep(tRef.current, vx, vy, dt, view(), WORLD); vx = s.vx; vy = s.vy;
        setT(s.cam);
        if (Math.hypot(vx, vy) > 0.03) fling.current = requestAnimationFrame(step);
      };
      fling.current = requestAnimationFrame(step);
    }
    if (ptrs.current.size === 0) setTimeout(() => { drag.current = null; }, 0);
  };
  /** Keyboard on the focused map: arrows pan, + and − zoom, 0 or Home recentres. Territories are chosen from the panel's
      "Units to move" list (the map's shapes are drawn several times over for the wrap-around, so they are not tab stops). */
  const keys = (e: React.KeyboardEvent) => {
    if (e.target !== e.currentTarget || e.altKey || e.ctrlKey || e.metaKey) return;
    const r = wrap.current!.getBoundingClientRect(), step = Math.round(Math.min(r.width, r.height) * 0.2);
    const pan: Record<string, [number, number]> = { ArrowLeft: [step, 0], ArrowRight: [-step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    if (pan[e.key]) { e.preventDefault(); cancelAnimationFrame(fling.current); const [dx, dy] = pan[e.key]!; setT((p) => clamp({ k: p.k, x: p.x + dx, y: p.y + dy })); }
    else if (e.key === "+" || e.key === "=") { e.preventDefault(); zoomAt(r.width / 2, r.height / 2, 1.4); }
    else if (e.key === "-" || e.key === "_") { e.preventDefault(); zoomAt(r.width / 2, r.height / 2, 1 / 1.4); }
    else if (e.key === "0" || e.key === "Home") { e.preventDefault(); cancelAnimationFrame(fling.current); fit(); }
  };
  const cb = useRef({ onPick, onHover });
  cb.current = { onPick, onHover };
  const click = useCallback((id: string) => { if (!drag.current?.moved) cb.current.onPick(id); }, []);
  const hover = useCallback((id: string | null) => cb.current.onHover?.(id), []);

  useEffect(() => {
    const el = wrap.current; if (!el) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault(); cancelAnimationFrame(fling.current);
      const r = el.getBoundingClientRect();
      const dy = e.deltaMode === 1 ? e.deltaY * 16 : e.deltaMode === 2 ? e.deltaY * 100 : e.deltaY;
      const f = Math.min(1.5, Math.max(1 / 1.5, Math.exp(-dy * (e.ctrlKey ? 0.012 : 0.0016))));
      zoomAt(e.clientX - r.left, e.clientY - r.top, f);
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => { el.removeEventListener("wheel", onWheel); clearTimeout(commit.current); cancelAnimationFrame(raf.current); cancelAnimationFrame(fling.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useLayoutEffect(() => {
    if (!focus) return;
    const el = wrap.current; if (!el) return;
    const r = el.getBoundingClientRect();
    const g = regionGeo.find((x) => x.id === focus.id); const a = g ? { x: g.x, y: g.y } : seaAnchors.find((x) => x.id === focus.id); if (!a) return;
    const k = Math.max(2.6, tRef.current.k);
    const bx = a.x * ppu + (r.width - W * ppu) / 2, by = a.y * ppu + (r.height - H * ppu) / 2;
    setT(clamp({ k, x: r.width / 2 - bx * k, y: r.height / 2 - by * k }, r));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus?.n]);

  const showLabels = t.k >= 1.25;

  const world_ = world as unknown as { land: string; lakes: string; rivers: string; graticule: string; frame: string };
  const landAll = useMemo(() => regionGeo.map((r) => r.d).join("") + world_.land, []);
  const shoal = useShoal(landAll);
  // tiles of the wrapping world that cover the viewport: from the left edge of the normalised camera, one world width each
  const nT = Math.max(2, Math.min(5, Math.ceil(boxW / (ppu * W * t.k)) + 1));
  const tiles = useMemo(() => Array.from({ length: nT }, (_, i) => i), [nT]);
  const sea = (id: string) => seaAnchors.find((a) => a.id === id)!;
  const anchor = (id: string): { x: number; y: number } => { const r = regionGeo.find((g) => g.id === id); return r ? { x: r.x, y: r.y } : sea(id); };
  const arc = (a: string, b: string, i: number) => {
    const p = anchor(a); let q = anchor(b);
    if (q.x - p.x > W / 2) q = { ...q, x: q.x - W }; else if (p.x - q.x > W / 2) q = { ...q, x: q.x + W }; // the short way round the globe
    const dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy) || 1;
    const off = (len * (ppu * t.k) < 90 ? Math.max(42, Math.min(140, 60 * sx)) : Math.min(60, len * 0.22)) * (i % 2 ? -1 : 1); // short hops (land to the transport beside it) still bow out enough to show
    const cx = (p.x + q.x) / 2 - (dy / len) * off, cy = (p.y + q.y) / 2 + (dx / len) * off;
    const shrink = 9 / len; // stop short of the token
    const ex = q.x - dx * shrink, ey = q.y - dy * shrink;
    return { d: `M${p.x.toFixed(1)},${p.y.toFixed(1)} Q${cx.toFixed(1)},${cy.toFixed(1)} ${ex.toFixed(1)},${ey.toFixed(1)}`, mx: (p.x + 2 * cx + q.x) / 4, my: (p.y + 2 * cy + q.y) / 4 };
  };
  const zoom = t.k;
  const sx = 1 / (ppu * t.k);
  const zb = Math.round(zoom * 4) / 4;
  const labels = useMemo(() => {
    const placed: { x0: number; y0: number; x1: number; y1: number }[] = [];
    const out = new Map<string, number>();
    for (const r of [...regionGeo].sort((a, b) => b.size - a.size)) {
      const name = RULES.regions[r.id]!.name;
      const fsRaw = (r.size * 1.8) / (name.length * 0.55);
      const px = Math.min(14, fsRaw * zb * ppu);
      if (px < 8.4) continue; // too small to read at this zoom
      const u = 1 / (zb * ppu), fs = px * u;
      const w = name.length * fs * 0.52 + 14 * u, h = fs * 1.1;
      const b = { x0: r.x - w / 2, x1: r.x + w / 2, y0: r.y - 12 * u - h - 3 * u, y1: r.y + 16 * u };
      if (placed.some((p) => b.x0 < p.x1 && b.x1 > p.x0 && b.y0 < p.y1 && b.y1 > p.y0)) continue;
      placed.push(b); out.set(r.id, px);
    }
    return out;
  }, [zb, ppu]);

  return (
    <div className="map" ref={wrap} tabIndex={0} role="region" aria-label="World map" aria-describedby="maphelp" onKeyDown={keys}
      onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up}
>
      <p id="maphelp" className="sr-only">Arrow keys pan, plus and minus zoom, 0 recentres. To choose territories and destinations without the map, use Units to move in the orders panel.</p>
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" className="mapsvg" ref={svgRef} style={camStyle(tRef.current, wrap.current?.classList.contains("moving") ?? false)}>
        <rect x={-2 * W} y={-H} width={(nT + 4) * W} height={3 * H} fill="#98b7bf" pointerEvents="none" />
        <clipPath id="landclip"><path d={landAll} /></clipPath>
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
        {tiles.map((j) => <g key={j} transform={`translate(${j * W} 0)`}>
        <BaseLayer owners={game.owners} selected={selected} targets={targets} sources={sources} battles={battles} frozen={arcticFrozen(game)} seaCells={seaCells} click={click} hover={hover} landAll={landAll} shoal={shoal} />
        {/* labels */}
        <g pointerEvents="none">
          {seaAnchors.map((a) => <text key={a.id} x={a.x} y={a.y - 6} className="sname" fontSize={11}>{seaName(a.id)}</text>)}
          {regionGeo.map((r) => {
            const reg = RULES.regions[r.id]!;
            const fs = labels.get(r.id);
            if (!fs) return null;
            return <text key={r.id} x={r.x} y={r.y - 12 * sx} className="rname" fontSize={fs * sx} style={{ strokeWidth: 2.6 * sx }}>{reg.name}</text>;
          })}
        </g>
        <g pointerEvents="none" className="arrows">
          {arrows.map((a, i) => {
            const { d, mx, my } = arc(a.from, a.to, i);
            return (
              <g key={`${a.from}-${a.to}-${a.kind}`}>
                <path d={d} className={`arrowcase ${a.kind}`} />
                <path d={d} className={`arrow ${a.kind}`} style={{ stroke: a.kind !== "plan" ? a.color : undefined }} markerEnd={`url(#arr-${a.kind === "plan" ? "plan" : "done"})`} />
                <g transform={`translate(${mx} ${my})`} className={a.cargo ? "abtn" : undefined} pointerEvents={a.cargo ? "all" : undefined} onClick={a.cargo && onBadge ? (e) => { e.stopPropagation(); onBadge(a, e.clientX, e.clientY); } : undefined}><circle r={a.cargo ? 8.5 : 6.5} className="abadge" /><text className="atext" y={2.6} fontSize={7.5}>{a.n}</text></g>
              </g>
            );
          })}
          {warn && [...warn].map((id) => { const p = anchor(id); return <g key={"w" + id} transform={`translate(${p.x - 12} ${p.y - 14})`} className="landwarn"><circle r={8} /><text y={3.5} fontSize={11}>✈!</text></g>; })}
          {costs && [...costs.entries()].map(([id, c]) => { const p = anchor(id); return <g key={id} transform={`translate(${p.x + 11} ${p.y - 12})`}><rect x={-7} y={-7} width={14} height={14} rx={3} className="costbadge" /><text className="costtext" y={3} fontSize={8}>{c}</text></g>; })}
        </g>
        <g pointerEvents="none">
          {regionGeo.map((r) => {
            const reg = RULES.regions[r.id]!;
            const rb = t.k < 1.6 ? 6 : 9, showProd = t.k >= 1.25, rowW = (showProd ? 2 * rb : 0) + (reg.vp ? 2 * rb + (showProd ? 3 : 0) : 0);
            const o = game.owners[r.id] as PowerId | "N";
            return (
              <g key={r.id} transform={`translate(${r.x} ${r.y + 5 * sx}) scale(${sx})`}>
                {r.size < 9 && <circle r={9} className="isle" style={{ fill: powerColor(o) }} />}
                {showProd && <g transform={`translate(${-rowW / 2 + rb} 0) scale(${rb / 7})`}><path className="prodhex" d="M0,-8 L7,-4 L7,4 L0,8 L-7,4 L-7,-4 Z" /><text y={3.4} className="prodnum" fontSize={10}>{reg.income}</text></g>}
                {reg.vp > 0 && (
                  <g transform={`translate(${rowW / 2 - rb} 0) scale(${rb / 7.6})`} className="vpmed">
                    <circle r={10} className="vphalo" />
                    <circle r={7.6} className="vpdisc" style={{ stroke: powerColor(o) }} />
                    <path className="vpstar5" d="M0,-5.2 L1.5,-1.6 L5.3,-1.5 L2.3,0.9 L3.3,4.6 L0,2.5 L-3.3,4.6 L-2.3,0.9 L-5.3,-1.5 L-1.5,-1.6 Z" />
                  </g>
                )}
              </g>
            );
          })}
        </g>
        <ControlLayer game={game} color={powerColor} sx={sx} detail={t.k >= 1.6} />
        <CapitalLayer game={game} color={powerColor} sx={sx} />
        <BarrierLayer game={game} sx={sx} selected={selected} />
        <CanalLayer game={game} color={powerColor} sx={sx} showText={t.k >= 4.5} />
        <UnitLayer game={game} k={t.k} ppu={ppu} color={powerColor} detail={t.k * Math.min(1, (ppu * W) / 1080) >= 2.2} />
        </g>)}
        <rect x={0} y={0} width={nT * W} height={H} filter="url(#paper)" pointerEvents="none" />
        {/* neatline + cartouche */}
        <g transform={`translate(${W - 330} ${H - 70})`} pointerEvents="none">
          <rect width={310} height={52} rx={3} className="cart" />
          <text x={155} y={24} className="cart-t" fontSize={19}>THE IRON TIDE</text>
          <text x={155} y={42} className="cart-s" fontSize={11}>An Atlas of the World at War</text>
        </g>
        <text x={20} y={H - 16} className="credit" fontSize={8} pointerEvents="none">Coastlines and borders: Natural Earth (public domain)</text>
      </svg>
      <div className="maplegend"><span className="vpmini">★</span> Victory point territory <span className="hexmini">3</span> Industrial production<span className="tokmini">4</span> Units in territory<span className="mtnmini">▲▲</span> Impassable to armies</div>
      <div className="zoomctl" onPointerDown={(e) => e.stopPropagation()}>
        <button aria-label="Zoom in" title="Zoom in (+)" onClick={() => { const r = wrap.current!.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, 1.4); }}>+</button>
        <button aria-label="Zoom out" title="Zoom out (−)" onClick={() => { const r = wrap.current!.getBoundingClientRect(); zoomAt(r.width / 2, r.height / 2, 1 / 1.4); }}>−</button>
        <button className="recentre" aria-label="Recentre map" title="Recentre the map (0)" onClick={() => { cancelAnimationFrame(fling.current); fit(); }}><svg viewBox="0 0 20 20" width="18" height="18" aria-hidden><circle cx="10" cy="10" r="5.5" fill="none" stroke="currentColor" strokeWidth="1.7" /><path d="M10 1.5v4M10 14.5v4M1.5 10h4M14.5 10h4" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" /></svg></button>
      </div>
    </div>
  );
}
export const MapView = memo(MapViewBase);
