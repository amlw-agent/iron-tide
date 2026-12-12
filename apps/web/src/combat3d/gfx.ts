// Low-level visual building blocks: pooled particles, debris, decals, shockwaves.
// Everything is procedural (no downloaded assets), so there are no licences to track.
import * as THREE from "three";

export type Quality = "low" | "medium" | "high";
export const QUALITY = {
  low: { particles: 600, shadows: false, post: false, dpr: 1, lights: 0, trees: 60, shadowMap: 0, segs: 48 },
  medium: { particles: 1600, shadows: true, post: true, dpr: 1.5, lights: 2, trees: 160, shadowMap: 1024, segs: 96 },
  high: { particles: 3600, shadows: true, post: true, dpr: 2, lights: 3, trees: 320, shadowMap: 2048, segs: 160 },
} as const;

export const rnd = (a = 0, b = 1) => a + Math.random() * (b - a);
export const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Procedural soft textures drawn on a canvas. */
function canvasTex(size: number, draw: (g: CanvasRenderingContext2D, s: number) => void) {
  const c = document.createElement("canvas"); c.width = c.height = size;
  draw(c.getContext("2d")!, size);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}
export const glowTex = () => canvasTex(64, (g, s) => {
  const r = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  r.addColorStop(0, "rgba(255,255,255,1)"); r.addColorStop(0.25, "rgba(255,255,255,.55)"); r.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = r; g.fillRect(0, 0, s, s);
});
export const puffTex = () => canvasTex(128, (g, s) => {
  for (let i = 0; i < 14; i++) {
    const x = s / 2 + rnd(-s * 0.22, s * 0.22), y = s / 2 + rnd(-s * 0.22, s * 0.22), rad = rnd(s * 0.14, s * 0.3);
    const r = g.createRadialGradient(x, y, 0, x, y, rad);
    r.addColorStop(0, "rgba(255,255,255,.55)"); r.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = r; g.fillRect(0, 0, s, s);
  }
});

const VERT = /* glsl */ `
attribute float aSize; attribute vec4 aColor; varying vec4 vColor; uniform float uScale;
void main(){ vColor=aColor; vec4 mv=modelViewMatrix*vec4(position,1.); gl_PointSize=aSize*uScale/max(0.1,-mv.z); gl_Position=projectionMatrix*mv; }`;
const FRAG = /* glsl */ `
uniform sampler2D uMap; varying vec4 vColor;
void main(){ vec4 t=texture2D(uMap,gl_PointCoord); gl_FragColor=vec4(vColor.rgb, vColor.a*t.a); if(gl_FragColor.a<0.004) discard; }`;

interface P { x: number; y: number; z: number; vx: number; vy: number; vz: number; life: number; max: number; s0: number; s1: number; c0: THREE.Color; c1: THREE.Color; a0: number; grav: number; drag: number; on: boolean }

export class Particles {
  points: THREE.Points; private ps: P[]; private pos: Float32Array; private size: Float32Array; private col: Float32Array; private cursor = 0;
  private mat: THREE.ShaderMaterial; private geo: THREE.BufferGeometry;
  constructor(public cap: number, tex: THREE.Texture, additive: boolean) {
    this.ps = Array.from({ length: cap }, () => ({ x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1, s0: 1, s1: 1, c0: new THREE.Color(), c1: new THREE.Color(), a0: 1, grav: 0, drag: 0, on: false }));
    this.pos = new Float32Array(cap * 3).fill(0); this.size = new Float32Array(cap); this.col = new Float32Array(cap * 4);
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute("position", new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("aSize", new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute("aColor", new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: tex }, uScale: { value: 600 } }, vertexShader: VERT, fragmentShader: FRAG,
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    this.points = new THREE.Points(this.geo, this.mat); this.points.frustumCulled = false; this.points.renderOrder = additive ? 12 : 10;
  }
  setScale(s: number) { this.mat.uniforms.uScale!.value = s; }
  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, s0: number, s1: number, c0: THREE.ColorRepresentation, c1: THREE.ColorRepresentation, a0 = 1, grav = 0, drag = 0) {
    const p = this.ps[this.cursor]!; this.cursor = (this.cursor + 1) % this.cap;
    p.x = x; p.y = y; p.z = z; p.vx = vx; p.vy = vy; p.vz = vz; p.life = life; p.max = life; p.s0 = s0; p.s1 = s1;
    p.c0.set(c0); p.c1.set(c1); p.a0 = a0; p.grav = grav; p.drag = drag; p.on = true;
  }
  update(dt: number) {
    for (let i = 0; i < this.cap; i++) {
      const p = this.ps[i]!;
      if (!p.on) { this.size[i] = 0; continue; }
      p.life -= dt;
      if (p.life <= 0) { p.on = false; this.size[i] = 0; continue; }
      const k = 1 - p.life / p.max, d = Math.max(0, 1 - p.drag * dt);
      p.vx *= d; p.vy = p.vy * d - p.grav * dt; p.vz *= d;
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      this.pos[i * 3] = p.x; this.pos[i * 3 + 1] = p.y; this.pos[i * 3 + 2] = p.z;
      this.size[i] = lerp(p.s0, p.s1, k);
      this.col[i * 4] = lerp(p.c0.r, p.c1.r, k); this.col[i * 4 + 1] = lerp(p.c0.g, p.c1.g, k); this.col[i * 4 + 2] = lerp(p.c0.b, p.c1.b, k);
      this.col[i * 4 + 3] = p.a0 * (k < 0.08 ? k / 0.08 : 1) * (1 - k) ** 0.9;
    }
    this.geo.attributes.position!.needsUpdate = true; this.geo.attributes.aSize!.needsUpdate = true; this.geo.attributes.aColor!.needsUpdate = true;
  }
  dispose() { this.geo.dispose(); this.mat.dispose(); }
}

/** Tumbling chunks of wreckage. */
export class Debris {
  mesh: THREE.InstancedMesh; private d: { p: THREE.Vector3; v: THREE.Vector3; r: THREE.Euler; w: THREE.Vector3; s: THREE.Vector3; on: boolean; rest: boolean }[]; private cur = 0; private m = new THREE.Matrix4(); private q = new THREE.Quaternion();
  constructor(private cap: number, private groundY: (x: number, z: number) => number) {
    this.mesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshStandardMaterial({ color: 0x4a4038, roughness: 0.95, metalness: 0.2 }), cap);
    this.mesh.frustumCulled = false; this.mesh.castShadow = true;
    this.d = Array.from({ length: cap }, () => ({ p: new THREE.Vector3(0, -999, 0), v: new THREE.Vector3(), r: new THREE.Euler(), w: new THREE.Vector3(), s: new THREE.Vector3(0, 0, 0), on: false, rest: false }));
    this.m.makeScale(0, 0, 0); for (let i = 0; i < cap; i++) this.mesh.setMatrixAt(i, this.m);
  }
  burst(x: number, y: number, z: number, n: number, power: number, size: number) {
    for (let i = 0; i < n; i++) {
      const d = this.d[this.cur]!; this.cur = (this.cur + 1) % this.cap;
      const a = rnd(0, Math.PI * 2), up = rnd(0.5, 1.4);
      d.p.set(x, y, z); d.v.set(Math.cos(a) * rnd(0.3, 1) * power, up * power, Math.sin(a) * rnd(0.3, 1) * power);
      d.w.set(rnd(-9, 9), rnd(-9, 9), rnd(-9, 9)); d.r.set(rnd(0, 6), rnd(0, 6), rnd(0, 6));
      const s = rnd(0.15, 0.5) * size; d.s.set(s * rnd(0.6, 1.6), s * rnd(0.3, 1), s * rnd(0.6, 1.4)); d.on = true; d.rest = false;
    }
  }
  update(dt: number) {
    for (let i = 0; i < this.cap; i++) {
      const d = this.d[i]!; if (!d.on || d.rest) continue;
      d.v.y -= 22 * dt; d.p.addScaledVector(d.v, dt);
      d.r.x += d.w.x * dt; d.r.y += d.w.y * dt; d.r.z += d.w.z * dt;
      const gy = this.groundY(d.p.x, d.p.z);
      if (d.p.y < gy + d.s.y * 0.4) {
        if (gy < -0.2) { d.on = false; this.m.makeScale(0, 0, 0); this.mesh.setMatrixAt(i, this.m); continue; } // fell in the sea
        d.p.y = gy + d.s.y * 0.4;
        if (Math.abs(d.v.y) < 2.5) { d.rest = true; } else { d.v.y *= -0.35; d.v.x *= 0.6; d.v.z *= 0.6; d.w.multiplyScalar(0.5); }
      }
      this.q.setFromEuler(d.r); this.m.compose(d.p, this.q, d.s); this.mesh.setMatrixAt(i, this.m);
    }
    this.mesh.instanceMatrix.needsUpdate = true;
  }
}

/** Expanding rings (shockwave on land, ripples on water). */
export class Rings {
  group = new THREE.Group(); private items: { m: THREE.Mesh; t: number; max: number; r: number; on: boolean }[] = []; private cur = 0;
  constructor(n: number) {
    const g = new THREE.RingGeometry(0.93, 1, 64); g.rotateX(-Math.PI / 2);
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
      m.visible = false; this.group.add(m); this.items.push({ m, t: 0, max: 1, r: 1, on: false });
    }
  }
  add(x: number, y: number, z: number, radius: number, life: number, color: THREE.ColorRepresentation) {
    const it = this.items[this.cur]!; this.cur = (this.cur + 1) % this.items.length;
    it.m.position.set(x, y + 0.15, z); (it.m.material as THREE.MeshBasicMaterial).color.set(color); it.t = 0; it.max = life; it.r = radius; it.on = true; it.m.visible = true;
  }
  update(dt: number) {
    for (const it of this.items) {
      if (!it.on) continue; it.t += dt; const k = it.t / it.max;
      if (k >= 1) { it.on = false; it.m.visible = false; continue; }
      const s = Math.max(0.01, it.r * (1 - (1 - k) ** 2.2)); it.m.scale.set(s, 1, s);
      (it.m.material as THREE.MeshBasicMaterial).opacity = 0.16 * (1 - k) ** 1.6;
    }
  }
}

/** Scorch marks left by shells. */
export class Decals {
  group = new THREE.Group(); private cur = 0; private items: THREE.Mesh[] = [];
  constructor(n: number, private groundY: (x: number, z: number) => number) {
    const tex = canvasTex(64, (g, s) => { const r = g.createRadialGradient(s / 2, s / 2, 2, s / 2, s / 2, s / 2); r.addColorStop(0, "rgba(10,8,6,.85)"); r.addColorStop(0.6, "rgba(20,15,10,.5)"); r.addColorStop(1, "rgba(20,15,10,0)"); g.fillStyle = r; g.fillRect(0, 0, s, s); });
    const geo = new THREE.PlaneGeometry(1, 1); geo.rotateX(-Math.PI / 2);
    for (let i = 0; i < n; i++) {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
      m.visible = false; m.renderOrder = 2; this.group.add(m); this.items.push(m);
    }
  }
  add(x: number, z: number, size: number) {
    const gy = this.groundY(x, z); if (gy < 0) return;
    const m = this.items[this.cur]!; this.cur = (this.cur + 1) % this.items.length;
    m.position.set(x, gy + 0.05, z); m.scale.set(size, 1, size); m.rotation.y = rnd(0, 6); m.visible = true;
  }
}
