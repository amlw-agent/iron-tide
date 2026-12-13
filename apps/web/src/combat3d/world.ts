// The battlefield itself: sky, light, terrain or ocean, scenery. All procedural.
import * as THREE from "three";
import { QUALITY, clamp, rnd, type Quality } from "./gfx";
import { groundTex, waterTex, type GroundKind } from "./tex";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { puffTex } from "./gfx";

export interface Mood { name: string; skyTop: number; skyHorizon: number; fog: number; fogDensity: number; sun: number; sunIntensity: number; sunDir: [number, number, number]; hemiSky: number; hemiGround: number; exposure: number }
export const MOODS: Mood[] = [
  { name: "dawn", skyTop: 0x3a4f78, skyHorizon: 0xf0a56a, fog: 0xc99a7a, fogDensity: 0.0042, sun: 0xffb780, sunIntensity: 2.6, sunDir: [-0.9, 0.35, 0.5], hemiSky: 0x8fa0c8, hemiGround: 0x4a3b30, exposure: 1.0 },
  { name: "noon", skyTop: 0x2f6fb8, skyHorizon: 0xcfe2ee, fog: 0xb5c8d4, fogDensity: 0.0032, sun: 0xfff2dd, sunIntensity: 3.2, sunDir: [0.4, 1, 0.5], hemiSky: 0xa8c8ee, hemiGround: 0x4a4a3a, exposure: 0.95 },
  { name: "dusk", skyTop: 0x3a3f6e, skyHorizon: 0xd9825a, fog: 0x8f7468, fogDensity: 0.0042, sun: 0xffa060, sunIntensity: 2.3, sunDir: [0.9, 0.28, -0.45], hemiSky: 0x7b78b0, hemiGround: 0x3b2c2c, exposure: 1.0 },
  { name: "overcast", skyTop: 0x5d6770, skyHorizon: 0xaab3b8, fog: 0x8f999f, fogDensity: 0.0058, sun: 0xdde4ea, sunIntensity: 1.7, sunDir: [0.2, 1, 0.3], hemiSky: 0xa0aab2, hemiGround: 0x3a3c3c, exposure: 1.0 },
];

interface Biome { ground: number; ground2: number; amp: number; trees: "none" | "oak" | "pine" | "palm" | "dense"; rocks: number; peaks: boolean; snow?: boolean }
const BIOMES: Record<string, Biome> = {
  plains: { ground: 0x6f7d3e, ground2: 0x8a8a4a, amp: 5, trees: "oak", rocks: 0.05, peaks: false },
  forest: { ground: 0x3f5a2c, ground2: 0x52672f, amp: 8, trees: "dense", rocks: 0.05, peaks: false },
  jungle: { ground: 0x2f5a2a, ground2: 0x436b2e, amp: 7, trees: "palm", rocks: 0.05, peaks: false },
  desert: { ground: 0xc4a46a, ground2: 0xd8bb82, amp: 9, trees: "none", rocks: 0.12, peaks: false },
  tundra: { ground: 0xdfe5e8, ground2: 0xbac4c8, amp: 5, trees: "pine", rocks: 0.1, peaks: false, snow: true },
  mountain: { ground: 0x7d786c, ground2: 0x5e5a50, amp: 22, trees: "pine", rocks: 0.5, peaks: true },
  island: { ground: 0x7d8f48, ground2: 0xd2c08a, amp: 4, trees: "palm", rocks: 0.05, peaks: false },
};

// cheap value noise
const h2 = (x: number, y: number, s: number) => { const n = Math.sin(x * 127.1 + y * 311.7 + s * 74.7) * 43758.5453; return n - Math.floor(n); };
const smooth = (t: number) => t * t * (3 - 2 * t);
function noise(x: number, y: number, s: number) {
  const xi = Math.floor(x), yi = Math.floor(y), xf = smooth(x - xi), yf = smooth(y - yi);
  const a = h2(xi, yi, s), b = h2(xi + 1, yi, s), c = h2(xi, yi + 1, s), d = h2(xi + 1, yi + 1, s);
  return a + (b - a) * xf + (c - a) * yf + (a - b - c + d) * xf * yf;
}
const fbm = (x: number, y: number, s: number) => noise(x, y, s) * 0.55 + noise(x * 2.1, y * 2.1, s + 3) * 0.3 + noise(x * 4.3, y * 4.3, s + 7) * 0.15;

export interface World {
  group: THREE.Group; groundY: (x: number, z: number) => number; mood: Mood; sun: THREE.DirectionalLight; water?: THREE.Mesh;
  update(t: number, center: THREE.Vector3): void; dispose(): void; coastX: number | null;
}

export function buildWorld(seed: number, terrain: string, sea: boolean, coast: boolean, quality: Quality, scene: THREE.Scene, renderer: THREE.WebGLRenderer): World {
  const Q = QUALITY[quality]; const group = new THREE.Group(); scene.add(group);
  const mood = MOODS[(seed >>> 3) % MOODS.length]!;
  const biome = BIOMES[terrain] ?? BIOMES.plains!;
  const s = seed % 97;
  const disposables: { dispose(): void }[] = [];

  // sky dome
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: { top: { value: new THREE.Color(mood.skyTop) }, hor: { value: new THREE.Color(mood.skyHorizon) }, sunDir: { value: new THREE.Vector3(...mood.sunDir).normalize() }, sunCol: { value: new THREE.Color(mood.sun) } },
    vertexShader: "varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }",
    fragmentShader: `varying vec3 vP; uniform vec3 top; uniform vec3 hor; uniform vec3 sunDir; uniform vec3 sunCol;
      void main(){ vec3 d=normalize(vP); float h=clamp(d.y,0.,1.); vec3 c=mix(hor,top,pow(h,0.55));
        float sd=max(dot(d,sunDir),0.); c+=sunCol*(pow(sd,64.)*1.4+pow(sd,6.)*0.28); gl_FragColor=vec4(c,1.); }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(900, 24, 16), skyMat); sky.renderOrder = -10; group.add(sky); disposables.push(sky.geometry, skyMat);
  // image-based lighting: bake the procedural sky into an environment map so metal and paint reflect it
  let envRT: THREE.WebGLRenderTarget | null = null;
  if (quality !== "low") {
    const pm = new THREE.PMREMGenerator(renderer); const es = new THREE.Scene();
    const eSky = new THREE.Mesh(new THREE.SphereGeometry(50, 24, 16), skyMat); es.add(eSky);
    const eGround = new THREE.Mesh(new THREE.CircleGeometry(48, 24).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: new THREE.Color(mood.hemiGround).multiplyScalar(1.8) })); eGround.position.y = -0.5; es.add(eGround);
    envRT = pm.fromScene(es, 0.02); pm.dispose(); scene.environment = envRT.texture; (scene as any).environmentIntensity = 0.9; eGround.geometry.dispose();
  }
  scene.fog = new THREE.FogExp2(mood.fog, mood.fogDensity * (sea ? 0.38 : 1)); scene.background = new THREE.Color(mood.skyHorizon);
  renderer.toneMappingExposure = mood.exposure;

  // drifting cloud banks
  const cloudTex = puffTex(); const cloudMat = new THREE.SpriteMaterial({ map: cloudTex, color: new THREE.Color(mood.skyHorizon).lerp(new THREE.Color(0xffffff), 0.55), transparent: true, opacity: mood.name === "overcast" ? 0.85 : 0.55, depthWrite: false, fog: false });
  const clouds: THREE.Sprite[] = []; { let a = seed ^ 0x5bd1e995; const rr = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const n = quality === "low" ? 10 : 22; for (let i = 0; i < n; i++) { const s = new THREE.Sprite(cloudMat); const ang = rr() * Math.PI * 2, d = 500 + rr() * 300; s.position.set(Math.cos(ang) * d, 110 + rr() * 140, Math.sin(ang) * d); s.scale.set(240 + rr() * 260, 70 + rr() * 60, 1); s.renderOrder = -5; group.add(s); clouds.push(s); } }
  disposables.push(cloudTex, cloudMat);
  // lights
  const boost = Q.post ? 2.0 : 1; // the filmic tone-map in High quality needs a brighter input
  const hemi = new THREE.HemisphereLight(mood.hemiSky, mood.hemiGround, 1.0 * boost); group.add(hemi);
  const sun = new THREE.DirectionalLight(mood.sun, mood.sunIntensity * boost); sun.position.set(...mood.sunDir).multiplyScalar(160);
  if (Q.shadows) { sun.castShadow = true; sun.shadow.mapSize.set(Q.shadowMap, Q.shadowMap); const c = sun.shadow.camera; c.left = c.bottom = -(sea ? 160 : 80); c.right = c.top = sea ? 160 : 80; c.near = 10; c.far = 420; sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.4; }
  group.add(sun); group.add(sun.target);

  // ground height
  const coastX = coast ? -62 : null;
  const groundY = (x: number, z: number) => {
    if (sea) return -50;
    const d = Math.hypot(x, z * 0.8); const flat = smooth(clamp((d - 70) / 80, 0, 1));
    let h = (fbm(x * 0.012, z * 0.012, s) - 0.45) * biome.amp * 2.6 * flat + (fbm(x * 0.09, z * 0.09, s + 11) - 0.5) * 0.7;
    if (terrain === "desert") h += Math.sin(x * 0.045 + fbm(z * 0.02, 0, s) * 6) * 1.6 * flat;
    if (terrain === "island") h = h - smooth(clamp((d - 85) / 40, 0, 1)) * 14 + 0.6;
    if (coastX !== null) h -= smooth(clamp((coastX + 8 - x) / 18, 0, 1)) * 12;
    return h;
  };

  if (!sea) {
    const N = Q.segs, SZ = 760; const g = new THREE.PlaneGeometry(SZ, SZ, N, N); g.rotateX(-Math.PI / 2);
    const pos = g.attributes.position!; const col = new Float32Array(pos.count * 3); const c1 = new THREE.Color(biome.ground), c2 = new THREE.Color(biome.ground2), cr = new THREE.Color(0x6d675d), cs = new THREE.Color(0xe9eef0), sand = new THREE.Color(0xcdbb8c);
    const tmp = new THREE.Color(); const WHITE = new THREE.Color(1, 1, 1);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i), y = groundY(x, z); pos.setY(i, y);
      const n = fbm(x * 0.05, z * 0.05, s + 5) * 0.7 + noise(x * 0.35, z * 0.35, s + 9) * 0.3; tmp.copy(c1).lerp(c2, n * 1.15 - 0.1); const patch = noise(x * 0.018, z * 0.018, s + 21); tmp.multiplyScalar(0.82 + patch * 0.36); tmp.lerp(WHITE, terrain === "mountain" ? 0.88 : 0.55); // vertex colour is only a tint: the albedo comes from the texture
      if (y > 9) tmp.lerp(cr, clamp((y - 9) / 8, 0, 0.9)); if (y > 16 && terrain === "mountain") tmp.lerp(cs, clamp((y - 16) / 6, 0, 1));
      if (coastX !== null && x < coastX + 14) tmp.lerp(sand, clamp((coastX + 14 - x) / 10, 0, 1));
      if (terrain === "island" && Math.hypot(x, z * 0.8) > 62) tmp.lerp(sand, 0.8);
      col.set([tmp.r, tmp.g, tmp.b], i * 3);
    }
    g.setAttribute("color", new THREE.BufferAttribute(col, 3)); g.computeVertexNormals();
    const gk: GroundKind = (["plains", "forest", "jungle", "desert", "tundra", "mountain", "island"].includes(terrain) ? terrain : "plains") as GroundKind;
    const gt = groundTex(gk, quality); for (const t of [gt.map, gt.normalMap, gt.orm]) t.repeat.set(64, 64);
    const land = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, map: gt.map, normalMap: gt.normalMap, normalScale: new THREE.Vector2(1.1, 1.1), roughnessMap: gt.orm, roughness: 1, metalness: 0 })); land.receiveShadow = true; group.add(land); disposables.push(g, land.material as THREE.Material);
  }

  // water (open sea, coasts, islands)
  let water: THREE.Mesh | undefined;
  if (sea || coast || terrain === "island") {
    const WN = quality === "low" ? 40 : 72; const g = new THREE.PlaneGeometry(1500, 1500, WN, WN); g.rotateX(-Math.PI / 2);
    const wt = waterTex(quality); wt.normalMap.repeat.set(70, 70); wt.normalMap.wrapS = wt.normalMap.wrapT = THREE.RepeatWrapping;
    const m = new THREE.MeshStandardMaterial({ color: sea ? 0x0f4058 : 0x1f5a6c, roughness: 0.14, metalness: 0.25, normalMap: wt.normalMap, normalScale: new THREE.Vector2(0.9, 0.9), envMapIntensity: 1.6 });
    water = new THREE.Mesh(g, m); water.receiveShadow = true; water.position.y = sea ? 0 : -0.8; group.add(water); disposables.push(g, m);
    (water.userData as any).base = Float32Array.from(g.attributes.position!.array);
  }

  // scenery
  const rng = (() => { let a = seed; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; })();
  if (!sea) {
    const scatter = (count: number, parts: [THREE.BufferGeometry, THREE.Material][], place: (m: THREE.Matrix4, x: number, y: number, z: number, r: number) => void, minD: number) => {
      const ims = parts.map(([geo, material]) => { const im = new THREE.InstancedMesh(geo, material, count); im.castShadow = true; im.receiveShadow = true; group.add(im); disposables.push(geo, material); return im; });
      let k = 0; const m = new THREE.Matrix4();
      for (let i = 0; i < count * 3 && k < count; i++) {
        const a = rng() * Math.PI * 2, d = minD + rng() * (330 - minD), x = Math.cos(a) * d * 1.1, z = Math.sin(a) * d;
        const y = groundY(x, z); if (y < 0.2) continue;
        place(m, x, y, z, rng()); for (const im of ims) im.setMatrixAt(k, m); k++;
      }
      for (const im of ims) im.count = k;
      return ims;
    };
    const T = biome.trees; const nT = T === "none" ? 0 : Math.round(Q.trees * (T === "dense" ? 2.4 : T === "oak" ? 0.7 : 1.4));
    const q = new THREE.Quaternion(), e = new THREE.Euler(), sc = new THREE.Vector3(), p = new THREE.Vector3();
    if (nT) {
      const kind = T === "pine" ? "pine" : T === "palm" ? "palm" : "oak";
      const crown = kind === "pine" ? new THREE.ConeGeometry(2.6, 9, 7).translate(0, 7, 0) : kind === "palm" ? new THREE.ConeGeometry(4.2, 1.5, 7).translate(0, 9.5, 0) : new THREE.IcosahedronGeometry(3.6, 0).translate(0, 7.5, 0);
      const trunk = new THREE.CylinderGeometry(0.35, 0.55, 8, 5).translate(0, 4, 0);
      const cm = new THREE.MeshStandardMaterial({ color: kind === "pine" ? (biome.snow ? 0xe3eaee : 0x264a33) : kind === "palm" ? 0x3f7d2c : 0x3d5f2a, roughness: 0.9, flatShading: true });
      const tm = new THREE.MeshStandardMaterial({ color: 0x4a3a2a, roughness: 1 });
      const placer = (m: THREE.Matrix4, x: number, y: number, z: number, r: number) => { const s1 = 0.7 + r * 1.0; e.set(kind === "palm" ? (r - 0.5) * 0.3 : 0, r * 6, 0); q.setFromEuler(e); sc.set(s1, s1 * (0.9 + r * 0.3), s1); p.set(x, y - 0.2, z); m.compose(p, q, sc); };
      const treeIms = scatter(nT, [[crown, cm], [trunk, tm]], placer, 62); const tc = new THREE.Color();
      for (let i = 0; i < treeIms[0]!.count; i++) { tc.setHSL(0.25 + rng() * 0.08 - 0.04, 0.35 + rng() * 0.2, 0.75 + rng() * 0.45); treeIms[0]!.setColorAt(i, tc); }
    }
    // grass tufts scattered across the playing field give the ground real scale
    if (!["desert", "mountain"].includes(terrain) || terrain === "desert") {
      const cnv = document.createElement("canvas"); cnv.width = 128; cnv.height = 128; const cx = cnv.getContext("2d")!;
      for (let i = 0; i < 26; i++) { const x = 8 + Math.random() * 112, h = 40 + Math.random() * 78, lean = (Math.random() - 0.5) * 26; cx.strokeStyle = biome.snow ? `hsl(${40 + Math.random() * 15}, 25%, ${50 + Math.random() * 20}%)` : `hsl(${terrain === "desert" ? 42 : 70 + Math.random() * 28}, ${terrain === "desert" ? 35 : 38}%, ${22 + Math.random() * 22}%)`; cx.lineWidth = 2.2 + Math.random() * 2; cx.beginPath(); cx.moveTo(x, 128); cx.quadraticCurveTo(x + lean * 0.3, 128 - h * 0.55, x + lean, 128 - h); cx.stroke(); }
      const ttex = new THREE.CanvasTexture(cnv); ttex.colorSpace = THREE.SRGBColorSpace; const tg: THREE.BufferGeometry[] = [];
      for (let i = 0; i < 3; i++) { const pg = new THREE.PlaneGeometry(1.9, 1.9).translate(0, 0.95, 0); pg.rotateY((i * Math.PI) / 3); tg.push(pg); }
      const merged = mergeGeometries(tg)!; const tm2 = new THREE.MeshStandardMaterial({ map: ttex, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 1, color: 0xffffff });
      const cnt = Q.trees * (terrain === "desert" ? 1.5 : 7); const im = new THREE.InstancedMesh(merged, tm2, cnt); const m4 = new THREE.Matrix4(), qq = new THREE.Quaternion(), ee = new THREE.Euler(), pp = new THREE.Vector3(), ss = new THREE.Vector3(), cc = new THREE.Color(); let kk = 0;
      for (let i = 0; i < cnt * 2 && kk < cnt; i++) { const a = rng() * Math.PI * 2, d = 6 + Math.pow(rng(), 0.7) * 150, x = Math.cos(a) * d * 1.15, z = Math.sin(a) * d; const y = groundY(x, z); if (y < 0.1) continue; ee.set(0, rng() * 6, 0); qq.setFromEuler(ee); const sc2 = 0.35 + rng() * 0.6; ss.set(sc2, sc2 * (0.7 + rng() * 0.7), sc2); pp.set(x, y - 0.05, z); m4.compose(pp, qq, ss); im.setMatrixAt(kk, m4); cc.setHSL(0.18 + rng() * 0.1, 0.3 + rng() * 0.25, 0.5 + rng() * 0.35); im.setColorAt(kk, cc); kk++; }
      im.count = kk; im.receiveShadow = true; group.add(im); disposables.push(merged, tm2, ttex);
    }
    const nR = Math.round(Q.trees * biome.rocks * 2);
    if (nR) scatter(nR, [[new THREE.DodecahedronGeometry(2, 0), new THREE.MeshStandardMaterial({ color: 0x77736a, roughness: 1, flatShading: true })]], (m, x, y, z, r) => { e.set(r * 3, r * 9, 0); q.setFromEuler(e); const k = 0.6 + r * 2.4; sc.set(k * 1.4, k, k * 1.1); p.set(x, y, z); m.compose(p, q, sc); }, 46);
    if (biome.peaks) {
      const geo = new THREE.ConeGeometry(34, 90, 6, 1); const m = new THREE.MeshStandardMaterial({ color: 0x6b675e, roughness: 1, flatShading: true });
      const snow = new THREE.MeshStandardMaterial({ color: 0xf0f4f6, roughness: 0.9, flatShading: true }); const cap = new THREE.ConeGeometry(14, 32, 6, 1).translate(0, 29, 0);
      for (let i = 0; i < 11; i++) { const a = (i / 11) * Math.PI * 2 + rng() * 0.3, d = 330 + rng() * 80; const x = Math.cos(a) * d, z = Math.sin(a) * d; const k = 0.8 + rng() * 1.1;
        const mt = new THREE.Mesh(geo, m); mt.position.set(x, 30 * k, z); mt.scale.set(k * 1.5, k, k * 1.5); mt.rotation.y = rng() * 3; group.add(mt);
        const sc2 = new THREE.Mesh(cap, snow); sc2.position.copy(mt.position); sc2.scale.copy(mt.scale); sc2.rotation.y = mt.rotation.y; sc2.position.y += 30 * k - 30 * k * 0.0; sc2.position.y = 30 * k + 0; group.add(sc2); }
      disposables.push(geo, m, snow, cap);
    }
  }

  const tmpV = new THREE.Vector3();
  return {
    group, groundY, mood, sun, water, coastX,
    update(t, center) {
      sun.position.copy(center).add(tmpV.set(...mood.sunDir).normalize().multiplyScalar(180)); sun.target.position.copy(center); sun.target.updateMatrixWorld();
      skyMat.uniforms.sunDir!.value.set(...mood.sunDir).normalize(); for (const c of clouds) c.position.x += 0.6 * 0.016;
      if (water) {
        const nm = (water.material as THREE.MeshStandardMaterial).normalMap; if (nm) { nm.offset.set(t * 0.012, t * 0.007); }
        const pos = (water.geometry as THREE.PlaneGeometry).attributes.position!; const base = (water.userData as any).base as Float32Array; const amp = sea ? 1.0 : 0.5;
        for (let i = 0; i < pos.count; i++) { const x = base[i * 3]!, z = base[i * 3 + 2]!; pos.setY(i, (Math.sin(x * 0.035 + t * 0.9) * 0.9 + Math.sin(z * 0.05 + t * 1.2) * 0.6 + Math.sin((x + z) * 0.11 + t * 1.9) * 0.3) * amp); }
        pos.needsUpdate = true; if (quality !== "low") water.geometry.computeVertexNormals();
      }
    },
    dispose() { scene.remove(group); for (const d of disposables) d.dispose(); scene.fog = null; scene.environment = null; envRT?.dispose(); },
  };
}
export { rnd };
