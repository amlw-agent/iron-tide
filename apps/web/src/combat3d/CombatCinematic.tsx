import { useEffect, useMemo, useRef, useState } from "react";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Bloom, EffectComposer, ToneMapping, Vignette } from "@react-three/postprocessing";
import { ToneMappingMode } from "postprocessing";
import * as THREE from "three";
import { POWERS, RULES } from "@game/engine";
import { QUALITY, type Quality } from "./gfx";
import { Stage } from "./stage";
import { sfx } from "./sound";
import type { Replay } from "./replay";
import "./combat3d.css";

export interface CinematicProps { replay: Replay; outcome?: string; onClose: () => void }

const QKEY = "ironTide.quality3d", SKEY = "ironTide.sound3d";
export function defaultQuality(): Quality {
  try { const s = localStorage.getItem(QKEY); if (s === "low" || s === "medium" || s === "high") return s; } catch { /* private mode */ }
  const mobile = typeof window !== "undefined" && (window.matchMedia?.("(pointer: coarse)").matches || window.innerWidth < 820);
  return mobile ? "low" : "medium";
}

interface Hud { round: number; total: number; atk: number; def: number; banner: string; done: boolean }

function Driver({ replay, quality, speed, setHud, stageRef }: { replay: Replay; quality: Quality; speed: React.RefObject<number>; setHud: (f: (h: Hud) => Hud) => void; stageRef: React.RefObject<Stage | null> }) {
  const { gl, camera, scene, size } = useThree();
  const colors = useMemo(() => Object.fromEntries([...POWERS.map((p) => [p, RULES.factions[p].color]), ["N", "#8a8f94"]]) as Record<string, string>, []);
  const allies = useMemo(() => ({ ...Object.fromEntries(POWERS.map((p) => [p, RULES.factions[p].team === "Allies"])), N: false }) as Record<string, boolean>, []);
  useEffect(() => {
    const stage = new Stage(replay, gl, camera as THREE.PerspectiveCamera, quality, colors, allies, {
      onRound: (n, total) => setHud((h) => ({ ...h, round: n, total })),
      onCounts: (atk, def) => setHud((h) => ({ ...h, atk, def })),
      onBanner: (banner) => setHud((h) => ({ ...h, banner })),
      onDone: () => setHud((h) => ({ ...h, done: true })),
    }, scene);
    stageRef.current = stage;
    if (import.meta.env.DEV) { const w = window as any; w.__c3d = stage; w.__c3dStep = (sec: number, fps = 30) => { stage.paused = true; for (let i = 0; i < sec * fps; i++) stage.update(1 / fps, 1, true); }; }
    return () => { stage.dispose(); stageRef.current = null; };
  }, [replay, quality, gl, camera, scene, colors, allies, setHud, stageRef]);
  useEffect(() => { gl.setPixelRatio(Math.min(window.devicePixelRatio || 1, QUALITY[quality].dpr)); }, [gl, quality, size]);
  useFrame((_, dt) => { stageRef.current?.update(dt, speed.current ?? 1); }, -1);
  return null;
}

export function CombatCinematic({ replay, outcome, onClose }: CombatCinematicProps) {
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
  const Q = QUALITY[quality];
  const atkName = replay.attackerOwner === "N" ? "Neutral" : RULES.factions[replay.attackerOwner].name;
  const defName = replay.defenderOwner === "N" ? "Neutral" : RULES.factions[replay.defenderOwner].name;
  const atkCol = RULES.factions[replay.attackerOwner as keyof typeof RULES.factions]?.color ?? "#999";
  const defCol = RULES.factions[replay.defenderOwner as keyof typeof RULES.factions]?.color ?? "#999";

  return (
    <div className="c3d" role="dialog" aria-label="Battle">
      <Canvas
        key={quality}
        shadows={Q.shadows} dpr={Math.min(typeof window === "undefined" ? 1 : window.devicePixelRatio, Q.dpr)}
        gl={{ antialias: quality !== "low", powerPreference: "high-performance", toneMapping: Q.post ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping, preserveDrawingBuffer: true }}
        camera={{ fov: 45, near: 0.5, far: 2600, position: [0, 40, 90] }}
      >
        <Driver replay={replay} quality={quality} speed={speed} setHud={setHud} stageRef={stageRef} />
        {Q.post && (
          <EffectComposer multisampling={0}>
            <Bloom intensity={0.7} luminanceThreshold={0.82} luminanceSmoothing={0.3} mipmapBlur />
            <Vignette eskil={false} offset={0.25} darkness={0.7} />
            <ToneMapping mode={ToneMappingMode.ACES_FILMIC} />
          </EffectComposer>
        )}
      </Canvas>
      <div className="c3d-letter top" /><div className="c3d-letter bot" />
      <header className="c3d-title">
        <div className="c3d-place">{replay.name}</div>
        <div className="c3d-vs">
          <span style={{ color: `color-mix(in srgb, ${atkCol} 55%, white)` }}>{atkName}<b> {hud.atk}</b></span><i>attacks</i><span style={{ color: `color-mix(in srgb, ${defCol} 55%, white)` }}>{defName}<b> {hud.def}</b></span>
        </div>
        <div className="c3d-round">{hud.round > 0 ? `Round ${hud.round}${hud.total > 1 ? ` of ${hud.total}` : ""}` : hud.banner ? "" : "Opening fire"}</div>
      </header>
      <div className="c3d-controls">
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
