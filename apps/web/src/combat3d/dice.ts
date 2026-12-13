// Procedural 3D ten-sided dice, parented to the camera so they sit in the corners of the screen.
import * as THREE from "three";
import { clamp, lerp } from "./gfx";

function d10Geometry() {
  const a = 0.1056, c = 1.0; // planar kites: apex height ~ 9.47 * ring height
  const U: THREE.Vector3[] = [], L: THREE.Vector3[] = [];
  for (let k = 0; k < 5; k++) {
    U.push(new THREE.Vector3(Math.cos((k * 2 * Math.PI) / 5), Math.sin((k * 2 * Math.PI) / 5), a));
    L.push(new THREE.Vector3(Math.cos(((k + 0.5) * 2 * Math.PI) / 5), Math.sin(((k + 0.5) * 2 * Math.PI) / 5), -a));
  }
  const top = new THREE.Vector3(0, 0, c), bot = new THREE.Vector3(0, 0, -c);
  const faces: THREE.Vector3[][] = [];
  for (let k = 0; k < 5; k++) { faces.push([top, U[k]!, L[k]!, U[(k + 1) % 5]!]); }
  for (let k = 0; k < 5; k++) { faces.push([bot, L[(k + 4) % 5]!, U[k]!, L[k]!].reverse()); }
  // fix winding so normals face outward
  const verts: number[] = []; const normals: number[] = []; const info: { n: THREE.Vector3; c: THREE.Vector3; up: THREE.Vector3 }[] = [];
  for (const f of faces) {
    const cen = f.reduce((s, v) => s.add(v), new THREE.Vector3()).multiplyScalar(0.25);
    let n = new THREE.Vector3().subVectors(f[1]!, f[0]!).cross(new THREE.Vector3().subVectors(f[2]!, f[0]!)).normalize();
    let fv = f; if (n.dot(cen) < 0) { fv = [...f].reverse(); n = n.negate(); }
    for (const t of [[0, 1, 2], [0, 2, 3]]) for (const i of t) { verts.push(fv[i]!.x, fv[i]!.y, fv[i]!.z); normals.push(n.x, n.y, n.z); }
    info.push({ n, c: cen, up: new THREE.Vector3().subVectors(fv[0]!, cen).normalize() });
  }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(verts, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(normals, 3));
  return { g, info };
}

const digitTex = new Map<string, THREE.CanvasTexture>();
function digit(txt: string, color = "#fff", font = "bold 80px Georgia, serif") {
  const k = txt + color + font; let t = digitTex.get(k);
  if (!t) {
    const c = document.createElement("canvas"); c.width = c.height = 128; const g = c.getContext("2d")!;
    g.font = font; g.textAlign = "center"; g.textBaseline = "middle"; g.fillStyle = color; g.shadowColor = "rgba(0,0,0,.6)"; g.shadowBlur = 6; g.fillText(txt, 64, 70);
    t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; digitTex.set(k, t);
  }
  return t;
}

class Die {
  group = new THREE.Group(); body: THREE.Mesh; label: THREE.Sprite; glow: THREE.Sprite;
  t = 99; dur = 0.9; delay = 0; slot = new THREE.Vector3(); from = new THREE.Vector3(); finalQ = new THREE.Quaternion(); spinAxis = new THREE.Vector3(); spinRate = 0; show = false; hit = false;
  constructor(geo: THREE.BufferGeometry, private info: ReturnType<typeof d10Geometry>["info"], glowTex: THREE.Texture) {
    const m = new THREE.MeshStandardMaterial({ color: 0x888888, roughness: 0.35, metalness: 0.15, emissive: 0x000000, flatShading: true });
    this.body = new THREE.Mesh(geo, m); this.group.add(this.body);
    this.info.forEach((f, i) => {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.62), new THREE.MeshBasicMaterial({ map: digit(String(i + 1)), transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3 }));
      p.position.copy(f.c).addScaledVector(f.n, 0.012);
      const zAxis = f.n.clone(); const yAxis = f.up.clone().sub(zAxis.clone().multiplyScalar(f.up.dot(zAxis))).normalize(); const xAxis = new THREE.Vector3().crossVectors(yAxis, zAxis);
      p.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis)); this.body.add(p);
    });
    this.glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: glowTex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0 })); this.glow.scale.setScalar(3.2); this.group.add(this.glow);
    this.label = new THREE.Sprite(new THREE.SpriteMaterial({ transparent: true, depthWrite: false, opacity: 0 })); this.label.scale.set(1.2, 1.2, 1); this.label.position.set(0, -1.15, 0); this.group.add(this.label);
    this.group.visible = false;
  }
  start(side: "atk" | "def", roll: number, need: number, hit: boolean, slot: THREE.Vector3, delay: number, accent: number) {
    this.hit = hit; this.slot.copy(slot); this.from.set(slot.x + (side === "atk" ? -0.5 : 0.5), slot.y + 2.2, slot.z + 0.5); this.t = 0; this.delay = delay; this.dur = 0.85; this.show = true; this.group.visible = false;
    const mat = this.body.material as THREE.MeshStandardMaterial; mat.color.set(hit ? 0x1c9a57 : 0x7d2a2e); mat.emissive.set(hit ? 0x0b3a20 : 0x000000);
    (this.glow.material as THREE.SpriteMaterial).color.set(hit ? 0x52ff9a : 0xff5a4a);
    const fq = new THREE.Quaternion().setFromUnitVectors(this.info[clamp(roll, 1, 10) - 1]!.n, new THREE.Vector3(0, 0, 1));
    const spin = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), (Math.random() - 0.5) * 1.2); this.finalQ.copy(spin.multiply(fq));
    this.spinAxis.set(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).normalize(); this.spinRate = 14 + Math.random() * 8;
    const ls = this.label.material as THREE.SpriteMaterial; ls.map = digit(`≤${need}`, hit ? "#9dffc4" : "#ffb3a8", "bold 64px system-ui, sans-serif"); ls.needsUpdate = true; ls.opacity = 0;
    void accent;
  }
  update(dt: number) {
    if (!this.show) return;
    this.t += dt; const k = this.t - this.delay; if (k < 0) return; this.group.visible = true;
    const u = clamp(k / this.dur, 0, 1), e = 1 - (1 - u) ** 3;
    const bounce = u < 1 ? Math.abs(Math.cos(u * 7)) * (1 - u) ** 1.5 * 0.9 : 0;
    this.group.position.lerpVectors(this.from, this.slot, e); this.group.position.y += bounce;
    const spin = new THREE.Quaternion().setFromAxisAngle(this.spinAxis, this.spinRate * k * (1 - u));
    this.body.quaternion.copy(spin.multiply(new THREE.Quaternion().identity())).slerp(this.finalQ, clamp(u * u * 1.4, 0, 1));
    if (u >= 1) this.body.quaternion.copy(this.finalQ);
    const settled = clamp((k - this.dur) / 0.25, 0, 1);
    (this.label.material as THREE.SpriteMaterial).opacity = settled * 0.95;
    (this.glow.material as THREE.SpriteMaterial).opacity = settled > 0 ? (this.hit ? 0.75 : 0.28) * (1 - Math.max(0, (k - this.dur - 0.25) / 1.4) * 0.5) * settled : 0;
    this.group.scale.setScalar(lerp(0.6, 1, Math.min(1, k / 0.15)));
    // old dice fade quietly
    if (k > 9) { this.group.visible = false; this.show = false; }
  }
}

export class DiceHud {
  group = new THREE.Group(); private dice: Die[][] = [[], []]; private cursor = [0, 0]; private geo: THREE.BufferGeometry; private glowTexture: THREE.Texture; aspect = 1.6; fov = 45; private z = -9; private cols = 4;
  constructor(camera: THREE.PerspectiveCamera, glow: THREE.Texture, private perSide = 8) {
    const { g, info } = d10Geometry(); this.geo = g; this.glowTexture = glow;
    for (let s = 0; s < 2; s++) for (let i = 0; i < perSide; i++) { const d = new Die(g, info, glow); this.dice[s]!.push(d); this.group.add(d.group); }
    const key = new THREE.PointLight(0xffffff, 40, 40); key.position.set(0, 3, 3); this.group.add(key);
    this.group.add(new THREE.AmbientLight(0xffffff, 1.2));
    camera.add(this.group); void this.glowTexture;
  }
  setView(aspect: number, fov: number) { this.aspect = aspect; this.fov = fov; }
  roll(side: "atk" | "def", value: number, need: number, hit: boolean, delay: number) {
    const si = side === "atk" ? 0 : 1; const i = this.cursor[si]!; this.cursor[si] = (i + 1) % this.perSide;
    const halfH = Math.abs(this.z) * Math.tan((this.fov * Math.PI) / 360), halfW = halfH * this.aspect;
    const col = i % this.cols, row = Math.floor(i / this.cols); const sx = side === "atk" ? -1 : 1;
    const cell = Math.min(halfW * 0.5, halfH * 0.9) / this.cols * 1.0; const size = cell * 0.3;
    const x = sx * (halfW - cell * 0.75 - col * cell), y = -halfH * 0.78 + row * cell * 1.25;
    const d = this.dice[si]![i]!; d.group.scale.setScalar(1);
    d.start(side, value, need, hit, new THREE.Vector3(x, y, this.z), delay, 0);
    d.group.userData.size = size;
  }
  clear() { for (const s of this.dice) for (const d of s) { d.show = false; d.group.visible = false; } }
  update(dt: number) {
    for (const s of this.dice) for (const d of s) { d.update(dt); if (d.show && d.group.visible) d.group.scale.multiplyScalar(d.group.userData.size ?? 1); }
  }
  dispose() { this.geo.dispose(); this.group.removeFromParent(); }
}
