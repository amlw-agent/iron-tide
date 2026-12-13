// Procedural PBR texture generator (albedo + tangent-space normal + packed roughness/metalness).
// Everything is synthesised from tileable noise at runtime: original work, no downloaded textures.
import * as THREE from "three";
import { preloadTanks } from "./tankModels";
import { preloadSoldier } from "./soldierModel";
import type { Quality } from "./gfx";

const N = 256; const lat = new Float32Array(N * N); const lat2 = new Float32Array(N * N);
{ let a = 0x1234567; const r = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; for (let i = 0; i < N * N; i++) { lat[i] = r(); lat2[i] = r(); } }
const sm = (t: number) => t * t * (3 - 2 * t);
/** Tileable value noise: x,y in cell units, repeats every N cells. */
export function vnoise(x: number, y: number, L: Float32Array = lat, P = 0) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = sm(x - xi), yf = sm(y - yi);
  let x0: number, x1: number, y0: number, y1: number;
  if (P > 0) { x0 = ((xi % P) + P) % P & (N - 1); x1 = (((xi + 1) % P) + P) % P & (N - 1); y0 = (((yi % P) + P) % P & (N - 1)) * N; y1 = ((((yi + 1) % P) + P) % P & (N - 1)) * N; }
  else { x0 = xi & (N - 1); x1 = (xi + 1) & (N - 1); y0 = (yi & (N - 1)) * N; y1 = ((yi + 1) & (N - 1)) * N; }
  const a = L[y0 + x0]!, b = L[y0 + x1]!, c = L[y1 + x0]!, d = L[y1 + x1]!;
  return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
}
/** fBm on the unit square, exactly tileable when baseFreq is an integer. */
export function fbm(u: number, v: number, f: number, oct = 4, L: Float32Array = lat) {
  let s = 0, amp = 0.5, tot = 0;
  for (let o = 0; o < oct; o++) { s += vnoise(u * f, v * f, L, Math.round(f)) * amp; tot += amp; f *= 2; amp *= 0.5; }
  return s / tot;
}
export const fbm2 = (u: number, v: number, f: number, oct = 4) => fbm(u + 0.37, v + 0.61, f, oct, lat2);
const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

// ---- Real CC0 scans (Poly Haven, see README/ASSETS) -------------------------------------------------
// Files live in public/tex/<id>/{diff,nor,arm}.jpg (1024 px). preloadScans() decodes them at the quality's size;
// until then (or if a file fails to load) every recipe below falls back to its procedural version.
export const SCAN_IDS = ["forest_ground_04", "leafy_grass", "dense_sand", "coast_sand_01", "snow_02", "dark_rock", "dry_ground_rocks", "brown_mud_dry", "weathered_planks", "rusty_painted_metal", "poly_wool_herringbone", "rubberized_track"] as const;
export type ScanId = (typeof SCAN_IDS)[number];
interface Scan { size: number; diff: ImageData; nor: ImageData; arm: ImageData; mean: number; canvases: { diff: HTMLCanvasElement; nor: HTMLCanvasElement; arm: HTMLCanvasElement } }
const scans = new Map<string, Scan>(); const scanLoads = new Map<string, Promise<void>>();
const scanPx = (q: Quality) => (q === "high" ? 1024 : q === "medium" ? 512 : 256);
const loadImg = (url: string) => new Promise<HTMLImageElement>((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error(url)); im.src = url; });
const DIFF_FILTER: Record<string, string> = { dark_rock: "saturate(0.45) brightness(1.7)" };
function toCanvas(im: HTMLImageElement, size: number, filter = "none") { const c = document.createElement("canvas"); c.width = c.height = size; const g = c.getContext("2d", { willReadFrequently: true })!; g.imageSmoothingQuality = "high"; g.filter = filter; g.drawImage(im, 0, 0, size, size); return c; }
async function loadScan(id: string, q: Quality) {
  const key = `${id}|${scanPx(q)}`; if (scans.has(key)) return;
  const size = scanPx(q); const base = `${import.meta.env.BASE_URL}tex/${id}/`;
  const [d, n, a] = await Promise.all([loadImg(base + "diff.jpg"), loadImg(base + "nor.jpg"), loadImg(base + "arm.jpg")]);
  const canvases = { diff: toCanvas(d, size, DIFF_FILTER[id]), nor: toCanvas(n, size), arm: toCanvas(a, size) };
  const get = (c: HTMLCanvasElement) => c.getContext("2d")!.getImageData(0, 0, size, size);
  const diff = get(canvases.diff); let sum = 0; for (let i = 0; i < diff.data.length; i += 4) sum += diff.data[i]! * 0.3 + diff.data[i + 1]! * 0.59 + diff.data[i + 2]! * 0.11;
  scans.set(key, { size, diff, nor: get(canvases.nor), arm: get(canvases.arm), mean: sum / (diff.data.length / 4) / 255, canvases });
}
/** Decode all scans for a quality tier. Never rejects: a missing file just keeps the procedural fallback. */
export function preloadScans(q: Quality): Promise<void> {
  const k = String(scanPx(q)); let p = scanLoads.get(k);
  if (!p) { p = Promise.all([preloadRocks(), preloadTanks(), preloadSoldier(), preloadTreeCards(), ...SCAN_IDS.map((id) => loadScan(id, q).catch(() => { /* keep procedural */ }))]).then(() => undefined); scanLoads.set(k, p); }
  return p;
}
// ---- Tree cards: photographic alpha renders of Poly Haven CC0 trees (fir_sapling_medium, tree_small_02, island_tree_02), public/env/tree_*.png.
export type CardId = "fir_tall" | "fir_small" | "broadleaf" | "olive";
export const TREE_CARD_META: Record<CardId, { height: number; aspect: number }> = { fir_tall: { height: 9, aspect: 0.648 }, fir_small: { height: 6, aspect: 0.635 }, broadleaf: { height: 6.5, aspect: 1.243 }, olive: { height: 4.5, aspect: 1.943 } };
const cards = new Map<CardId, THREE.Texture>(); let cardLoad: Promise<void> | null = null;
export const treeCard = (id: CardId) => cards.get(id) ?? null;
export function preloadTreeCards(): Promise<void> {
  cardLoad ||= Promise.all((Object.keys(TREE_CARD_META) as CardId[]).map((id) => loadImg(`${import.meta.env.BASE_URL}env/tree_${id}.png`).then((im) => { const t = new THREE.Texture(im); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.generateMipmaps = true; t.needsUpdate = true; cards.set(id, t); }).catch(() => { /* keep procedural trees */ }))).then(() => undefined);
  return cardLoad;
}
// ---- Scanned rock models (Poly Haven rock_moss_set_01, CC0, decimated to ~400 tris each, 512 px textures; see public/models/LICENSE.md)
let rockGeos: THREE.BufferGeometry[] = []; let rockMat: THREE.Material | null = null; let rockLoad: Promise<void> | null = null;
export const rockModels = () => (rockMat && rockGeos.length ? { geos: rockGeos, mat: rockMat } : null);
export function preloadRocks(): Promise<void> {
  rockLoad ||= import("three/addons/loaders/GLTFLoader.js").then(({ GLTFLoader }) => new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}models/rocks.glb`)).then((gltf) => {
    const geos: THREE.BufferGeometry[] = []; let mat: THREE.Material | null = null;
    gltf.scene.updateMatrixWorld(true);
    gltf.scene.traverse((o) => { const m = o as THREE.Mesh; if (!m.isMesh) return; const g = m.geometry.clone(); g.applyMatrix4(m.matrixWorld); g.computeBoundingBox(); const b = g.boundingBox!; g.translate(-(b.min.x + b.max.x) / 2, -b.min.y - (b.max.y - b.min.y) * 0.12, -(b.min.z + b.max.z) / 2); const s = 2.6 / Math.max(b.max.x - b.min.x, b.max.z - b.min.z); g.scale(s, s, s); geos.push(g); mat ||= m.material as THREE.Material; });
    if (mat) { const sm = mat as THREE.MeshStandardMaterial; sm.roughness = 1; sm.envMapIntensity = 0.5; rockGeos = geos; rockMat = mat; }
  }).catch(() => { /* keep procedural rocks */ });
  return rockLoad;
}
const getScan = (id: ScanId, q: Quality) => scans.get(`${id}|${scanPx(q)}`);
function scanTex(c: HTMLCanvasElement, srgb: boolean) { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = 8; t.needsUpdate = true; return t; }
/** A scan used as-is (diffuse, GL normal, ARM = AO/rough/metal packed like our orm). */
function scanPBR(s: Scan): PBR { return { map: scanTex(s.canvases.diff, true), normalMap: scanTex(s.canvases.nor, false), orm: scanTex(s.canvases.arm, false) }; }

export interface Px { r: number; g: number; b: number; h: number; rough: number; metal: number }
export interface PBR { map: THREE.Texture; normalMap: THREE.Texture; orm: THREE.Texture }

function build(size: number, strength: number, px: (u: number, v: number, o: Px) => void, srgbMap = true, detail?: Scan, dMix = 0.6, useNormal = true): PBR {
  const col = new Uint8ClampedArray(size * size * 4), orm = new Uint8ClampedArray(size * size * 4), nrm = new Uint8ClampedArray(size * size * 4);
  const hgt = new Float32Array(size * size); const o: Px = { r: 0, g: 0, b: 0, h: 0, rough: 0.7, metal: 0 };
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    o.r = o.g = o.b = 0.5; o.h = 0; o.rough = 0.7; o.metal = 0; px(x / size, y / size, o);
    const i = y * size + x; hgt[i] = o.h; const k = i * 4;
    col[k] = clamp01(o.r) * 255; col[k + 1] = clamp01(o.g) * 255; col[k + 2] = clamp01(o.b) * 255; col[k + 3] = 255;
    orm[k] = 255; orm[k + 1] = clamp01(o.rough) * 255; orm[k + 2] = clamp01(o.metal) * 255; orm[k + 3] = 255;
  }
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const xl = hgt[y * size + ((x + size - 1) % size)]!, xr = hgt[y * size + ((x + 1) % size)]!, yu = hgt[((y + size - 1) % size) * size + x]!, yd = hgt[((y + 1) % size) * size + x]!;
    let nx = (xl - xr) * strength, ny = (yu - yd) * strength, nz = 1; const l = Math.hypot(nx, ny, nz); nx /= l; ny /= l; nz /= l;
    const k = (y * size + x) * 4; nrm[k] = (nx * 0.5 + 0.5) * 255; nrm[k + 1] = (ny * 0.5 + 0.5) * 255; nrm[k + 2] = (nz * 0.5 + 0.5) * 255; nrm[k + 3] = 255;
  }
  if (detail && detail.size === size) { // overlay real scan detail onto the procedural base: grain/wear in albedo, real normals + roughness
    const D = detail.diff.data, Nn = detail.nor.data, A = detail.arm.data;
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      const k = (y * size + x) * 4, j = ((size - 1 - y) * size + x) * 4;
      const lum = (D[j]! * 0.3 + D[j + 1]! * 0.59 + D[j + 2]! * 0.11) / 255 / Math.max(0.05, detail.mean); const f = 1 + (Math.min(1.8, Math.max(0.35, lum)) - 1) * dMix;
      col[k] = Math.min(255, col[k]! * f); col[k + 1] = Math.min(255, col[k + 1]! * f); col[k + 2] = Math.min(255, col[k + 2]! * f);
      if (useNormal) { nrm[k] = Nn[j]!; nrm[k + 1] = Nn[j + 1]!; nrm[k + 2] = Nn[j + 2]!; }
      orm[k + 1] = orm[k + 1]! * (1 - dMix) + A[j + 1]! * dMix;
    }
  }
  const mk = (data: Uint8ClampedArray, srgb: boolean) => { const t = new THREE.DataTexture(new Uint8Array(data.buffer.slice(0) as ArrayBuffer), size, size, THREE.RGBAFormat); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4; t.needsUpdate = true; return t; };
  return { map: mk(col, srgbMap), normalMap: mk(nrm, false), orm: mk(orm, false) };
}

const sizeFor = (q: Quality) => (q === "high" ? 1024 : q === "medium" ? 512 : 256);
const hex = (h: number) => [((h >> 16) & 255) / 255, ((h >> 8) & 255) / 255, (h & 255) / 255] as const;
const cache = new Map<string, PBR>();
const memo = (k: string, f: () => PBR) => { let v = cache.get(k); if (!v) { v = f(); cache.set(k, v); } return v; };
export function disposeTextures() { for (const p of cache.values()) { p.map.dispose(); p.normalMap.dispose(); p.orm.dispose(); } cache.clear(); }

export interface PaintOpts { camo?: [number, number, number]; panels?: number; panelsU?: number; wear?: number; dirt?: number; streaks?: number; gloss?: boolean }
/** Painted, riveted, weathered sheet metal: tanks, guns, aircraft skin, ship plating. */
export function paintTex(base: number, q: Quality, o: PaintOpts = {}): PBR {
  const key = `paint|${base}|${q}|${JSON.stringify(o)}`;
  const det = o.gloss || (o.streaks ?? 0) > 0.5 ? undefined : getScan("rusty_painted_metal", q); // ship hulls skip scan detail: UV projection stretches it into streaks
  return memo(key + (det ? "|scan" : ""), () => build(sizeFor(q), q === "low" ? 1.5 : 3, (u, v, p) => {
    const [br, bg, bb] = hex(base); const nPan = o.panels ?? 4; const wear = o.wear ?? 0.5, dirt = o.dirt ?? 0.5;
    let r = br, g = bg, b = bb;
    if (o.camo) {
      const wu = u + (fbm2(u, v, 4, 3) - 0.5) * 0.18, wv = v + (fbm(u, v, 4, 3) - 0.5) * 0.18;
      const c = fbm(wu, wv, 1.6, 4), c2 = fbm2(wu, wv, 2.2, 4); const [a1, a2, a3] = o.camo.map(hex) as unknown as [readonly number[], readonly number[], readonly number[]];
      const ss = (e0: number, e1: number, x: number) => clamp01((x - e0) / (e1 - e0));
      const k1 = ss(0.53, 0.545, c), k2 = ss(0.56, 0.575, c2) * (1 - k1), k3 = ss(0.4, 0.385, c) * (1 - k1) * (1 - k2) * 0.8;
      r = lerp(lerp(lerp(r, a1![0]!, k1), a2![0]!, k2), a3![0]!, k3); g = lerp(lerp(lerp(g, a1![1]!, k1), a2![1]!, k2), a3![1]!, k3); b = lerp(lerp(lerp(b, a1![2]!, k1), a2![2]!, k2), a3![2]!, k3);
    }
    const mott = 0.95 + fbm(u, v, 8, 4) * 0.1; r *= mott; g *= mott; b *= mott;
    // panel seams and rivets
    const nU = o.panelsU ?? nPan; const fu = (u * nU) % 1, fv = (v * nPan) % 1; const eu = Math.min(fu, 1 - fu), ev = Math.min(fv, 1 - fv);
    let h = 0; const seam = Math.min(eu, ev);
    if (seam < 0.008) { const k = 1 - seam / 0.008; h -= k * 0.8; r *= 1 - k * 0.45; g *= 1 - k * 0.45; b *= 1 - k * 0.45; }
    else if (seam < 0.035 && seam > 0.022) { // rivet rows
      const ru = (u * nU * 22) % 1, rv = (v * nPan * 22) % 1; const d = Math.hypot(ru - 0.5, rv - 0.5); if (d < 0.28) { h += (0.28 - d) * 3; r *= 1.1; g *= 1.1; b *= 1.1; }
    }
    // panels vary slightly in tone
    const pid = Math.floor(u * nU) * 7 + Math.floor(v * nPan) * 13; const tone = 0.94 + ((Math.sin(pid * 12.9898) * 43758.5453) % 1 + 1) % 1 * 0.1; r *= tone; g *= tone; b *= tone;
    // chipped paint exposing bare steel, concentrated at edges and in scratches
    const ridge = Math.abs(fbm(u, v, 24, 3) - 0.5) * 2; const chips = fbm2(u, v, 40, 2); const edge = 1 - clamp01(seam / 0.06);
    const worn = clamp01((chips - (0.74 - wear * 0.2)) * 12) * (0.45 + edge) + clamp01((0.06 - ridge) * 14) * wear * 0.4;
    p.metal = clamp01(worn) * 0.9; p.rough = lerp(o.gloss ? 0.4 : 0.62, 0.38, clamp01(worn));
    r = lerp(r, 0.5, clamp01(worn) * 0.8); g = lerp(g, 0.5, clamp01(worn) * 0.8); b = lerp(b, 0.52, clamp01(worn) * 0.8); h -= clamp01(worn) * 0.25;
    // dirt, soot and rust streaks running down
    const st = fbm(u, v * 0.12 + 0.5, 22, 3) * (o.streaks ?? 0.6); const grime = clamp01((fbm(u, v, 6, 4) - 0.5) * 1.5 * dirt + st * 0.55);
    const rust = clamp01((fbm2(u, v, 14, 3) - 0.64) * 5) * wear * 0.7;
    r = lerp(r, 0.17, grime * 0.4); g = lerp(g, 0.15, grime * 0.4); b = lerp(b, 0.13, grime * 0.4);
    r = lerp(r, 0.42, rust); g = lerp(g, 0.2, rust); b = lerp(b, 0.09, rust); p.rough = lerp(p.rough, 0.9, rust);
    p.r = r; p.g = g; p.b = b; p.h = h * 0.6 + fbm(u, v, 30, 2) * 0.05;
  }, true, det, 0.5));
}

export type GroundKind = "plains" | "forest" | "jungle" | "desert" | "tundra" | "mountain" | "island" | "sand" | "dirt";
const GROUND_SCAN: Record<GroundKind, ScanId> = { plains: "leafy_grass", forest: "forest_ground_04", jungle: "leafy_grass", island: "leafy_grass", desert: "dense_sand", sand: "coast_sand_01", tundra: "snow_02", mountain: "dry_ground_rocks", dirt: "brown_mud_dry" };
export function groundTex(kind: GroundKind, q: Quality, scan?: ScanId): PBR {
  const sc = getScan(scan ?? GROUND_SCAN[kind], q); if (sc) return memo(`ground|${scan ?? kind}|${q}|scan`, () => scanPBR(sc));
  return memo(`ground|${kind}|${q}`, () => build(sizeFor(q), 2.2, (u, v, p) => {
    const n1 = fbm(u, v, 6, 5), n2 = fbm2(u, v, 20, 4), n3 = fbm(u, v, 64, 2);
    let a: readonly number[], b: readonly number[], c: readonly number[]; p.rough = 0.95; p.metal = 0; let h = n2 * 0.5 + n3 * 0.5;
    switch (kind) {
      case "plains": case "forest": case "jungle": case "island": {
        const dark = kind === "plains" ? 0x4c5f2a : kind === "forest" ? 0x2c4220 : 0x22481f, mid = kind === "plains" ? 0x7a8a3d : kind === "forest" ? 0x4a5f2c : 0x356a2a, dry = 0x8f8a4c;
        a = hex(dark); b = hex(mid); c = hex(dry); const t = n1 * 1.3; const k = clamp01(t - 0.2);
        const blades = Math.abs(Math.sin((u * 220 + fbm(u, v, 30, 2) * 9) * 1)) * 0.2 * n3; // fine grain
        const dirtp = clamp01((fbm2(u, v, 7, 3) - 0.66) * 3.2) * 0.55; // bare earth patches
        p.r = lerp(lerp(a[0]!, b[0]!, k), c[0]!, clamp01(n2 - 0.6) * 1.6) + blades * 0.1; p.g = lerp(lerp(a[1]!, b[1]!, k), c[1]!, clamp01(n2 - 0.6) * 1.6) + blades * 0.1; p.b = lerp(lerp(a[2]!, b[2]!, k), c[2]!, clamp01(n2 - 0.6) * 1.6);
        p.r = lerp(p.r, 0.3, dirtp); p.g = lerp(p.g, 0.22, dirtp); p.b = lerp(p.b, 0.14, dirtp); h += blades; break;
      }
      case "desert": case "sand": {
        a = hex(0xb89a62); b = hex(0xd9bf86); const rip = Math.sin((u * 40 + fbm(u, v, 5, 3) * 8) * 6.2832) * 0.5 + 0.5;
        const t = n1 * 0.7 + rip * 0.25; p.r = lerp(a[0]!, b[0]!, t) * (0.92 + n3 * 0.16); p.g = lerp(a[1]!, b[1]!, t) * (0.92 + n3 * 0.16); p.b = lerp(a[2]!, b[2]!, t) * (0.92 + n3 * 0.16); h = rip * 0.35 + n3 * 0.4; p.rough = 1; break;
      }
      case "tundra": {
        a = hex(0xdde6ea); b = hex(0xaab6bd); c = hex(0x6e6a5c); const k = clamp01((n1 - 0.4) * 2.2); const bare = clamp01((fbm2(u, v, 8, 3) - 0.66) * 6);
        p.r = lerp(lerp(a[0]!, b[0]!, k), c[0]!, bare); p.g = lerp(lerp(a[1]!, b[1]!, k), c[1]!, bare); p.b = lerp(lerp(a[2]!, b[2]!, k), c[2]!, bare); p.rough = 0.55 + bare * 0.4; h = n2 * 0.6; break;
      }
      case "mountain": {
        a = hex(0x4e4b44); b = hex(0x8a8579); const strata = Math.sin((v * 30 + fbm(u, v, 4, 4) * 12) * 6.2832) * 0.5 + 0.5; const k = n1 * 0.6 + strata * 0.3 + n3 * 0.2;
        p.r = lerp(a[0]!, b[0]!, k); p.g = lerp(a[1]!, b[1]!, k); p.b = lerp(a[2]!, b[2]!, k); h = (1 - Math.abs(fbm(u, v, 12, 4) - 0.5) * 2) * 0.8 + strata * 0.2; break;
      }
      default: { a = hex(0x4d3b2a); b = hex(0x7a6246); const k = n1; p.r = lerp(a[0]!, b[0]!, k) * (0.9 + n3 * 0.2); p.g = lerp(a[1]!, b[1]!, k) * (0.9 + n3 * 0.2); p.b = lerp(a[2]!, b[2]!, k) * (0.9 + n3 * 0.2); h = n2 + n3 * 0.5; }
    }
    p.h = h;
  }));
}

/** Tileable ocean ripple normal map. */
export function waterTex(q: Quality): PBR {
  return memo(`water|${q}`, () => build(sizeFor(q), 3.2, (u, v, p) => {
    const w1 = fbm(u, v, 6, 4), w2 = fbm2(u + w1 * 0.1, v, 14, 4); const crest = Math.abs(w2 - 0.5) * 2; p.h = (1 - crest) * 0.9 + w1 * 0.3; p.r = 0.05; p.g = 0.2; p.b = 0.27; p.rough = 0.16; p.metal = 0;
  }));
}
export function deckTex(q: Quality, base = 0x8a7352): PBR {
  const dsc = getScan("weathered_planks", q);
  return memo(`deck|${base}|${q}${dsc ? "|scan" : ""}`, () => build(sizeFor(q), 2.4, (u, v, p) => {
    const planks = 14, pv = v * planks; const fv = pv % 1; const id = Math.floor(pv); const sh = ((Math.sin(id * 78.233) * 43758.5453) % 1 + 1) % 1;
    const butt = Math.floor(u * 3 + sh * 3); const bu = (u * 3 + sh * 3) % 1; const grain = fbm(u * 0.5 + sh, v, 40, 3) * 0.5 + fbm2(u, v, 8, 2) * 0.5;
    const [r0, g0, b0] = hex(base); const tone = 0.78 + sh * 0.35 + grain * 0.25 + (butt % 2) * 0.05;
    const gap = Math.min(fv, 1 - fv) < 0.04 || bu < 0.006 ? 1 : 0; p.r = r0 * tone * (gap ? 0.35 : 1); p.g = g0 * tone * (gap ? 0.35 : 1); p.b = b0 * tone * (gap ? 0.35 : 1); p.h = gap ? -0.8 : grain * 0.4; p.rough = 0.85;
  }, true, dsc, 0.55, false));
}
export function fabricTex(q: Quality, base: number): PBR {
  const fsc = getScan("poly_wool_herringbone", q);
  return memo(`fabric|${base}|${q}${fsc ? "|scan" : ""}`, () => build(Math.min(sizeFor(q), 512), 2.0, (u, v, p) => {
    const [r0, g0, b0] = hex(base); const wu = Math.sin(u * 220) * 0.5 + 0.5, wv = Math.sin(v * 220) * 0.5 + 0.5; const w = (wu * wv) * 0.18; const m = 0.85 + fbm(u, v, 10, 3) * 0.3;
    p.r = r0 * m * (0.92 + w); p.g = g0 * m * (0.92 + w); p.b = b0 * m * (0.92 + w); p.h = w + fbm(u, v, 18, 2) * 0.1; p.rough = 0.95;
  }, true, fsc, 0.7));
}
/** Tank track links and rubber. */
export function trackTex(q: Quality): PBR {
  const tsc = getScan("rubberized_track", q);
  return memo(`track|${q}${tsc ? "|scan" : ""}`, () => build(Math.min(sizeFor(q), 512), 3.5, (u, v, p) => {
    const f = (u * 16) % 1; const link = f < 0.12 ? -1 : f > 0.5 && f < 0.62 ? 0.6 : 0.2; const grime = fbm(u, v, 12, 3);
    const c = 0.16 + grime * 0.1; p.r = c * 1.05; p.g = c; p.b = c * 0.95; p.h = link; p.rough = 0.8; p.metal = 0.5;
  }, true, tsc, 0.6));
}
