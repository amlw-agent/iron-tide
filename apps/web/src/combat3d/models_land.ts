import * as THREE from "three";
import { Parts, V3, clothMat, decal, decalFor, decalMat, extrude, lathe, paintMat, solid, trackMat, woodMat, type Model } from "./mb";
import type { Quality } from "./gfx";
import { realTank } from "./tankModels";
import { realSoldier } from "./soldierModel";

export interface Ctx { q: Quality; accent: number; allies: boolean; owner: string; single?: boolean }
const barrelGeo = (len: number, r0: number, r1: number) => { const g = new THREE.CylinderGeometry(r1, r0, len, 14); g.rotateZ(-Math.PI / 2); g.translate(len / 2, 0, 0); return g; };

function limb(P: Parts, mat: THREE.Material, a: [number, number, number], b: [number, number, number], r0: number, r1 = r0) {
  r0 *= 1.05; r1 *= 1.05; const A = V3(...a), B = V3(...b); const len = A.distanceTo(B); const mid = A.clone().add(B).multiplyScalar(0.5);
  const q = new THREE.Quaternion().setFromUnitVectors(V3(0, 1, 0), B.clone().sub(A).normalize()); const e = new THREE.Euler().setFromQuaternion(q);
  P.add(new THREE.CylinderGeometry(r1, r0, len, 8), mat, mid.x, mid.y, mid.z, e.x, e.y, e.z); P.sph(r0, mat, A.x, A.y, A.z, 1, 1, 1, 8, 6); P.sph(r1, mat, B.x, B.y, B.z, 1, 1, 1, 8, 6);
}
/** Per-nation kit: uniform cloth, trousers, helmet shape and colour. Silhouettes differ so powers read apart at a glance. */
const KIT: Record<string, { uni: number; trou: number; helm: number; shape: "m1" | "brodie" | "stahl" | "ssh" | "cap" }> = {
  A: { uni: 0x6b6e46, trou: 0x6b6e46, helm: 0x4f5a3a, shape: "m1" },
  B: { uni: 0x6e6a4a, trou: 0x625e42, helm: 0x58583a, shape: "brodie" },
  G: { uni: 0x59604f, trou: 0x4a4f48, helm: 0x4a524d, shape: "stahl" },
  R: { uni: 0x6d6b4a, trou: 0x5e5c40, helm: 0x56583e, shape: "ssh" },
  J: { uni: 0x7a6e42, trou: 0x70653c, helm: 0x6d6440, shape: "cap" },
};
function soldierParts(ctx: Ctx, variant: number) {
  const { q, accent } = ctx; const kit = KIT[ctx.owner] ?? KIT.A!; const P = new Parts(0.6); const tone = variant % 2 ? 0.94 : 1.04; const sh = (c: number) => { const k = new THREE.Color(c).multiplyScalar(tone); return k.getHex(); };
  const uni = clothMat(sh(kit.uni), q), skin = solid(0xc59a78, 0.7, 0), leather = solid(0x3a2d22, 0.7, 0.05), steel = solid(0x2a2d30, 0.4, 0.7), helm = paintMat(sh(kit.helm), q, { panels: 1, wear: 0.5 }), band = solid(accent, 0.6, 0), webbing = clothMat(0x6b5f44, q), trou = clothMat(sh(kit.trou), q), canvas = clothMat(0x7a7455, q), wood = solid(0x5a4126, 0.65, 0.05);
  // legs: front leg bent, rear leg back (firing stance), puttee wraps and boots
  limb(P, trou, [-0.12, 0.98, 0.0], [-0.2, 0.52, 0.22], 0.1, 0.075); limb(P, trou, [-0.2, 0.52, 0.22], [-0.2, 0.12, 0.3], 0.075, 0.062);
  limb(P, trou, [0.12, 0.98, 0.0], [0.17, 0.5, -0.14], 0.1, 0.075); limb(P, trou, [0.17, 0.5, -0.14], [0.2, 0.12, -0.26], 0.075, 0.062);
  P.box(0.14, 0.12, 0.34, leather, -0.2, 0.06, 0.38, 0.04); P.box(0.14, 0.12, 0.34, leather, 0.2, 0.06, -0.2, 0.04); P.box(0.15, 0.03, 0.36, steel, -0.2, 0.015, 0.38, 0.01); P.box(0.15, 0.03, 0.36, steel, 0.2, 0.015, -0.2, 0.01);
  // torso leaning into the weapon: tunic, belt, Y-straps, pouches, entrenching tool, canteen, bedroll pack
  P.box(0.5, 0.62, 0.32, uni, 0.0, 1.28, 0.04, 0.1, 0.18, 0, 0); P.box(0.4, 0.08, 0.3, leather, 0, 0.99, 0.0, 0.03, 0.1, 0, 0);
  P.box(0.07, 0.5, 0.34, webbing, -0.12, 1.3, 0.04, 0.02); P.box(0.07, 0.5, 0.34, webbing, 0.14, 1.3, 0.04, 0.02);
  P.box(0.11, 0.14, 0.07, leather, -0.1, 1.04, 0.22, 0.02); P.box(0.11, 0.14, 0.07, leather, 0.08, 1.04, 0.22, 0.02); P.cyl(0.055, 0.055, 0.12, canvas, 0.27, 1.02, -0.06, 0, 0, 0, 8);
  P.box(0.34, 0.44, 0.2, canvas, 0, 1.3, -0.2, 0.06, 0.18, 0, 0); P.cyl(0.075, 0.075, 0.46, uni, 0, 1.56, -0.25, 0, 0, Math.PI / 2, 10); P.box(0.05, 0.3, 0.04, wood, -0.12, 1.1, -0.34, 0.01);
  // arms: right to trigger, left to fore-grip
  limb(P, uni, [0.21, 1.5, 0.06], [0.3, 1.3, 0.3], 0.062, 0.052); limb(P, uni, [0.3, 1.3, 0.3], [0.13, 1.42, 0.58], 0.052, 0.042); P.sph(0.05, skin, 0.13, 1.42, 0.6);
  limb(P, uni, [-0.19, 1.5, 0.06], [-0.26, 1.28, 0.36], 0.062, 0.052); limb(P, uni, [-0.26, 1.28, 0.36], [0.06, 1.44, 0.85], 0.052, 0.042); P.sph(0.05, skin, 0.07, 1.45, 0.86);
  // rifle: walnut stock, receiver, barrel, sling
  P.box(0.065, 0.1, 0.5, wood, 0.1, 1.44, 0.38, 0.02, 0.05, 0, 0); P.box(0.04, 0.045, 0.6, wood, 0.1, 1.5, 0.74, 0.01); P.cyl(0.014, 0.014, 0.8, steel, 0.1, 1.51, 1.0, Math.PI / 2, 0, 0, 6); P.box(0.05, 0.06, 0.12, steel, 0.1, 1.54, 0.52, 0.01);
  // neck, head (nose and brow so the face reads), helmet
  P.cyl(0.055, 0.065, 0.1, skin, 0.03, 1.62, 0.08, 0.2, 0, 0, 8); P.sph(0.115, skin, 0.05, 1.73, 0.13, 1, 1.1, 1.02); P.box(0.03, 0.04, 0.05, skin, 0.05, 1.72, 0.25, 0.005);
  const hc = 0.05, hy = 1.78, hz = 0.11;
  if (kit.shape === "cap") {
    P.add(new THREE.SphereGeometry(0.15, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5), helm, hc, hy, hz, 0.1, 0, 0); P.box(0.17, 0.02, 0.12, leather, hc, hy - 0.02, hz + 0.17, 0.01); P.box(0.34, 0.12, 0.012, uni, hc, hy - 0.05, hz - 0.16, 0.01); // field cap with neck flap
  } else {
    const dome = kit.shape === "stahl" ? 0.5 : kit.shape === "brodie" ? 0.42 : 0.56; const r = kit.shape === "brodie" ? 0.2 : 0.175;
    P.add(new THREE.SphereGeometry(r, 14, 8, 0, Math.PI * 2, 0, Math.PI * dome), helm, hc, hy, hz, 0.18, 0, 0);
    P.add(new THREE.TorusGeometry(r + 0.005, 0.02, 6, 18), helm, hc, hy - (kit.shape === "brodie" ? 0.01 : 0.0), hz + 0.01, Math.PI / 2 + 0.18, 0, 0);
    if (kit.shape === "stahl") P.box(0.3, 0.07, 0.05, helm, hc, hy - 0.13, hz - 0.17, 0.02); // flared neck guard
    P.cyl(r + 0.003, r + 0.003, 0.025, band, hc, hy + 0.02, hz, 0.18, 0, 0, 14);
  }
  return P;
}
export function infantry(ctx: Ctx): Model {
  const group = new THREE.Group(); const soldiers: THREE.Object3D[] = [];
  (ctx.single ? [[0, 0]] : [[0, -0.5], [-1.9, 1.5], [1.9, 1.7]]).forEach(([x, z], i) => {
    // the licensed model faces +X like every other unit; the procedural soldier is built facing +Z, so it is turned to match
    const real = realSoldier(2.6, ctx.owner); const s = real ?? soldierParts(ctx, i).build();
    s.position.set(z!, 0, -x!); s.rotation.y = (real ? 0 : Math.PI / 2) + (Math.random() - 0.5) * 0.3; if (!real) s.scale.setScalar(1.45); group.add(s); soldiers.push(s);
  });
  // the lead soldier's rifle (forward along +X)
  const muzzle = new THREE.Object3D(); muzzle.position.set(2.9, 2.1, -0.5); group.add(muzzle);
  return { group, recoil: [], muzzle, soldiers, height: 2.7, radius: 3 };
}

export function tank(ctx: Ctx): Model {
  const real = realTank(ctx.owner); if (real) return real;
  const { q, accent } = ctx; const group = new THREE.Group(); const camoSet: [number, number, number] = [0x4e5a35, 0x6d6a3e, 0x2f3a28];
  const paint = paintMat(0x56603b, q, { camo: camoSet, panels: 5, wear: 0.7, dirt: 0.7 }), dark = solid(0x202327, 0.5, 0.6), tracks = trackMat(q), rubber = solid(0x1b1c1d, 0.8, 0.1), brass = solid(0x8a6a2a, 0.5, 0.7), tan = solid(0x5a4a34, 0.8, 0.05);
  const P = new Parts(1.6);
  // hull: side profile extruded across the width
  const hull = extrude([[-3.0, 0.8], [2.7, 0.8], [3.35, 1.45], [2.2, 2.2], [-2.4, 2.2], [-3.05, 1.7]], 2.6, 0.1); P.add(hull, paint);
  P.box(1.7, 0.12, 2.5, paint, 2.4, 2.22, 0, 0.04); P.box(2.8, 0.1, 2.2, dark, -1.4, 2.26, 0, 0.03); // engine deck grille
  for (const z of [-1.0, 1.0]) { P.box(0.5, 0.16, 0.5, dark, 2.3, 2.3, z * 0.6, 0.04); P.cyl(0.14, 0.14, 0.18, dark, 2.9, 1.65, z * 0.7, 0, 0, Math.PI / 2 + 0.4, 10); } // driver hatch, headlights
  P.box(0.5, 0.35, 0.18, paint, 1.5, 2.45, 0, 0.03); P.cyl(0.04, 0.04, 0.6, dark, 1.2, 2.5, 0.62, 0, 0, Math.PI / 2, 6); // bow MG
  // fenders and stowage
  for (const s of [-1, 1]) {
    P.box(5.8, 0.1, 0.85, paint, -0.1, 1.72, s * 1.65, 0.03); P.box(1.0, 0.1, 0.8, paint, 3.1, 1.5, s * 1.65, 0.03, 0, 0, -0.5);
    P.box(1.2, 0.5, 0.45, tan, -1.7, 2.05, s * 1.62, 0.05); P.cyl(0.2, 0.2, 0.55, paint, -0.3, 2.0, s * 1.65, Math.PI / 2, 0, 0, 10); P.cyl(0.04, 0.04, 4.6, dark, 0.2, 1.95, s * 1.38, 0, 0, Math.PI / 2, 6);
    // track run: roller-wheel stack inside a link band
    const run = extrude([[-3.0, 0.15], [2.4, 0.15], [3.1, 0.9], [3.05, 1.45], [2.1, 1.75], [-2.4, 1.75], [-3.15, 1.0]], 0.5, 0.1); P.add(run, tracks, 0, 0, s * 1.6);
    for (let i = 0; i < 6; i++) { const x = -2.3 + i * 0.95; P.cyl(0.62, 0.62, 0.16, dark, x, 0.72, s * 2.05, Math.PI / 2, 0, 0, 16); P.cyl(0.5, 0.5, 0.12, rubber, x, 0.72, s * 2.1, Math.PI / 2, 0, 0, 16); P.cyl(0.18, 0.18, 0.2, brass, x, 0.72, s * 2.15, Math.PI / 2, 0, 0, 10); }
    P.cyl(0.55, 0.55, 0.2, dark, 3.0, 1.0, s * 2.05, Math.PI / 2, 0, 0, 14); P.cyl(0.5, 0.5, 0.2, dark, -3.0, 1.0, s * 2.05, Math.PI / 2, 0, 0, 14);
    for (let i = 0; i < 3; i++) P.cyl(0.2, 0.2, 0.14, dark, -1.4 + i * 1.4, 1.6, s * 2.0, Math.PI / 2, 0, 0, 10);
  }
  P.box(0.5, 0.5, 2.5, paint, -3.2, 1.5, 0, 0.05); P.cyl(0.18, 0.18, 0.5, dark, -3.45, 1.1, 0.6, 0, 0, Math.PI / 2, 10); P.cyl(0.18, 0.18, 0.5, dark, -3.45, 1.1, -0.6, 0, 0, Math.PI / 2, 10); // rear plate, exhausts
  const body = P.build(); group.add(body);
  // turret (separate so it can aim and pop off)
  const turret = new THREE.Group(); turret.position.set(-0.1, 2.25, 0); const T = new Parts(1.4);
  T.add(extrude([[-1.6, -0.6], [-1.7, 0], [-1.6, 0.6], [-0.6, 1.2], [0.7, 1.25], [1.5, 0.8], [1.75, 0.35], [1.75, -0.35], [1.5, -0.8], [0.7, -1.25], [-0.6, -1.2]].map(([a, b]) => [a!, b!] as [number, number]), 0.95, 0.18).rotateX(Math.PI / 2).translate(0, 0.52, 0), paint);
  T.cyl(0.5, 0.55, 0.3, paint, -0.4, 1.1, 0.4, 0, 0, 0, 16); T.cyl(0.38, 0.38, 0.06, dark, -0.4, 1.28, 0.4, 0, 0, 0, 14); T.box(0.5, 0.18, 0.3, dark, -0.4, 1.36, 0.42, 0.03); // commander cupola
  T.cyl(0.34, 0.34, 0.1, paint, 0.5, 1.0, -0.5, 0, 0, 0, 14); T.cyl(0.03, 0.03, 0.5, dark, 0.5, 1.35, -0.7, 0.2, 0, 0, 6); T.box(1.0, 0.55, 1.5, tan, -1.95, 0.55, 0, 0.06); T.box(0.9, 0.5, 0.2, paint, 1.8, 0.55, 0, 0.05); // loader hatch, MG, rear bin, mantlet block
  T.cyl(0.03, 0.03, 2.0, dark, -1.6, 2.0, 0.8, 0.05, 0, 0.0, 5); // antenna
  turret.add(T.build());
  const emb = decalMat(accent, decalFor(ctx.owner)); const e1 = decal(0.95, emb, 0.2, 0.62, 1.265, 0); e1.rotation.y = 0; e1.position.set(0.2, 0.62, 1.27); const e2 = decal(0.95, emb, 0.2, 0.62, -1.27, Math.PI); turret.add(e1, e2);
  const bar = new THREE.Group(); bar.position.set(1.75, 0.55, 0); const B = new Parts(0.6);
  B.add(barrelGeo(3.6, 0.13, 0.1), dark); B.add(barrelGeo(1.0, 0.2, 0.19), dark, 1.2, 0, 0); B.box(0.36, 0.28, 0.28, dark, 3.7, 0, 0, 0.04); B.cyl(0.24, 0.24, 0.5, paint, 0, 0, 0, 0, 0, Math.PI / 2, 14);
  bar.add(B.build()); turret.add(bar); const muzzle = new THREE.Object3D(); muzzle.position.set(3.85, 0, 0); bar.add(muzzle);
  group.add(turret); group.scale.setScalar(1.05);
  return { group, turret, recoil: [bar], muzzle, height: 3.4, radius: 3.8 };
}

export function artillery(ctx: Ctx): Model {
  const { q, accent } = ctx; const group = new THREE.Group(); const paint = paintMat(0x5d6340, q, { panels: 3, wear: 0.8, camo: [0x56603b, 0x6d6a3e, 0x3a4530] }), dark = solid(0x24272a, 0.5, 0.6), rubber = solid(0x1b1c1d, 0.85, 0.05), wood = woodMat(q, 0x6b5a3a);
  const P = new Parts(1.2);
  for (const s of [-1, 1]) {
    P.cyl(1.0, 1.0, 0.22, rubber, 0, 1.0, s * 1.35, Math.PI / 2, 0, 0, 22); P.cyl(0.78, 0.78, 0.26, dark, 0, 1.0, s * 1.36, Math.PI / 2, 0, 0, 18); P.cyl(0.2, 0.2, 0.3, paint, 0, 1.0, s * 1.4, Math.PI / 2, 0, 0, 10);
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; P.box(0.08, 1.4, 0.08, dark, 0, 1.0, s * 1.36, 0.01, a, 0, 0); P.add(new THREE.CylinderGeometry(0.05, 0.05, 1.5, 5), dark, 0, 1.0, s * 1.36, a, 0, 0); }
    P.box(4.2, 0.2, 0.22, paint, -2.3, 0.45, s * 0.7, 0.04, 0, s * -0.22, 0); P.box(0.5, 0.1, 0.5, dark, -4.4, 0.15, s * 1.45, 0.03); P.cyl(0.05, 0.05, 1.0, dark, -4.4, 0.55, s * 1.45, 0, 0, 0, 6);
  }
  P.box(0.5, 0.45, 2.7, paint, 0, 1.0, 0, 0.06); P.box(1.2, 0.9, 1.5, paint, -0.1, 1.45, 0, 0.1);
  // gun shield
  P.add(extrude([[0.5, 0.8], [0.55, 2.4], [0.4, 2.6], [0.4, 0.8]], 2.6, 0.05), paint, 0.1, 0.4, 0); P.box(0.12, 0.7, 1.0, dark, 0.7, 1.9, 0, 0.03);
  group.add(P.build());
  const cradle = new THREE.Group(); cradle.position.set(0.4, 1.9, 0); cradle.rotation.z = 0.28; const C = new Parts(0.5);
  C.add(barrelGeo(4.6, 0.19, 0.12), dark, -0.4, 0, 0); C.cyl(0.26, 0.26, 1.5, paint, 0.1, 0.3, 0, 0, 0, Math.PI / 2, 14); C.cyl(0.14, 0.14, 1.5, dark, 0.1, -0.3, 0, 0, 0, Math.PI / 2, 10); C.box(0.5, 0.5, 0.6, dark, -0.9, 0, 0, 0.05); C.add(new THREE.CylinderGeometry(0.2, 0.2, 0.4, 14).rotateZ(Math.PI / 2), dark, 4.5, 0, 0);
  cradle.add(C.build()); group.add(cradle); const muzzle = new THREE.Object3D(); muzzle.position.set(4.75, 0, 0); cradle.add(muzzle);
  const emb = decalMat(accent, decalFor(ctx.owner)); const d = decal(0.8, emb, 0, 1.0, 0.31); const d2 = decal(0.8, emb, 0, 1.0, -0.31, Math.PI); group.add(d, d2); void wood;
  group.scale.setScalar(1.15);
  return { group, turret: undefined, recoil: [cradle], muzzle, height: 2.8, radius: 3.4 };
}

export function aaGun(ctx: Ctx): Model {
  const { q, accent } = ctx; const group = new THREE.Group(); const paint = paintMat(0x585d46, q, { panels: 3, wear: 0.7, camo: [0x56603b, 0x6d6a3e, 0x3a4530] }), dark = solid(0x24272a, 0.45, 0.65), brass = solid(0x9a7a30, 0.4, 0.8);
  const P = new Parts(1.0);
  for (let i = 0; i < 4; i++) { const a = (i / 4) * Math.PI * 2 + 0.4; P.box(2.6, 0.2, 0.3, paint, Math.cos(a) * 1.3, 0.22, Math.sin(a) * 1.3, 0.04, 0, -a, 0); P.box(0.5, 0.12, 0.5, dark, Math.cos(a) * 2.5, 0.1, Math.sin(a) * 2.5, 0.03); }
  P.cyl(1.2, 1.5, 0.45, paint, 0, 0.3, 0, 0, 0, 0, 16); P.cyl(0.5, 0.65, 1.5, paint, 0, 1.2, 0, 0, 0, 0, 14); P.cyl(0.9, 0.9, 0.15, dark, 0, 2.0, 0, 0, 0, 0, 18);
  group.add(P.build());
  const turret = new THREE.Group(); turret.position.set(0, 2.1, 0); const T = new Parts(0.8);
  T.box(1.7, 0.6, 1.8, paint, 0, 0.3, 0, 0.1); T.box(0.8, 0.8, 0.5, dark, -0.6, 0.6, 0.0, 0.05); T.box(0.5, 0.15, 0.5, dark, -0.5, 0.05, 1.1, 0.03); T.cyl(0.05, 0.05, 0.9, dark, -0.5, 0.5, 1.1, 0, 0, 0, 6);
  for (const z of [-0.95, 0.95]) { T.cyl(0.38, 0.38, 0.32, dark, -0.1, 0.7, z * 1.1, Math.PI / 2, 0, 0, 14); T.cyl(0.3, 0.3, 0.34, brass, -0.1, 0.7, z * 1.1, Math.PI / 2, 0, 0, 14); } // ammo drums
  turret.add(T.build());
  const pivot = new THREE.Group(); pivot.position.set(0.5, 0.6, 0); pivot.rotation.z = 0.95; turret.add(pivot); const recoil: THREE.Object3D[] = [];
  for (const [y, z] of [[0.17, 0.28], [0.17, -0.28], [-0.17, 0.28], [-0.17, -0.28]] as const) { const b = new THREE.Group(); b.position.set(0, y, z); const B = new Parts(0.4); B.add(barrelGeo(3.4, 0.065, 0.05), dark); B.add(barrelGeo(1.0, 0.09, 0.085), dark, 0.2, 0, 0); B.cyl(0.075, 0.075, 0.25, dark, 3.4, 0, 0, 0, 0, Math.PI / 2, 8); b.add(B.build()); pivot.add(b); recoil.push(b); }
  const muzzle = new THREE.Object3D(); muzzle.position.set(3.5, 0, 0); pivot.add(muzzle);
  const emb = decalMat(accent, decalFor(ctx.owner)); turret.add(decal(0.7, emb, 0.2, 0.32, 0.91), decal(0.7, emb, 0.2, 0.32, -0.91, Math.PI));
  group.add(turret); group.scale.setScalar(1.25);
  return { group, turret, recoil, muzzle, height: 3.2, radius: 2.6 };
}
void lathe; void V3;
