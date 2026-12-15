import { useEffect, useMemo, useRef, useState } from "react";
import { RULES } from "@game/engine";
import type { Replay } from "../combat3d/replay";
import { drawScene, spriteKey, type Sprites } from "./draw2d";
import { buildScene2D, tallies, type RollEvent, type Scene2D } from "./scene2d";
import "./b2d.css";

export interface Battle2DProps { replay: Replay; outcome?: string; onClose: () => void }
const BASE = import.meta.env.BASE_URL ?? "/";
const SPEEDS = [1, 2, 4];

type Man = Record<string, { w: number; h: number; ax: number; ay: number }>;
let manifest: Promise<Man> | null = null;
const loadImg = (src: string) => new Promise<HTMLImageElement | undefined>((done) => { const img = new Image(); img.onload = () => done(img); img.onerror = () => done(undefined); img.src = src; });
/** Loads the baked backdrop and each distinct owner/type/facing sprite once. A missing file leaves a plain block / flat colour. */
function loadArt(s: Scene2D): Promise<{ sprites: Sprites; bg?: HTMLImageElement }> {
  manifest ??= fetch(`${BASE}battle2d/sprites.json`).then((r) => r.json() as Promise<Man>).catch(() => ({}));
  return manifest.then(async (man) => {
    const sprites: Sprites = new Map();
    const keys = [...new Set(s.actors.map(spriteKey))];
    const [bg] = await Promise.all([loadImg(`${BASE}battle2d/bg/${s.bg}.jpg`), ...keys.map(async (k) => { const img = await loadImg(`${BASE}battle2d/sprites/${k}.webp`); const m = man[k]; if (img && m) sprites.set(k, { img, ...m }); })]);
    return { sprites, bg };
  });
}

export function Battle2D({ replay, outcome, onClose }: Battle2DProps) {
  const scene = useMemo(() => buildScene2D(replay), [replay]);
  const cv = useRef<HTMLCanvasElement>(null);
  const [art, setArt] = useState<{ sprites: Sprites; bg?: HTMLImageElement } | null>(null); const sprites = art?.sprites ?? null;
  const [speed, setSpeed] = useState(1);
  const speedRef = useRef(1); speedRef.current = speed;
  const clock = useRef(0);
  const [hud, setHud] = useState({ banner: scene.name, done: false, atk: 0, def: 0, ap: { a: 0, d: 0 }, dp: { a: 0, d: 0 }, rolls: [] as RollEvent[] });
  useEffect(() => { let live = true; loadArt(scene).then((s) => { if (live) setArt(s); }); return () => { live = false; }; }, [scene]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape" || e.key === " ") { e.preventDefault(); onClose(); } }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  useEffect(() => { if (!hud.done) return; const t = setTimeout(onClose, 4200); return () => clearTimeout(t); }, [hud.done, onClose]);

  useEffect(() => {
    const c = cv.current; if (!c || !sprites) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const fit = () => { const r = c.getBoundingClientRect(); c.width = Math.max(2, Math.round(r.width * dpr)); c.height = Math.max(2, Math.round(r.height * dpr)); };
    fit(); const ro = new ResizeObserver(fit); ro.observe(c);
    const ground = art?.bg;
    const ctx = c.getContext("2d")!;
    let raf = 0, last = performance.now(), shown = -1, bannerI = -1;
    const paint = (t: number) => {
      ctx.setTransform(c.width / scene.w, 0, 0, c.height / scene.h, 0, 0);
      drawScene(ctx, scene, t, sprites, ground);
    };
    const frame = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      clock.current = Math.min(scene.dur, clock.current + dt * speedRef.current);
      const t = clock.current; paint(t);
      // HUD updates only when something changed
      const nRoll = scene.rolls.filter((r) => r.t <= t).length;
      let bi = -1; scene.banners.forEach((b, i) => { if (b.t <= t) bi = i; });
      const done = t >= scene.dur;
      const tl = tallies(scene, t);
      const key = nRoll * 1000 + tl.atk * 30 + tl.def + (done ? 1e6 : 0);
      if (key !== shown || bi !== bannerI) {
        shown = key; bannerI = bi;
        const cur = bi >= 0 ? scene.banners[bi]!.text : "";
        // the dice on screen are the current round's: they reset when its banner changes
        const bt = bi >= 0 ? scene.banners[bi]!.t : 0;
        setHud({ banner: cur, done, atk: tl.atk, def: tl.def, ap: tl.atkPower, dp: tl.defPower, rolls: scene.rolls.filter((r) => r.t <= t && r.t >= bt).slice(-16) });
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    if (import.meta.env.DEV) { const w = window as unknown as Record<string, unknown>; w.__b2dScene = scene; w.__b2dSeek = (t: number) => { clock.current = t; paint(t); }; }
    return () => { cancelAnimationFrame(raf); ro.disconnect(); };
  }, [scene, art]);

  const name = (o: string) => (o === "N" ? "Neutral" : RULES.factions[o as keyof typeof RULES.factions]?.name ?? o);
  const col = (o: string) => RULES.factions[o as keyof typeof RULES.factions]?.color ?? "#999";
  const card = (side: "atk" | "def") => ({ side, owner: side === "atk" ? replay.attackerOwner : replay.defenderOwner, n: side === "atk" ? hud.atk : hud.def, p: side === "atk" ? hud.ap : hud.dp });
  const cards = [card("atk"), card("def")];
  return (
    <div className="b2d" role="dialog" aria-label="Battle">
      <div className="b2d-stage">
        <canvas ref={cv} />
        <div className="b2d-title">
          <div className="b2d-place">{replay.sea ? `Sea battle · ${replay.name}` : `Battle for ${replay.name}`}</div>
          <div className="b2d-round">{hud.banner && hud.banner !== replay.name ? hud.banner : " "}</div>
        </div>
        {cards.map((c, i) => (
          <div key={c.side} className={`b2d-card ${i ? "right" : "left"}`} style={{ borderColor: col(c.owner) }}>
            <span className="n" style={{ color: `color-mix(in srgb, ${col(c.owner)} 55%, white)` }}>{name(c.owner)}<b>{c.n}</b></span>
            <em>{c.side === "atk" ? "Attacking" : "Defending"} · ⚔ {c.p.a} · 🛡 {c.p.d}</em>
          </div>
        ))}
        {cards.map((c, i) => (
          <div key={c.side} className={`b2d-dice ${i ? "right" : "left"}`}>
            {hud.rolls.filter((r) => r.side === c.side).map((r) => <span key={r.id} className={`b2d-chip ${r.hit ? "hit" : "miss"}`} title={`Needed ${r.need} or less`}>{r.roll}<small>≤{r.need}</small></span>)}
          </div>
        ))}
        <div className="b2d-controls">
          <button onClick={() => setSpeed((s) => SPEEDS[(SPEEDS.indexOf(s) + 1) % SPEEDS.length]!)} title="Playback speed">{speed}×</button>
          <button className="primary" onClick={onClose}>{hud.done ? "Continue" : "Skip ⏭"}</button>
        </div>
        {hud.done && <div className="b2d-result" onClick={onClose}><div>{outcome || "Battle ends"}</div><small>tap to continue</small></div>}
        {!art && <div className="b2d-result" style={{ fontSize: 14 }}>Laying out the board…</div>}
      </div>
    </div>
  );
}
