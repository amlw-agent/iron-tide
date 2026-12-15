// @ts-nocheck
// Offline bake for the 2D battle board (dev tool, run via apps/web/scripts/bake-battle2d.mjs; the output is committed).
// Everything the 2D view draws is a flat picture: one terrain backdrop per biome (inland and coast) plus unit sprites, all
// rendered here once through the same fixed isometric camera, so the shipped game has no 3D at battle time.
import * as THREE from "three";
import { RULES } from "@game/engine";
import { buildWorld } from "../combat3d/world";
import { buildModel, accentOf } from "../combat3d/models";
import { biomeFor } from "../combat3d/biomes";
import { preloadScans } from "../combat3d/tex";
import { ISO } from "./scene2d";

const AZ = THREE.MathUtils.degToRad(ISO.az), EL = THREE.MathUtils.degToRad(ISO.el);
const camDir = () => new THREE.Vector3(Math.cos(AZ) * Math.cos(EL), Math.sin(EL), Math.sin(AZ) * Math.cos(EL));
function ortho(w: number, h: number) { const c = new THREE.OrthographicCamera(-w / 2, w / 2, h / 2, -h / 2, 1, 1200); c.position.copy(camDir().multiplyScalar(400)); c.lookAt(0, 0, 0); return c; }
const SEA_TYPES = new Set(["submarine", "destroyer", "cruiser", "battleship", "carrier", "transport"]);

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, alpha: true });
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.setPixelRatio(1); renderer.localClippingEnabled = true;
document.body.appendChild(renderer.domElement);
const toJpeg = (q = 0.88) => { const o = document.createElement("canvas"); o.width = renderer.domElement.width; o.height = renderer.domElement.height; const g = o.getContext("2d"); g.drawImage(renderer.domElement, 0, 0); return o.toDataURL("image/jpeg", q); };

function waterTex() {
  const c = document.createElement("canvas"); c.width = c.height = 512; const g = c.getContext("2d"); g.fillStyle = "#4b8394"; g.fillRect(0, 0, 512, 512);
  let s = 7; const R = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 260; i++) { const x = R() * 512, y = R() * 512, r = 20 + R() * 60; const gr = g.createRadialGradient(x, y, 0, x, y, r); gr.addColorStop(0, R() < 0.5 ? "rgba(30,84,102,.30)" : "rgba(150,200,205,.20)"); gr.addColorStop(1, "rgba(0,0,0,0)"); g.fillStyle = gr; g.fillRect(x - r, y - r, r * 2, r * 2); }
  g.strokeStyle = "rgba(220,240,240,.22)"; g.lineWidth = 1.4; for (let i = 0; i < 170; i++) { const x = R() * 512, y = R() * 512, l = 10 + R() * 26; g.beginPath(); g.moveTo(x, y); g.quadraticCurveTo(x + l / 2, y - 3, x + l, y); g.stroke(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(6, 6); t.colorSpace = THREE.SRGBColorSpace; return t;
}

/** A backdrop: `kind` "land" | "coast" | "sea". Coast puts water west of the shore line and a sand beach along it. */
window.__bg = async (loc: string, kind: string, wseed: number) => {
  await preloadScans("high");
  renderer.setSize(1600, 900); renderer.setClearColor(0x8aa0a8, 1);
  const scene = new THREE.Scene(); const sea = kind === "sea"; const terrain = RULES.regions[loc]?.terrain ?? "plains";
  const world = buildWorld(wseed, sea ? "sea" : terrain, sea, false, "high", scene, renderer, sea ? undefined : biomeFor(loc));
  scene.fog = null; scene.background = new THREE.Color(0x8aa0a8);
  if (kind === "coast") {
    const edge = (ISO.coastX - 800) * ISO.k; // world X of the shore line
    const cp = new THREE.Plane(new THREE.Vector3(1, 0, 0), -(edge - 4.5)); world.group.traverse((o) => { if (o.material) for (const q of Array.isArray(o.material) ? o.material : [o.material]) { q.clippingPlanes = [cp]; q.clipShadows = true; } });
    let hi = 0; for (let x = -90; x < 90; x += 6) for (let z = -60; z < 60; z += 6) hi = Math.max(hi, world.groundY(x, z));
    const wy = hi + 0.4; const tex = waterTex();
    const shore = (z: number) => edge + Math.sin(z * 0.23) * 2.4 + Math.sin(z * 0.09 + 1) * 1.8;
    const N = 48, strip = (a: number, b: number, y: number, mat: THREE.Material, west: number) => { // polygon from x=west to shore+offset (a..b)
      const pos: number[] = [], idx: number[] = []; for (let i = 0; i <= N; i++) { const z = -140 + (i / N) * 280, s = shore(z); pos.push(west, y, z, s + a, y, z); if (i) { const k = (i - 1) * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); } }
      const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(pos.filter((_, j) => j % 3 !== 1).map((v) => v * 0.08), 2)); g.setIndex(idx); g.computeVertexNormals(); const m = new THREE.Mesh(g, mat); m.receiveShadow = true; scene.add(m); return m; };
    strip(0, 0, wy, new THREE.MeshStandardMaterial({ map: tex, roughness: 0.5, metalness: 0, side: THREE.DoubleSide }), -400);
    // sand beach: band between the shore and shore+3.4
    { const pos: number[] = [], idx: number[] = []; for (let i = 0; i <= N; i++) { const z = -140 + (i / N) * 280, s = shore(z); pos.push(s - 0.2, wy + 0.08, z, s + 3.6 + Math.sin(z * 0.4) * 0.8, wy + 0.08, z); if (i) { const k = (i - 1) * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); } } const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); scene.add(new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xd2c394, roughness: 1, side: THREE.DoubleSide, transparent: true, opacity: 0.92 }))); }
    { const pos: number[] = [], idx: number[] = []; for (let i = 0; i <= N; i++) { const z = -140 + (i / N) * 280, s = shore(z); pos.push(s - 2.2, wy + 0.1, z, s + 0.1, wy + 0.1, z); if (i) { const k = (i - 1) * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); } } const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); scene.add(new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xeaf4f4, transparent: true, opacity: 0.38, side: THREE.DoubleSide, depthWrite: false }))); }
  }
  const cam = ortho(ISO.w, ISO.w * 9 / 16);
  world.sun.position.set(...ISO.sun); world.sun.target.position.set(0, 0, 0); world.update(1, new THREE.Vector3());
  renderer.toneMappingExposure = 1.05; renderer.render(scene, cam);
  return toJpeg();
};

/** One unit sprite at 2x (transparent PNG), cropped; returns data URL and the anchor of the model origin inside the crop. */
const SCALE = 2;
window.__sprite = async (type: string, owner: string, face: number) => {
  await preloadScans("high");
  const px = 1600 / ISO.w * SCALE, size = SEA_TYPES.has(type) ? 1300 : 720, world = size / px;
  renderer.setSize(size, size); renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene(); scene.background = null;
  scene.add(new THREE.HemisphereLight(0xdfe6ee, 0x6b5f4a, 0.9));
  const sun = new THREE.DirectionalLight(0xfff0d8, 2.4); sun.position.set(...ISO.sun); scene.add(sun);
  const team = RULES.factions[owner]?.team; const allies = team === "Allies"; const colour = owner === "N" ? "#8a8f94" : RULES.factions[owner].color;
  const m = buildModel(type, accentOf(colour), allies, owner, "high");
  const sea = SEA_TYPES.has(type); m.group.position.set(0, sea ? -0.8 : 0, 0); m.group.rotation.y = face > 0 ? 0 : Math.PI; if (type === "infantry") m.group.scale.setScalar(ISO.inf); scene.add(m.group);
  if (sea) { const plane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0.05); m.group.traverse((o) => { if (o.isMesh) { const ms = Array.isArray(o.material) ? o.material : [o.material]; for (const q of ms) q.clippingPlanes = [plane]; } }); }
  m.group.traverse((o) => { if (o.isMesh) o.castShadow = false; });
  const cam = ortho(world, world); renderer.toneMappingExposure = ["tank", "artillery", "aa_gun"].includes(type) ? 1.8 : 1.05; renderer.render(scene, cam);
  const c = document.createElement("canvas"); c.width = c.height = size; const g = c.getContext("2d"); g.drawImage(renderer.domElement, 0, 0);
  const d = g.getImageData(0, 0, size, size).data; let x0 = size, y0 = size, x1 = 0, y1 = 0;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (d[(y * size + x) * 4 + 3] > 12) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  const w = x1 - x0 + 1, h = y1 - y0 + 1, o = document.createElement("canvas"); o.width = w; o.height = h; o.getContext("2d").drawImage(c, x0, y0, w, h, 0, 0, w, h);
  m.group.traverse((q) => { if (q.geometry) q.geometry.dispose?.(); });
  return { url: o.toDataURL("image/webp", 0.92), w, h, ax: size / 2 - x0, ay: size / 2 - y0 };
};
window.__ready = true;
