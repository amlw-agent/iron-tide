// Map-piece sprite renderer. The 3D battle models are the single source of truth: every unit type is built by
// buildModel(), re-skinned as one moulded-plastic material in the owner's colour, and rendered with an orthographic
// camera to a tight-cropped transparent PNG (facing right, 2x oversampled, dark rim for map legibility).
// Dev tool: open /sprites3d.html while `pnpm dev` runs; `pnpm sprites` (scripts/render-sprites.mjs) writes public/pieces/.
import * as THREE from "three";
import { RoomEnvironment } from "three/addons/environments/RoomEnvironment.js";
import { buildModel } from "./models";
import type { UnitType } from "@game/engine";

const POWERS: Record<string, string> = { J: "#c9a227", B: "#6a3b9c", G: "#4a5d73", A: "#3b8f4a", R: "#b63b3b", N: "#b9ad8a" };
const TYPES: UnitType[] = ["infantry", "artillery", "tank", "aa_gun", "fighter", "bomber", "submarine", "destroyer", "cruiser", "carrier", "battleship", "transport"];
/** Target 1x pixel width on the map (height is capped at 128). Relative sizes read as real-world scale. */
const WIDTH_1X: Record<string, number> = { infantry: 64, artillery: 120, tank: 132, aa_gun: 100, fighter: 150, bomber: 230, submarine: 176, destroyer: 176, cruiser: 208, carrier: 256, battleship: 256, transport: 200 };
const SEA = new Set(["submarine", "destroyer", "cruiser", "carrier", "battleship", "transport"]);
const AIR = new Set(["fighter", "bomber"]);

const lum = (c: THREE.Color) => 0.3 * c.r + 0.59 * c.g + 0.11 * c.b;
/** Re-skin every mesh as satin plastic in the owner's colour; value variation comes from the original materials. */
function plasticize(root: THREE.Object3D, owner: THREE.Color) {
  const cache = new Map<THREE.Material, THREE.Material>();
  root.traverse((o) => {
    const m = o as THREE.Mesh; if (!m.isMesh) return;
    const src = m.material as THREE.MeshStandardMaterial; let mat = cache.get(src);
    if (!mat) {
      const l = (src.map ? 0.62 : lum(src.color ?? new THREE.Color(0.5))) ; const k = Math.min(1.15, Math.max(0.22, 0.28 + l * 1.05));
      const glassy = (src.roughness ?? 1) < 0.15; const c = owner.clone().multiplyScalar((glassy ? 0.5 : k) * 0.8);
      mat = new THREE.MeshStandardMaterial({ color: c, roughness: 0.48, metalness: 0.0, normalMap: src.normalMap ?? null, normalScale: new THREE.Vector2(0.7, 0.7), envMapIntensity: 0.9, side: src.side });
      cache.set(src, mat);
    }
    m.material = mat; m.castShadow = false; m.receiveShadow = false;
  });
}
function hideDecals(root: THREE.Object3D) { root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && (m.material as THREE.Material).transparent) o.visible = false; }); }

export interface SpriteOut { name: string; url: string; w: number; h: number }
export function renderAll(powers = Object.keys(POWERS), types = TYPES, only?: { power?: string; type?: string }): { sprites: SpriteOut[]; manifest: Record<string, { w: number; h: number; w1: number; h1: number }> } {
  const R = 1024; const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true }); renderer.setSize(R, R); renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = THREE.SRGBColorSpace; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
  const pm = new THREE.PMREMGenerator(renderer); const env = pm.fromScene(new RoomEnvironment(), 0.04).texture;
  const sprites: SpriteOut[] = []; const manifest: Record<string, { w: number; h: number; w1: number; h1: number }> = {};
  for (const type of types) {
    if (only?.type && only.type !== type) continue;
    for (const p of powers) {
      if (only?.power && only.power !== p) continue;
      const scene = new THREE.Scene(); scene.environment = env;
      const key = new THREE.DirectionalLight(0xfff2dc, 2.4); key.position.set(-6, 10, 8); scene.add(key); const fill = new THREE.DirectionalLight(0xbcd0ff, 0.6); fill.position.set(8, 3, 4); scene.add(fill);
      const rim = new THREE.DirectionalLight(0xffffff, 0.8); rim.position.set(3, 4, -9); scene.add(rim); scene.add(new THREE.HemisphereLight(0xffffff, 0x8a8068, 0.45));
      const m = buildModel(type, 0x999999, p !== "G" && p !== "J" && p !== "N", p === "N" ? "R" : p, "high", true); hideDecals(m.group);
      plasticize(m.group, new THREE.Color(POWERS[p]));
      const holder = new THREE.Group(); holder.add(m.group); scene.add(holder);
      // facing: infantry model faces +Z, everything else +X. Turn so the nose points screen-right, a touch toward the camera.
      m.group.rotation.y = type === "infantry" ? Math.PI / 2 : 0; holder.rotation.y = type === "infantry" ? -0.5 : -0.38;
      const el = SEA.has(type) ? 50 : AIR.has(type) ? 42 : 30; const ev = (el * Math.PI) / 180;
      const box = new THREE.Box3().setFromObject(holder); const c = box.getCenter(new THREE.Vector3()); const half = box.getSize(new THREE.Vector3()).length() * 0.62;
      const cam = new THREE.OrthographicCamera(-half, half, half, -half, 0.1, 4000); const d = 400;
      cam.position.set(c.x, c.y + Math.sin(ev) * d, c.z + Math.cos(ev) * d); cam.lookAt(c); cam.updateProjectionMatrix();
      renderer.render(scene, cam);
      // tight crop from alpha
      const full = document.createElement("canvas"); full.width = full.height = R; const fg = full.getContext("2d", { willReadFrequently: true })!; fg.drawImage(renderer.domElement, 0, 0);
      const px = fg.getImageData(0, 0, R, R).data; let x0 = R, y0 = R, x1 = 0, y1 = 0;
      for (let y = 0; y < R; y++) for (let x = 0; x < R; x++) if (px[(y * R + x) * 4 + 3]! > 12) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
      const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
      let w1 = WIDTH_1X[type]!, h1 = (w1 * ch) / cw; if (h1 > 128) { h1 = 128; w1 = (h1 * cw) / ch; }
      const W = Math.round(w1 * 2), H = Math.round(h1 * 2); const pad = 3; const out = document.createElement("canvas"); out.width = W + pad * 2; out.height = H + pad * 2; const og = out.getContext("2d")!;
      og.imageSmoothingQuality = "high";
      // downscale in two steps for clean edges
      const half1 = document.createElement("canvas"); half1.width = Math.max(W, Math.round(cw / 2)); half1.height = Math.round((half1.width * ch) / cw); const hg = half1.getContext("2d")!; hg.imageSmoothingQuality = "high"; hg.drawImage(full, x0, y0, cw, ch, 0, 0, half1.width, half1.height);
      const sil = document.createElement("canvas"); sil.width = out.width; sil.height = out.height; const sg = sil.getContext("2d")!; sg.imageSmoothingQuality = "high"; sg.drawImage(half1, pad, pad, W, H); sg.globalCompositeOperation = "source-in"; sg.fillStyle = "rgba(22,18,14,0.85)"; sg.fillRect(0, 0, sil.width, sil.height);
      for (const [dx, dy] of [[-1.5, 0], [1.5, 0], [0, -1.5], [0, 1.5], [-1.1, -1.1], [1.1, -1.1], [-1.1, 1.1], [1.1, 1.1]] as const) og.drawImage(sil, dx, dy);
      og.drawImage(half1, pad, pad, W, H);
      const name = `${p}_${type}`; sprites.push({ name, url: out.toDataURL("image/png"), w: out.width, h: out.height });
      if (p === "R" || !manifest[type]) manifest[type] = { w: out.width, h: out.height, w1: Math.round(out.width / 2), h1: Math.round(out.height / 2) };
      holder.traverse((o) => { const mm = o as THREE.Mesh; if (mm.isMesh) mm.geometry.dispose(); });
    }
  }
  renderer.dispose();
  return { sprites, manifest };
}

const q = new URLSearchParams(location.search);
const res = renderAll(undefined, TYPES, { power: q.get("power") ?? undefined, type: q.get("type") ?? undefined });
(window as any).__sprites = res; (window as any).__ready = true;
const out = document.getElementById("out")!; for (const s of res.sprites) { const i = new Image(); i.src = s.url; i.title = s.name; out.appendChild(i); }
