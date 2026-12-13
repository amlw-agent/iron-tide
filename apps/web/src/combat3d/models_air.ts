import * as THREE from "three";
import { Parts, V3, decal, decalFor, decalMat, extrude, glass, lathe, paintMat, solid, type Model } from "./mb";
import type { Ctx } from "./models_land";

/** Wing planform (top view, x forward/z span) extruded to an airfoil-ish thickness. */
function wingGeo(rootChord: number, tipChord: number, span: number, sweep: number, thick: number) {
  const s = new THREE.Shape(); s.moveTo(rootChord / 2, 0); s.lineTo(rootChord / 2 - sweep - (rootChord - tipChord) * 0.25 + 0.0, span); s.lineTo(rootChord / 2 - sweep - tipChord * 0.9, span); s.lineTo(-rootChord / 2, 0); s.closePath();
  const g = new THREE.ExtrudeGeometry(s, { depth: thick, bevelEnabled: true, bevelSize: thick * 0.4, bevelThickness: thick * 0.45, bevelSegments: 2, curveSegments: 4 });
  g.rotateX(Math.PI / 2); g.translate(0, thick / 2, 0); return g; // lies in XZ with span along +z
}

/** Tapered airfoil wing (x forward, span along +z, root at z=0): rounded leading edge, thick root fading to a thin tip, slight dihedral. */
function airfoilWing(rootChord: number, tipChord: number, span: number, sweep: number, tRoot: number, tTip: number, dihedral = 0.06) {
  const S = 6, M = 10; const pos: number[] = []; const idx: number[] = []; const N = 2 * M;
  for (let i = 0; i <= S; i++) {
    const t = i / S; const chord = rootChord + (tipChord - rootChord) * (t < 0.7 ? t / 0.7 * 0.8 : 0.8 + (t - 0.7) / 0.3 * 0.2); const le = rootChord / 2 - sweep * Math.pow(t, 1.15); const th = tRoot + (tTip - tRoot) * t; const z = span * t, y0 = span * t * dihedral;
    const ring: [number, number][] = [];
    for (let k = 0; k <= M; k++) { const x = (1 - Math.cos((k / M) * Math.PI)) / 2; const yt = 5 * th * (0.2969 * Math.sqrt(x) - 0.126 * x - 0.3516 * x * x + 0.2843 * x ** 3 - 0.1015 * x ** 4); ring.push([x, yt + 0.02 * Math.sin(x * Math.PI)]); }
    for (let k = M - 1; k >= 1; k--) { const [x, yt] = ring[k]!; ring.push([x, -yt * 0.8 + 0.02 * Math.sin(x * Math.PI)]); }
    for (const [x, y] of ring) pos.push(le - x * chord, y0 + y * chord, z);
  }
  const per = 2 * M; for (let i = 0; i < S; i++) for (let k = 0; k < per; k++) { const a = i * per + k, b = i * per + ((k + 1) % per), c = a + per, d = b + per; idx.push(a, c, b, b, c, d); }
  const tip = S * per; for (let k = 1; k < per - 1; k++) idx.push(tip, tip + k + 1, tip + k); for (let k = 1; k < per - 1; k++) idx.push(0, k, k + 1);
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
  const uv: number[] = []; for (let i = 0; i <= S; i++) for (let k = 0; k < per; k++) uv.push(k / per, i / S); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals(); return g;
}

export function plane(ctx: Ctx, kind: "fighter" | "bomber"): Model {
  const { q, accent, allies, owner } = ctx; const big = kind === "bomber"; const group = new THREE.Group();
  const upper = paintMat(allies ? 0x5a6444 : 0x58626a, q, { camo: allies ? [0x56603b, 0x6d6a3e, 0x424b32] : [0x58626a, 0x6b7a84, 0x3d474e], panels: 7, wear: 0.55, dirt: 0.45, gloss: true, streaks: 0.9 });
  const lower = paintMat(allies ? 0xa9b0a4 : 0x9db0bc, q, { panels: 7, wear: 0.4, dirt: 0.6 }), dark = solid(0x1d1f22, 0.5, 0.6), steel = solid(0x6a6e72, 0.35, 0.9), tyre = solid(0x161616, 0.9, 0), band = solid(accent, 0.5, 0.1);
  const L = big ? 16 : 10.5, W = big ? 24 : 11.5, R = big ? 1.4 : 0.95; const P = new Parts(2.0);
  // fuselage: lathe profile along its length (axis x)
  const prof: [number, number][] = big
    ? [[0, -L / 2], [0.5, -L / 2 + 0.2], [0.9, -L / 2 + 0.9], [1.25, -L / 2 + 2.2], [R, -L / 2 + 4], [R * 1.05, 0], [R, L / 2 - 3.5], [0.7, L / 2 - 1.4], [0.35, L / 2 - 0.3], [0.2, L / 2]]
    : [[0, -L / 2], [0.12, -L / 2 + 0.15], [0.3, -L / 2 + 1.4], [0.58, -L / 2 + 3], [R * 0.95, -L / 2 + 4.8], [R, -0.5], [R * 0.92, L / 2 - 3.2], [R * 0.95, L / 2 - 1.6], [R, L / 2 - 0.6], [0.2, L / 2 - 0.05]];
  P.add(lathe(prof.map(([r, x]) => [r, x] as [number, number]), 22).rotateZ(-Math.PI / 2), upper, 0, 0, 0);
  P.add(new THREE.SphereGeometry(R * 0.96, 18, 8, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2 * 0.95), lower, 0, 0, 0, 0, 0, 0, L * 0.45 / R * 0.6 * 0.5, 0.78, 0.97); // pale belly
  // wings, ailerons, flaps
  const wing = big ? airfoilWing(5.4, 2.4, W / 2, 0.9, 0.16, 0.08, 0.04) : airfoilWing(4.4, 1.7, W / 2, 0.3, 0.15, 0.085, 0.07);
  for (const s of [-1, 1]) { P.add(wing, upper, 0.4, big ? 0.6 : -0.35, 0, 0, s < 0 ? Math.PI : 0, s * 0.05); }
  for (const s of [-1, 1]) {
    P.box(big ? 1.1 : 0.9, 0.08, W * 0.18, dark, -0.9, 0.0 + (big ? 0.6 : -0.35), s * W * 0.34, 0.02); // aileron seams
    const rx = decalMat(accent, decalFor(owner)); void rx;
  }
  // tailplane and fin
  P.add(airfoilWing(2.6, 1.1, big ? 4.2 : 3.4, 0.5, 0.09, 0.06, 0.0), upper, -L / 2 + 0.9, big ? 0.35 : 0.2, 0, 0, 0, 0); P.add(airfoilWing(2.6, 1.1, big ? 4.2 : 3.4, 0.5, 0.09, 0.06, 0.0), upper, -L / 2 + 0.9, big ? 0.35 : 0.2, 0, 0, Math.PI, 0);
  const fin = extrude([[0, 0], [2.3, 0], [1.6, big ? 3.0 : 2.5], [0.2, big ? 3.0 : 2.5]], 0.16, 0.04); P.add(fin, upper, -L / 2 + 0.8, 0.4, 0, 0, 0, 0); P.box(0.5, big ? 1.6 : 1.3, 0.18, band, -L / 2 + 0.7, big ? 2.6 : 2.1, 0, 0.03); // faction-coloured rudder tip
  if (big) { for (const z of [-5.2, 5.2]) { P.add(wingGeo(2.4, 1.2, 0.01, 0.2, 0.1), upper, 0, 0, 0); P.add(extrude([[0, 0], [2.0, 0], [1.4, 2.4], [0.2, 2.4]], 0.14, 0.04), upper, -L / 2 + 0.8, 0.4, z * 0.7); } }
  // canopy and cockpit frame
  const cx = big ? 5.2 : 0.8; if (big) P.add(new THREE.SphereGeometry(1, 16, 10, 0, Math.PI * 2, 0, Math.PI / 2), glass(), cx, R * 0.75, 0, 0, 0, 0, 1.6, 0.9, 1.0);
  else { // teardrop bubble canopy with a faired spine running back to the fin
    const prof: [number, number][] = [[0, -1], [0.38, -0.78], [0.62, -0.4], [0.7, 0.05], [0.55, 0.55], [0.28, 0.9], [0, 1.1]];
    P.add(lathe(prof, 18).rotateZ(-Math.PI / 2), glass(), cx + 0.1, R * 0.82, 0, 0, 0, 0, 1.55, 0.5, 0.52);
    P.add(extrude([[0, 0], [3.4, 0], [3.0, 0.38], [0.6, 0.26]], 0.5, 0.08).rotateX(0), upper, cx - 3.6, R * 0.78, -0.25, 0, 0, 0);
  }
  for (const x of [-0.6, 0, 0.7]) P.box(0.06, big ? 0.9 : 0.62, big ? 1.9 : 1.2, dark, cx + x * (big ? 1.2 : 1.1), R * 0.75 + 0.05, 0, 0.01); P.box(1.8, 0.05, 0.05, dark, cx, R * 0.75 + (big ? 0.9 : 0.62) * 0.95, 0, 0.01);
  // nose / engines, cowlings, exhausts, undercarriage
  const eng = (x: number, z: number, r: number) => { P.add(lathe([[r * 0.8, -0.9], [r * 0.9, -0.5], [r * 0.92, 0.5], [r * 0.7, 0.95], [0.25, 1.05]], 18).rotateZ(-Math.PI / 2), steel, x, 0, z); P.cyl(r * 0.55, r * 0.7, 0.9, dark, x + 1.0, 0, z, 0, 0, -Math.PI / 2, 12); for (let i = 0; i < 6; i++) P.cyl(0.07, 0.07, 0.5, dark, x - 0.1, r * Math.sin(i * 1.0 + 0.5) * 0.95, z + r * Math.cos(i * 1.0 + 0.5) * 0.95, 0, 0, Math.PI / 2, 5); };
  const props: THREE.Object3D[] = [];
  const mkProp = (x: number, y: number, z: number, r: number) => { const g = new THREE.Group(); g.position.set(x, y, z); const B = new Parts(0.5); for (let i = 0; i < 3; i++) { const a = (i / 3) * Math.PI * 2; B.add(new THREE.BoxGeometry(0.06, r, 0.34), dark, 0, Math.cos(a) * r * 0.5, Math.sin(a) * r * 0.5, a, 0, 0); } B.add(new THREE.ConeGeometry(0.3, 0.8, 14).rotateZ(-Math.PI / 2), steel, 0.35, 0, 0); g.add(B.build()); const disc = new THREE.Mesh(new THREE.CircleGeometry(r, 24), new THREE.MeshBasicMaterial({ color: 0xcfd2d4, transparent: true, opacity: 0.1, side: THREE.DoubleSide, depthWrite: false })); disc.rotation.y = Math.PI / 2; g.add(disc); props.push(g); return g; };
  const propsG: THREE.Object3D[] = [];
  if (big) { for (const z of [-3.0, 3.0, -7.4, 7.4]) { eng(2.0, z, 0.8); propsG.push(mkProp(3.1, 0, z, 2.0)); } P.sph(1, glass(), L / 2 - 0.9, 0.1, 0, 1.2, 0.9, 0.95); } else { eng(L / 2 - 1.6, 0, R * 0.98); propsG.push(mkProp(L / 2 + 0.1, 0, 0, 1.75)); for (const z of [-1, 1]) P.cyl(0.05, 0.05, 1.8, dark, 0.2, -0.2 + 0.0, z * 3.0 - 0.0, 0, 0, 0, 5); }
  for (const z of [-1, 1]) { const gz = z * (big ? 3.0 : 2.4); P.cyl(0.07, 0.07, 1.2, steel, 0.6, -1.0, gz, 0, 0, z * 0.1, 6); P.cyl(0.42, 0.42, 0.28, tyre, 0.6, -1.7, gz, Math.PI / 2, 0, 0, 14); P.cyl(0.2, 0.2, 0.3, steel, 0.6, -1.7, gz, Math.PI / 2, 0, 0, 10); }
  P.cyl(0.05, 0.05, 0.8, steel, -L / 2 + 0.7, -0.5, 0, 0, 0, 0, 6); P.cyl(0.17, 0.17, 0.12, tyre, -L / 2 + 0.7, -0.9, 0, Math.PI / 2, 0, 0, 10);
  const body = P.build(); group.add(body); for (const p of propsG) group.add(p);
  const emb = decalMat(accent, decalFor(owner)); const sz = big ? 2.4 : 1.7;
  for (const s of [-1, 1]) { const d = decal(sz, emb, -0.3, (big ? 0.95 : -0.04), s * (W * 0.3)); d.rotation.set(-Math.PI / 2, 0, 0); d.position.y = (big ? 0.6 : -0.35) + 0.4; group.add(d); const d2 = decal(sz, emb, -0.3, (big ? 0.95 : -0.04), s * (W * 0.3)); d2.rotation.set(Math.PI / 2, 0, 0); d2.position.y = (big ? 0.6 : -0.35) - 0.2; group.add(d2); }
  for (const s of [-1, 1]) { const d = decal(big ? 1.5 : 1.1, emb, -L / 2 + 2.6, 0.2, s * (R + 0.02), s > 0 ? 0 : Math.PI); group.add(d); }
  const muzzle = new THREE.Object3D(); muzzle.position.set(L / 2, -0.2, 0); group.add(muzzle);
  group.scale.setScalar(big ? 1.5 : 1.45);
  return { group, recoil: [], muzzle, prop: propsG[0], props: propsG, height: 1.6, radius: big ? 12 : 7 };
}
void V3;
