import { useEffect, useMemo, useRef, useState } from "react";
import { RULES } from "@game/engine";
import type { Replay } from "../combat3d/replay";
import { drawScene, spriteKeys, type Sprites } from "./draw2d";
import { buildScene2D, tallies, type RollEvent, type Scene2D } from "./scene2d";
import { getAnimatedDice, setAnimatedDice } from "./view";
import { useModal } from "../a11y/modal";
import "./b2d.css";

export interface Battle2DProps { replay: Replay; outcome?: string; onClose: () => void }
const BASE = import.meta.env.BASE_URL ?? "/";
const SPEEDS = [1, 2, 4];
/** The dice box always shows this many dice: it never grows. A bigger round shows the latest ones plus a tally, and the rest sit one tap away. */
const SLOTS = 8;
const unitLabel = (t: string) => (t === "aa_gun" ? "Anti Air Gun" : t === "mobile_aa_gun" ? "Mobile Anti Air Gun" : t.charAt(0).toUpperCase() + t.slice(1));
type Chip = RollEvent & { spin: boolean };
interface Hud { banner: string; done: boolean; atk: number; def: number; ap: { a: number; d: number }; dp: { a: number; d: number }; dice: Record<"atk" | "def", { shown: Chip[]; total: number; hits: number }> }
const EMPTY = { shown: [] as Chip[], total: 0, hits: 0 };

type Man = Record<string, { w: number; h: number; ax: number; ay: number }>;
let manifest: Promise<Man> | null = null;
const loadImg = (src: string) => new Promise<HTMLImageElement | undefined>((done) => { const img = new Image(); img.onload = () => done(img); img.onerror = () => done(undefined); img.src = src; });
/** Loads the baked backdrop and each distinct owner/type/facing sprite once. A missing file leaves a plain block / flat colour. */
function loadArt(s: Scene2D): Promise<{ sprites: Sprites; bg?: HTMLImageElement }> {
  manifest ??= fetch(`${BASE}battle2d/sprites.json`).then((r) => r.json() as Promise<Man>).catch(() => ({}));
  return manifest.then(async (man) => {
    const sprites: Sprites = new Map();
    const keys = spriteKeys(s);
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
  const [hud, setHud] = useState<Hud>({ banner: scene.name, done: false, atk: 0, def: 0, ap: { a: 0, d: 0 }, dp: { a: 0, d: 0 }, dice: { atk: EMPTY, def: EMPTY } });
  const [animated, setAnimated] = useState(getAnimatedDice);
  const animRef = useRef(animated); animRef.current = animated;
  const [detail, setDetail] = useState(false);
  const detailRef = useRef(false); detailRef.current = detail;
  const [seen, setSeen] = useState<RollEvent[]>([]);
  useEffect(() => { let live = true; loadArt(scene).then((s) => { if (live) setArt(s); }); return () => { live = false; }; }, [scene]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape" || e.key === " ") { e.preventDefault(); if (detailRef.current) setDetail(false); else onClose(); } }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  useEffect(() => { if (!hud.done) return; const t = setTimeout(onClose, 4200); return () => clearTimeout(t); }, [hud.done, onClose]);

  useEffect(() => {
    const c = cv.current; if (!c || !sprites) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const fit = () => { const r = c.getBoundingClientRect(); c.width = Math.max(2, Math.round(r.width * dpr)); c.height = Math.max(2, Math.round(r.height * dpr)); };
    fit(); const ro = new ResizeObserver(fit); ro.observe(c);
    const ground = art?.bg;
    const ctx = c.getContext("2d")!;
    let raf = 0, last = performance.now(), shown = "", bannerI = -1;
    const paint = (t: number) => {
      ctx.setTransform(c.width / scene.w, 0, 0, c.height / scene.h, 0, 0);
      drawScene(ctx, scene, t, sprites, ground);
    };
    const frame = (now: number) => {
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      // the board holds still while the full dice list is open
      if (!detailRef.current) clock.current = Math.min(scene.dur, clock.current + dt * speedRef.current);
      const t = clock.current; paint(t);
      // HUD updates only when something changed
      const lead = animRef.current ? scene.diceLead : 0;
      let landed = 0, spinning = 0;
      for (const r of scene.rolls) { if (r.t <= t) landed++; else if (r.t - lead <= t) spinning++; else break; }
      let bi = -1; scene.banners.forEach((b, i) => { if (b.t <= t) bi = i; });
      const done = t >= scene.dur;
      const tl = tallies(scene, t);
      const tick = spinning ? Math.floor(t * 14) : 0;
      const key = `${landed}|${spinning}|${tick}|${tl.atk}|${tl.def}|${done}|${animRef.current}`;
      if (key !== shown || bi !== bannerI) {
        shown = key; bannerI = bi;
        const cur = bi >= 0 ? scene.banners[bi]!.text : "";
        // the dice on screen are the current round's: they reset when its banner changes
        const bt = bi >= 0 ? scene.banners[bi]!.t : 0;
        const mine = scene.rolls.filter((r) => r.t - lead <= t && r.t >= bt - 1e-6);
        const side = (sd: "atk" | "def") => {
          const all = mine.filter((r) => r.side === sd);
          return { shown: all.slice(-SLOTS).map((r) => ({ ...r, spin: r.t > t })), total: all.filter((r) => r.t <= t).length, hits: all.filter((r) => r.t <= t && r.hit).length };
        };
        setHud({ banner: cur, done, atk: tl.atk, def: tl.def, ap: tl.atkPower, dp: tl.defPower, dice: { atk: side("atk"), def: side("def") } });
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
    <SceneModal>
      <div className="b2d-stage">
        <canvas ref={cv} />
        <div className="b2d-title">
          <span className="b2d-place">{replay.sea ? `Sea battle · ${replay.name}` : `Battle for ${replay.name}`}</span>
          {hud.banner && hud.banner !== replay.name && <span className="b2d-round">{hud.banner}</span>}
        </div>
        {cards.map((c, i) => (
          <div key={c.side} className={`b2d-card ${i ? "right" : "left"}`} style={{ borderColor: col(c.owner) }}>
            <span className="n" style={{ color: `color-mix(in srgb, ${col(c.owner)} 55%, white)` }}>{name(c.owner)}<b>{c.n}</b></span>
            <em>{c.side === "atk" ? "Attacking" : "Defending"} · ⚔ {c.p.a} · 🛡 {c.p.d}</em>
          </div>
        ))}
        {cards.map((c, i) => <DiceBox key={c.side} side={c.side} cls={i ? "right" : "left"} color={col(c.owner)} who={name(c.owner)} d={hud.dice[c.side]} tick={tickOf(clock.current)} onOpen={() => { setSeen(scene.rolls.filter((r) => r.t <= clock.current)); setDetail(true); }} />)}
        <div className="b2d-controls">
          <button className={animated ? "on" : ""} title="Animated dice: they tumble, weakest first, and land as each shot is fired" onClick={() => { setAnimated(!animated); setAnimatedDice(!animated); }}>🎲 {animated ? "On" : "Off"}</button>
          <button onClick={() => setSpeed((s) => SPEEDS[(SPEEDS.indexOf(s) + 1) % SPEEDS.length]!)} title="Playback speed">{speed}×</button>
          <button className="primary" onClick={onClose}>{hud.done ? "Continue" : "Skip ⏭"}</button>
        </div>
        {detail && <DiceDetail rolls={seen} cards={cards.map((c) => ({ side: c.side, who: name(c.owner), color: col(c.owner) }))} onClose={() => setDetail(false)} />}
        {hud.done && <div className="b2d-result" onClick={onClose}><div>{outcome || "Battle ends"}</div><small>tap to continue</small></div>}
        {!art && <div className="b2d-result" style={{ fontSize: 14 }}>Laying out the board…</div>}
      </div>
    </SceneModal>
  );
}

const tickOf = (t: number) => Math.floor(t * 14);
/** Fixed-size dice tray: always SLOTS cells. Past SLOTS dice in a round it shows the latest ones and a running tally. */
function DiceBox({ side, cls, color, who, d, tick, onOpen }: { side: string; cls: string; color: string; who: string; d: { shown: Chip[]; total: number; hits: number }; tick: number; onOpen: () => void }) {
  const cells = Array.from({ length: SLOTS }, (_, i) => d.shown[i]);
  const big = d.total > SLOTS;
  return (
    <div className={`b2d-dicebox ${cls}`} style={{ borderColor: color }} data-side={side}>
      <div className="b2d-dh">
        <span className="who" style={{ color: `color-mix(in srgb, ${color} 55%, white)` }}>{who}</span>
        <span className="sum">{d.total ? `${d.hits} of ${d.total} hit${big ? " · latest " + SLOTS : ""}` : "no dice yet"}</span>
        <button disabled={!d.total && !d.shown.length} onClick={onOpen} title="Show every die rolled so far" aria-label="Show every die rolled so far">⤢</button>
      </div>
      <div className="b2d-dg">
        {cells.map((r, i) => r
          ? <span key={r.id} className={`b2d-chip ${r.spin ? "spin" : r.hit ? "hit" : "miss"}`} title={r.spin ? "Rolling" : `Needed ${r.need} or less`}>{r.spin ? 1 + ((tick * 7 + r.id * 5 + i * 3) % 10) : r.roll}<small>{r.spin ? "" : `≤${r.need}`}</small></span>
          : <span key={`e${i}`} className="b2d-chip empty" />)}
      </div>
    </div>
  );
}

/** The battle scene is modal: focus starts on its controls, Tab stays inside and the page behind is inert. Escape and Space
 * are handled by the scene itself (they skip it, or close the dice list first), so the modal hook does not take Escape. */
function SceneModal({ children }: { children: React.ReactNode }) {
  const box = useRef<HTMLDivElement>(null);
  useModal(box, { initial: ".b2d-controls .primary" });
  return <div ref={box} tabIndex={-1} className="b2d" role="dialog" aria-modal="true" aria-label="Battle">{children}</div>;
}

/** Every die rolled so far, by side and round, grouped by the unit that rolled it. */
function DiceDetail({ rolls, cards, onClose }: { rolls: RollEvent[]; cards: { side: "atk" | "def"; who: string; color: string }[]; onClose: () => void }) {
  const rounds = [...new Set(rolls.map((r) => r.round))].sort((a, b) => a - b);
  const box = useRef<HTMLDivElement>(null);
  useModal(box); // Escape closes it through the scene's own key handler (detail first, then the scene)
  return (
    <div ref={box} tabIndex={-1} className="b2d-detail" role="dialog" aria-modal="true" aria-label="All dice rolled">
      <div className="b2d-dpanel">
        <div className="b2d-dtop"><b>Every die rolled</b><span>{rolls.length} dice · {rolls.filter((r) => r.hit).length} hits</span><button onClick={onClose}>Close ✕</button></div>
        <div className="b2d-dbody">
          {rounds.map((rd) => (
            <section key={rd}>
              <h4>{rd === 0 ? "Opening fire" : `Round ${rd}`}</h4>
              <div className="b2d-dcols">
                {cards.map((c) => {
                  const mine = rolls.filter((r) => r.round === rd && r.side === c.side), types = [...new Set(mine.map((r) => r.shooter + r.need))];
                  return (
                    <div key={c.side} className="b2d-dcol" style={{ borderColor: c.color }}>
                      <div className="b2d-dwho">{c.who} · {mine.filter((r) => r.hit).length} of {mine.length} hit</div>
                      {types.map((k) => { const g = mine.filter((r) => r.shooter + r.need === k); return (
                        <div key={k} className="b2d-drow"><em>{unitLabel(g[0]!.shooter)} ≤{g[0]!.need} <i>{g.filter((r) => r.hit).length}/{g.length}</i></em>
                          <div>{g.map((r) => <span key={r.id} className={`b2d-chip s ${r.hit ? "hit" : "miss"}`}>{r.roll}</span>)}</div></div>
                      ); })}
                    </div>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
      </div>
    </div>
  );
}
