// Model-building toolkit: collects many small parts, projects consistent UVs, and merges them by material
// so a detailed unit costs only a handful of draw calls.
import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { RoundedBoxGeometry } from "three/addons/geometries/RoundedBoxGeometry.js";
import type { Quality } from "./gfx";
import { deckTex, fabricTex, paintTex, trackTex, type PaintOpts, type PBR } from "./tex";

export interface Model {
  group: THREE.Group;
  turret?: THREE.Object3D; recoil: THREE.Object3D[]; muzzle: THREE.Object3D; muzzles?: THREE.Object3D[]; turrets?: THREE.Group[];
  prop?: THREE.Object3D; props?: THREE.Object3D[]; soldiers?: THREE.Object3D[]; height: number; radius: number; hullY?: number;
}
export const V3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

const mcache = new Map<string, THREE.MeshStandardMaterial>();
function pbrMat(key: string, t: PBR, rep: number, extra: Partial<THREE.MeshStandardMaterialParameters> = {}) {
  let m = mcache.get(key); if (m) return m;
  m = new THREE.MeshStandardMaterial({ map: t.map, normalMap: t.normalMap, roughnessMap: t.orm, metalnessMap: t.orm, roughness: 1, metalness: 1, normalScale: new THREE.Vector2(rep, rep), ...extra });
  mcache.set(key, m); return m;
}
export function disposeMats() { for (const m of mcache.values()) m.dispose(); mcache.clear(); }
export const paintMat = (base: number, q: Quality, o: PaintOpts = {}, tint = 0xffffff) => pbrMat(`p|${base}|${q}|${JSON.stringify(o)}|${tint}`, paintTex(base, q, o), 1, { color: tint });
export const clothMat = (base: number, q: Quality) => pbrMat(`c|${base}|${q}`, fabricTex(q, base), 1, { metalness: 0 } as any);
export const trackMat = (q: Quality) => pbrMat(`t|${q}`, trackTex(q), 1);
export const woodMat = (q: Quality, base = 0x8a7352) => pbrMat(`w|${base}|${q}`, deckTex(q, base), 1, { metalness: 0 } as any);
const plain = new Map<string, THREE.MeshStandardMaterial>();
export const solid = (color: number, rough = 0.6, metal = 0.1, emissive = 0) => { const k = `${color}|${rough}|${metal}|${emissive}`; let m = plain.get(k); if (!m) { m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, emissive }); plain.set(k, m); } return m; };
export const glass = () => solid(0x6fa8c8, 0.08, 0.9, 0x0a1a24);
export const CHARRED = new THREE.MeshStandardMaterial({ color: 0x1b1816, roughness: 1, metalness: 0.1 });
export const disposeSolids = () => { for (const m of plain.values()) m.dispose(); plain.clear(); CHARRED.dispose(); };

/** UVs from world-space position, projected along the dominant normal axis: same texel density everywhere. */
export function projectUV(g: THREE.BufferGeometry, texel: number) {
  if (!g.attributes.normal) g.computeVertexNormals();
  const p = g.attributes.position!, n = g.attributes.normal!; const uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    let u: number, v: number;
    if (ax >= ay && ax >= az) { u = p.getZ(i); v = p.getY(i); } else if (ay >= az) { u = p.getX(i); v = p.getZ(i); } else { u = p.getX(i); v = p.getY(i); }
    uv[i * 2] = u / texel; uv[i * 2 + 1] = v / texel;
  }
  g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}

export class Parts {
  private by = new Map<THREE.Material, THREE.BufferGeometry[]>(); private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private e = new THREE.Euler();
  constructor(private texel = 2.4) {}
  /** Add a geometry (cloned) at a transform, assigned to a material. */
  add(geo: THREE.BufferGeometry, mat: THREE.Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, sx = 1, sy = sx, sz = sx) {
    const g = (geo.index ? geo.toNonIndexed() : geo.clone()); this.e.set(rx, ry, rz); this.q.setFromEuler(this.e); this.m.compose(V3(x, y, z), this.q, V3(sx, sy, sz)); g.applyMatrix4(this.m);
    if (!g.attributes.normal) g.computeVertexNormals();
    projectUV(g, this.texel);
    let a = this.by.get(mat); if (!a) { a = []; this.by.set(mat, a); } a.push(g); return this;
  }
  box(w: number, h: number, d: number, mat: THREE.Material, x = 0, y = 0, z = 0, bevel = 0.06, rx = 0, ry = 0, rz = 0) { return this.add(new RoundedBoxGeometry(w, h, d, 2, Math.min(bevel, w / 2.1, h / 2.1, d / 2.1)), mat, x, y, z, rx, ry, rz); }
  cyl(rt: number, rb: number, h: number, mat: THREE.Material, x = 0, y = 0, z = 0, rx = 0, ry = 0, rz = 0, seg = 14) { return this.add(new THREE.CylinderGeometry(rt, rb, h, seg), mat, x, y, z, rx, ry, rz); }
  sph(r: number, mat: THREE.Material, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, ws = 16, hs = 10) { return this.add(new THREE.SphereGeometry(r, ws, hs), mat, x, y, z, 0, 0, 0, sx, sy, sz); }
  /** Merge everything into a group of meshes, one per material. */
  build(shadow = true) {
    const grp = new THREE.Group();
    for (const [mat, gs] of this.by) { const g = mergeGeometries(gs, false); if (!g) continue; const mesh = new THREE.Mesh(g, mat); mesh.castShadow = shadow; mesh.receiveShadow = shadow; grp.add(mesh); for (const x of gs) x.dispose(); }
    return grp;
  }
}
export function lathe(pts: [number, number][], seg = 20) { return new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), seg); }
/** Extrude a 2D outline in the XY plane to the given depth (centered on z). */
export function extrude(shape: [number, number][], depth: number, bevel = 0.06) {
  const s = new THREE.Shape(); shape.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y)));
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 2, curveSegments: 8 }); g.translate(0, 0, -depth / 2); return g;
}
export function emblem(accent: number, kind: "star" | "ring" | "cross" | "disc") {
  const c = document.createElement("canvas"); c.width = c.height = 128; const g = c.getContext("2d")!; const col = `#${accent.toString(16).padStart(6, "0")}`;
  g.translate(64, 64); g.fillStyle = "rgba(255,255,255,.92)"; g.strokeStyle = col; g.fillStyle = col;
  if (kind === "star") { g.beginPath(); for (let i = 0; i < 10; i++) { const r = i % 2 ? 22 : 54, a = (i * Math.PI) / 5 - Math.PI / 2; g.lineTo(Math.cos(a) * r, Math.sin(a) * r); } g.closePath(); g.fill(); }
  else if (kind === "cross") { g.fillRect(-12, -54, 24, 108); g.fillRect(-54, -12, 108, 24); g.fillStyle = "#e8e4d8"; g.fillRect(-5, -54, 10, 108); }
  else if (kind === "ring") { g.lineWidth = 14; g.beginPath(); g.arc(0, 0, 50, 0, 7); g.stroke(); g.beginPath(); g.arc(0, 0, 22, 0, 7); g.fill(); }
  else { g.beginPath(); g.arc(0, 0, 54, 0, 7); g.fill(); g.fillStyle = "#f2efe6"; g.beginPath(); g.arc(0, 0, 24, 0, 7); g.fill(); }
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
const decalCache = new Map<string, THREE.MeshBasicMaterial>();
export function decalMat(accent: number, kind: "star" | "ring" | "cross" | "disc") {
  const k = `${accent}|${kind}`; let m = decalCache.get(k); if (!m) { m = new THREE.MeshBasicMaterial({ map: emblem(accent, kind), transparent: true, polygonOffset: true, polygonOffsetFactor: -4, depthWrite: false, toneMapped: true }); decalCache.set(k, m); } return m;
}
export const decalFor = (owner: string): "star" | "ring" | "cross" | "disc" => (owner === "R" ? "star" : owner === "G" ? "cross" : owner === "J" ? "disc" : "ring");
export function decal(w: number, mat: THREE.Material, x: number, y: number, z: number, ry = 0, rx = 0) { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, w), mat); m.position.set(x, y, z); m.rotation.set(rx, ry, 0); return m; }
