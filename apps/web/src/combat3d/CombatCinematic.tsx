import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Bloom, BrightnessContrast, ChromaticAberration, DepthOfField, EffectComposer, HueSaturation, Noise, ToneMapping, Vignette } from "@react-three/postprocessing";
import { ToneMappingMode } from "postprocessing";
import * as THREE from "three";
import { preloadScans } from "./tex";
import { Board, boardReduce, emptyBoard, type BoardState } from "./Board";
import { POWERS, RULES } from "@game/engine";
import { QUALITY, type Quality } from "./gfx";
import { Stage } from "./stage";
import { sfx } from "./sound";
import type { Replay } from "./replay";
import { useModal } from "../a11y/modal";
import "./combat3d.css";

export interface CinematicProps { replay: Replay; outcome?: string; onClose: () => void }

const QKEY = "ironTide.quality3d", SKEY = "ironTide.sound3d";
export function defaultQuality(): Quality {
  try { const s = localStorage.getItem(QKEY); if (s === "low" || s === "medium" || s === "high") return s; } catch { /* private mode */ }
  const mobile = typeof window !== "undefined" && (window.matchMedia?.("(pointer: coarse)").matches || window.innerWidth < 820);
  return mobile ? "low" : "medium";
}

export interface CombatCinematicFailProps { onFail?: (e: unknown) => void }
const SEA_TYPES = new Set(["submarine", "destroyer", "cruiser", "battleship", "carrier", "transport"]);
interface Hud { round: number; total: number; atk: number; def: number; banner: string; done: boolean }

const focus = new THREE.Vector3(); const dofRef: { current: any } = { current: null };
function Driver({ replay, quality, speed, setHud, stageRef, onError, setBoard }: { onError: (e: unknown) => void; setBoard: React.Dispatch<React.SetStateAction<BoardState>>; replay: Replay; quality: Quality; speed: React.RefObject<number>; setHud: (f: (h: Hud) => Hud) => void; stageRef: React.RefObject<Stage | null> }) {
  const { gl, camera, scene, size } = useThree();
  const colors = useMemo(() => Object.fromEntries([...POWERS.map((p) => [p, RULES.factions[p].color]), ["N", "#8a8f94"]]) as Record<string, string>, []);
  const allies = useMemo(() => ({ ...Object.fromEntries(POWERS.map((p) => [p, RULES.factions[p].team === "Allies"])), N: false }) as Record<string, boolean>, []);
  useEffect(() => {
    let stage: Stage; try { stage = new Stage(replay, gl, camera as THREE.PerspectiveCamera, quality, colors, allies, {
      onRound: (n, total) => { setHud((h) => ({ ...h, round: n, total })); setBoard((b) => boardReduce.round(b, n)); },
      onRoll: (b) => setBoard((x) => boardReduce.roll(x, b)),
      onFire: (b) => setBoard((x) => boardReduce.fire(x, b)),
      onDeath: (id) => setBoard((x) => boardReduce.death(x, id)),
      onCounts: (atk, def) => setHud((h) => ({ ...h, atk, def })),
      onBanner: (banner) => setHud((h) => ({ ...h, banner })),
      onDone: () => setHud((h) => ({ ...h, done: true })),
    }, scene); } catch (e) { onError(e); return; }
    stageRef.current = stage;
    if (import.meta.env.DEV) { const w = window as any; w.__c3d = stage; w.__c3dStep = (sec: number, fps = 30) => { stage.paused = true; for (let i = 0; i < sec * fps; i++) stage.update(1 / fps, 1, true); }; }
    return () => { stage.dispose(); stageRef.current = null; };
  }, [replay, quality, gl, camera, scene, colors, allies, setHud, stageRef, onError, setBoard]);
  useEffect(() => { gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, QUALITY[quality].dpr)); }, [gl, quality, size]);
  useFrame((_, dt) => { const s = stageRef.current; if (s) { try { s.update(dt, speed.current ?? 1); focus.copy(s.cam.look); const e = dofRef.current; if (e?.circleOfConfusionMaterial) { const d = s.cam.pos.distanceTo(s.cam.look); e.circleOfConfusionMaterial.worldFocusDistance = d; e.circleOfConfusionMaterial.worldFocusRange = Math.max(45, d * 1.1); } } catch (e) { stageRef.current = null; onError(e); } } }, -1);
  return null;
}

export function CombatCinematic({ replay, outcome, onClose }: CombatCinematicProps) {
  const [fatal, setFatal] = useState<unknown>(null); if (fatal) throw fatal; // the host's guard catches this and falls back to the 2D result
  const [board, setBoard] = useState<BoardState>(emptyBoard);
  const [showBoard, setShowBoard] = useState(() => { try { return localStorage.getItem("ironTide.board3d") !== "0"; } catch { return true; } });
  useEffect(() => { try { localStorage.setItem("ironTide.board3d", showBoard ? "1" : "0"); } catch { /* ignore */ } }, [showBoard]);
  const [quality, setQuality] = useState<Quality>(defaultQuality);
  const [speedUi, setSpeedUi] = useState(1);
  const [sound, setSound] = useState(() => { try { return localStorage.getItem(SKEY) === "1"; } catch { return false; } });
  const speed = useRef(1); speed.current = speedUi;
  const stageRef = useRef<Stage | null>(null);
  const [hud, setHud] = useState<Hud>({ round: 0, total: replay.rounds.filter((r) => r.round > 0).length, atk: 0, def: 0, banner: replay.name, done: false });
  useEffect(() => { sfx.setEnabled(sound); try { localStorage.setItem(SKEY, sound ? "1" : "0"); } catch { /* ignore */ } }, [sound]);
  useEffect(() => { try { localStorage.setItem(QKEY, quality); } catch { /* ignore */ } }, [quality]);
  useEffect(() => { const k = (e: KeyboardEvent) => { if (e.key === "Escape" || e.key === " ") { e.preventDefault(); onClose(); } }; window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  useEffect(() => { if (!hud.done) return; const t = setTimeout(onClose, 4200); return () => clearTimeout(t); }, [hud.done, onClose]);
  const [scansFor, setScansFor] = useState<Quality | null>(null);
  useEffect(() => { let live = true; preloadScans(quality).then(() => { if (live) setScansFor(quality); }); return () => { live = false; }; }, [quality]);
  const ready = scansFor === quality;
  useEffect(() => { if (ready) return; const t = setTimeout(() => setFatal(new Error("3D textures did not load in time")), 15000); return () => clearTimeout(t); }, [ready]);
  const Q = QUALITY[quality];
  const atkName = replay.attackerOwner === "N" ? "Neutral" : RULES.factions[replay.attackerOwner].name;
  const defName = replay.defenderOwner === "N" ? "Neutral" : RULES.factions[replay.defenderOwner].name;
  const power = (side: "atk" | "def") => replay.units.filter((u) => u.side === side && !board.dead[u.id] && (side === "def" || replay.sea || !SEA_TYPES.has(u.type))).reduce((t, u) => ({ a: t.a + (u.atk ?? 0), d: t.d + (u.def ?? 0) }), { a: 0, d: 0 });
  const atkCol = RULES.factions[replay.attackerOwner as keyof typeof RULES.factions]?.color ?? "#999";
  const defCol = RULES.factions[replay.defenderOwner as keyof typeof RULES.factions]?.color ?? "#999";
  const atkCard = { side: "atk", name: atkName, col: atkCol, n: hud.atk, a: power("atk").a, d: power("atk").d };
  const defCard = { side: "def", name: defName, col: defCol, n: hud.def, a: power("def").a, d: power("def").d };

  // Modal like every dialog (a11y/modal.ts); Escape and Space skip the scene through the handler above.
  const box = useRef<HTMLDivElement>(null);
  useModal(box, { initial: ".c3d-controls .primary" });
  return (
    <div ref={box} tabIndex={-1} className="c3d" role="dialog" aria-modal="true" aria-label="Battle">
      {!ready && <div className="c3d-loading">Loading textures…</div>}
      {ready && <Canvas
        key={quality}
        shadows={Q.shadows} dpr={Math.min(typeof window === "undefined" ? 1 : window.devicePixelRatio, Q.dpr)}
        gl={{ antialias: quality !== "low", powerPreference: "high-performance", toneMapping: Q.post ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping, preserveDrawingBuffer: true }}
        camera={{ fov: 45, near: 0.5, far: 2600, position: [0, 40, 90] }}
      >
        <Driver onError={setFatal} setBoard={setBoard} replay={replay} quality={quality} speed={speed} setHud={setHud} stageRef={stageRef} />
        {Q.post && (
          <EffectComposer multisampling={0}>
            {quality === "high" ? <DepthOfField ref={dofRef} worldFocusDistance={60} worldFocusRange={90} bokehScale={1.6} height={540} /> : <></>}
            <Bloom intensity={quality === "high" ? 0.8 : 0.55} luminanceThreshold={0.85} luminanceSmoothing={0.3} mipmapBlur />
            {quality === "high" ? <ChromaticAberration offset={new THREE.Vector2(0.0007, 0.0005)} radialModulation={false} modulationOffset={0} /> : <></>}
            <HueSaturation saturation={0.12} />
            <BrightnessContrast brightness={0.02} contrast={0.14} />
            <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
            <Vignette eskil={false} offset={0.22} darkness={0.75} />
            {quality === "high" ? <Noise opacity={0.045} premultiply /> : <></>}
          </EffectComposer>
        )}
      </Canvas>}
      <div className="c3d-letter top" /><div className="c3d-letter bot" />
      <header className="c3d-title">
        <div className="c3d-place">{replay.sea ? `Sea battle · ${replay.name}` : `Battle for ${replay.name}`}</div>
        <div className="c3d-vs">
          {(replay.atkEast ? [defCard, atkCard] : [atkCard, defCard]).map((c) => (
            <span key={c.side} className={`c3d-pw ${c.side}`} style={{ color: `color-mix(in srgb, ${c.col} 55%, white)` }}>
              <span className="n">{c.name}<b> {c.n}</b></span>
              <em className="pw" title="Attack and defence strength of the units still fighting">⚔ {c.a} · 🛡 {c.d}</em>
            </span>
          ))}
        </div>
        <div className="c3d-round">{hud.round > 0 ? `Round ${hud.round}${hud.total > 1 ? ` of ${hud.total}` : ""}` : hud.banner ? "" : "Opening fire"}</div>
      </header>
      {showBoard && <Board replay={replay} st={board} atk={{ name: atkName, color: atkCol }} def={{ name: defName, color: defCol }} />}
      <div className="c3d-controls">
        <button onClick={() => setShowBoard((v) => !v)} title="Battle board" aria-pressed={showBoard}>📋</button>
        <button onClick={() => setSpeedUi((s) => (s === 1 ? 2 : s === 2 ? 4 : 1))} title="Playback speed">{speedUi}×</button>
        <button onClick={() => setSound((s) => !s)} title="Sound">{sound ? "🔊" : "🔇"}</button>
        <select value={quality} onChange={(e) => setQuality(e.target.value as Quality)} title="Graphics quality"><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option></select>
        <button className="primary" onClick={onClose}>{hud.done ? "Continue" : "Skip ⏭"}</button>
      </div>
      {hud.done && <div className="c3d-result" onClick={onClose}><div>{outcome ?? "Battle ends"}</div><small>tap to continue</small></div>}
    </div>
  );
}
type CombatCinematicProps = CinematicProps;
