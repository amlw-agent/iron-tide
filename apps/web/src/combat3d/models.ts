// Procedural low-poly unit models. All geometry is generated here from primitives, so the
// models are original work and need no third-party asset licences.
import * as THREE from "three";
import type { UnitType } from "@game/engine";

const cache = new Map<string, THREE.MeshStandardMaterial>();
export const mat = (color: number, rough = 0.7, metal = 0.2, emissive = 0) => {
  const k = `${color}|${rough}|${metal}|${emissive}`;
  let m = cache.get(k);
  if (!m) { m = new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, emissive }); cache.set(k, m); }
  return m;
};
export const CHAR = new THREE.MeshStandardMaterial({ color: 0x1b1816, roughness: 1, metalness: 0.1 });
export const disposeModels = () => { for (const m of cache.values()) m.dispose(); cache.clear(); CHAR.dispose(); };

export interface Model {
  group: THREE.Group;
  turret?: THREE.Object3D;          // yaws to aim
  recoil: THREE.Object3D[];         // slides back on firing
  muzzle: THREE.Object3D;           // where shells leave
  muzzles?: THREE.Object3D[];       // ships: one per gun turret
  turrets?: THREE.Group[];          // ships: every turret, to aim a broadside
  prop?: THREE.Object3D;            // spins
  soldiers?: THREE.Object3D[];      // infantry squad
  height: number;                   // for explosion placement
  radius: number;
  hullY?: number;                   // sea: waterline
}

const box = (w: number, h: number, d: number, m: THREE.Material, x = 0, y = 0, z = 0) => {
  const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); o.castShadow = true; o.receiveShadow = true; return o;
};
const cyl = (rt: number, rb: number, h: number, m: THREE.Material, seg = 10) => { const o = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), m); o.castShadow = true; return o; };
const sph = (r: number, m: THREE.Material, sx = 1, sy = 1, sz = 1) => { const o = new THREE.Mesh(new THREE.SphereGeometry(r, 12, 8), m); o.scale.set(sx, sy, sz); o.castShadow = true; return o; };

const OLIVE = 0x4d5339, DRAB = 0x6a6a4e, STEEL = 0x5b6670, NAVY = 0x4a5560, DARK = 0x23262a, SAND = 0x8a7a55, GRAYBLUE = 0x6c7882;

export function accentOf(hex: string) { return new THREE.Color(hex).getHex(); }

function barrel(len: number, r: number, m: THREE.Material) {
  const g = new THREE.Group(); const b = cyl(r, r * 1.15, len, m, 8); b.rotation.x = Math.PI / 2; b.position.z = len / 2; g.add(b); return g;
}

function soldier(accent: number, kit: number) {
  const g = new THREE.Group();
  const body = cyl(0.3, 0.36, 1.2, mat(kit, 0.9, 0), 7); body.position.y = 0.9; g.add(body);
  const legs = box(0.5, 0.6, 0.3, mat(0x33382a, 0.9, 0), 0, 0.3, 0); g.add(legs);
  const head = sph(0.24, mat(0xc9a27e, 0.8, 0), 1, 1, 1); head.position.y = 1.7; g.add(head);
  const helm = sph(0.29, mat(0x4a5238, 0.6, 0.3), 1, 0.6, 1); helm.position.y = 1.78; g.add(helm);
  const band = box(0.62, 0.1, 0.62, mat(accent, 0.6, 0), 0, 1.62, 0); band.scale.set(0.85, 0.5, 0.85); g.add(band);
  const rifle = box(0.1, 0.12, 1.3, mat(0x2d2a26, 0.5, 0.5), 0.28, 1.15, 0.55); g.add(rifle);
  const pack = box(0.5, 0.6, 0.28, mat(0x3a4030, 0.9, 0), 0, 1.0, -0.3); g.add(pack);
  g.scale.setScalar(1.25); return g;
}

function infantry(accent: number, allies: boolean): Model {
  const group = new THREE.Group(); const soldiers: THREE.Object3D[] = [];
  const kit = allies ? 0x6f7552 : 0x59605a;
  [[0, 0], [-1.7, 1.5], [1.7, 1.5]].forEach(([x, z], i) => {
    const s = soldier(accent, kit); s.position.set(x!, 0, z! - (i ? 0 : 0.6)); group.add(s); soldiers.push(s);
  });
  const muzzle = new THREE.Object3D(); muzzle.position.set(0.4, 1.8, 1.6); group.add(muzzle);
  return { group, recoil: [], muzzle, soldiers, height: 2.6, radius: 3 };
}

function tank(accent: number): Model {
  const group = new THREE.Group(); const hullM = mat(OLIVE, 0.75, 0.25), trackM = mat(DARK, 0.9, 0.2);
  group.add(box(4.6, 1.2, 2.5, hullM, 0, 1.25, 0));
  const glacis = box(1.6, 1.1, 2.5, hullM, 2.5, 1.2, 0); glacis.rotation.z = -0.55; group.add(glacis);
  group.add(box(0.2, 0.9, 2.6, mat(accent, 0.6, 0.1), -0.2, 1.45, 0)); // faction stripe
  for (const z of [-1.45, 1.45]) {
    group.add(box(5.4, 0.95, 0.65, trackM, 0, 0.7, z));
    for (let i = -2; i <= 2; i++) { const w = cyl(0.42, 0.42, 0.7, mat(0x2e3033, 0.8, 0.4), 10); w.rotation.x = Math.PI / 2; w.position.set(i * 1.0, 0.62, z); group.add(w); }
    group.add(box(5.0, 0.12, 0.8, hullM, 0, 1.28, z));
  }
  const turret = new THREE.Group(); turret.position.set(-0.2, 2.0, 0);
  const tb = cyl(1.25, 1.45, 0.9, hullM, 12); tb.position.y = 0.25; turret.add(tb);
  const mantlet = box(0.7, 0.7, 1.1, hullM, 1.3, 0.3, 0); turret.add(mantlet);
  const hatch = cyl(0.3, 0.3, 0.2, mat(DARK), 8); hatch.position.set(-0.5, 0.78, 0.4); turret.add(hatch);
  const star = box(0.65, 0.65, 0.05, mat(accent, 0.5, 0.1), 0.0, 0.3, 1.46); turret.add(star);
  const star2 = star.clone(); star2.position.z = -1.46; turret.add(star2);
  const bar = barrel(3.4, 0.14, mat(0x30343a, 0.5, 0.6)); bar.rotation.y = Math.PI / 2; bar.position.set(1.7, 0.3, 0); turret.add(bar);
  const muzzle = new THREE.Object3D(); muzzle.position.set(3.4, 0, 0); bar.add(muzzle); muzzle.position.set(0, 0, 3.5);
  group.add(turret);
  group.scale.setScalar(1.15);
  return { group, turret, recoil: [bar], muzzle, height: 3, radius: 3.4 };
}

function artillery(accent: number): Model {
  const group = new THREE.Group(); const m = mat(DRAB, 0.8, 0.3);
  for (const z of [-1.2, 1.2]) { const w = cyl(0.85, 0.85, 0.3, mat(DARK, 0.9, 0.2), 14); w.rotation.x = Math.PI / 2; w.position.set(0, 0.85, z); group.add(w); }
  group.add(box(0.4, 0.4, 2.6, m, 0, 0.9, 0));
  const turret = new THREE.Group(); turret.position.set(0, 1.2, 0);
  const shield = box(0.15, 1.5, 2.2, m, 0.6, 0.5, 0); turret.add(shield);
  const bar = barrel(4.4, 0.16, mat(0x30343a, 0.5, 0.6)); bar.rotation.y = Math.PI / 2; bar.rotation.x = 0; bar.position.set(0.2, 0.5, 0);
  const pivot = new THREE.Group(); pivot.rotation.z = 0.22; pivot.add(bar); turret.add(pivot);
  turret.add(box(0.6, 0.12, 0.6, mat(accent, 0.6, 0.1), -0.3, 0.1, 0));
  const trail = box(3, 0.2, 0.25, m, -1.7, 0.2, 0.55); trail.rotation.y = 0.35; group.add(trail);
  const trail2 = trail.clone(); trail2.position.z = -0.55; trail2.rotation.y = -0.35; group.add(trail2);
  const muzzle = new THREE.Object3D(); muzzle.position.set(0, 0, 4.5); bar.add(muzzle);
  group.add(turret); group.scale.setScalar(1.25);
  return { group, turret, recoil: [bar], muzzle, height: 2.4, radius: 3 };
}

function aaGun(accent: number): Model {
  const group = new THREE.Group(); const m = mat(0x585d4a, 0.7, 0.3);
  const base = cyl(1.4, 1.7, 0.5, m, 10); base.position.y = 0.25; group.add(base);
  const ped = cyl(0.45, 0.6, 1.5, m, 8); ped.position.y = 1.2; group.add(ped);
  group.add(box(2.4, 0.18, 0.18, mat(accent, 0.5, 0.1), 0, 0.55, 1.3));
  const turret = new THREE.Group(); turret.position.set(0, 2.0, 0);
  turret.add(box(1.5, 0.5, 1.5, m, 0, 0, 0));
  const pivot = new THREE.Group(); pivot.rotation.z = 0.9; pivot.position.set(0.2, 0.2, 0); turret.add(pivot);
  const recoil: THREE.Object3D[] = [];
  for (const [y, z] of [[0.12, 0.22], [0.12, -0.22], [-0.12, 0.22], [-0.12, -0.22]] as const) { const b = barrel(3.2, 0.07, mat(0x2a2d30, 0.5, 0.6)); b.rotation.y = Math.PI / 2; b.position.set(0.4, y, z); pivot.add(b); recoil.push(b); }
  const muzzle = new THREE.Object3D(); muzzle.position.set(0.4 + 3.2, 0, 0); pivot.add(muzzle);
  muzzle.position.set(3.7, 0, 0);
  group.add(turret); group.scale.setScalar(1.3);
  return { group, turret, recoil, muzzle, height: 3, radius: 2.4 };
}

function plane(kind: "fighter" | "bomber", accent: number, allies: boolean): Model {
  const group = new THREE.Group(); const big = kind === "bomber";
  const skin = mat(allies ? 0x76805f : 0x6d7479, 0.45, 0.45), under = mat(allies ? 0x9aa5a8 : 0x8b9aa2, 0.5, 0.3);
  const L = big ? 14 : 9, W = big ? 22 : 12;
  const fus = sph(1, skin, L / 2, big ? 1.25 : 0.9, big ? 1.25 : 0.9); group.add(fus);
  const belly = sph(1, under, L / 2.1, 0.5, 0.8); belly.position.y = -0.35; group.add(belly);
  const wing = box(L * 0.32, 0.22, W, skin, 0.4, -0.1, 0); group.add(wing);
  const taper = box(L * 0.18, 0.2, W * 0.92, skin, -0.2, -0.1, 0); group.add(taper);
  for (const z of [-1, 1]) { const rd = cyl(0.9, 0.9, 0.05, mat(accent, 0.5, 0), 14); rd.position.set(0.3, 0.02, z * W * 0.34); group.add(rd); const tip = box(1.4, 0.24, 0.6, mat(accent, 0.5, 0), 0.4, -0.1, z * (W / 2 - 0.3)); group.add(tip); }
  group.add(box(2.2, 0.15, W * 0.36, skin, -L / 2 + 0.7, 0.35, 0));
  const fin = box(2.0, 2.2, 0.15, skin, -L / 2 + 0.9, 1.2, 0); fin.rotation.z = -0.25; group.add(fin);
  const canopy = sph(1, mat(0x9fd8ff, 0.1, 0.8, 0x112233), 1.5, 0.7, 0.7); canopy.position.set(1.0, 0.85, 0); group.add(canopy);
  const prop = new THREE.Group(); prop.position.set(L / 2 + 0.3, 0, 0);
  const blades = box(0.08, big ? 3.6 : 4.2, 0.3, mat(DARK), 0, 0, 0); prop.add(blades); const bl2 = blades.clone(); bl2.rotation.x = Math.PI / 2; prop.add(bl2);
  const disc = new THREE.Mesh(new THREE.CircleGeometry(big ? 1.8 : 2.1, 20), new THREE.MeshBasicMaterial({ color: 0xbbbbbb, transparent: true, opacity: 0.12, side: THREE.DoubleSide })); disc.rotation.y = Math.PI / 2; prop.add(disc);
  group.add(prop);
  if (big) for (const z of [-4.5, 4.5]) { const e = sph(1, skin, 2, 0.9, 0.9); e.position.set(1.8, -0.2, z); group.add(e); const p2 = prop.clone(); p2.position.set(3.3, -0.2, z); group.add(p2); }
  const muzzle = new THREE.Object3D(); muzzle.position.set(L / 2, -0.2, 0); group.add(muzzle);
  group.scale.setScalar(big ? 1.5 : 1.4);
  return { group, recoil: [], muzzle, prop, height: 1.5, radius: big ? 11 : 7 };
}

/** Top-down hull outline (x along length, z across) extruded up. */
function hullGeo(len: number, beam: number, depth: number, bowSharp = 0.38) {
  const s = new THREE.Shape(); const hl = len / 2, hb = beam / 2;
  s.moveTo(-hl, -hb * 0.8); s.lineTo(hl * (1 - bowSharp), -hb); s.quadraticCurveTo(hl, -hb * 0.35, hl * 1.08, 0);
  s.quadraticCurveTo(hl, hb * 0.35, hl * (1 - bowSharp), hb); s.lineTo(-hl, hb * 0.8); s.lineTo(-hl, -hb * 0.8);
  const g = new THREE.ExtrudeGeometry(s, { depth, bevelEnabled: true, bevelSize: 0.25, bevelThickness: 0.25, bevelSegments: 1, curveSegments: 6 });
  g.rotateX(-Math.PI / 2); g.translate(0, -depth * 0.55, 0); return g;
}
function turretShip(group: THREE.Group, x: number, y: number, n: number, len: number, m: THREE.Material, recoil: THREE.Object3D[], turrets: THREE.Group[], flip = false) {
  const t = new THREE.Group(); t.position.set(x, y, 0);
  const base = cyl(1.5, 1.7, 0.9, m, 12); t.add(base);
  const hood = box(2.4, 0.8, 2.6 + n * 0.3, m, 0.3, 0.7, 0); t.add(hood);
  for (let i = 0; i < n; i++) { const b = barrel(len, 0.2, mat(0x2e3237, 0.5, 0.6)); b.rotation.y = Math.PI / 2; b.position.set(1.1, 0.75, (i - (n - 1) / 2) * 0.85); t.add(b); recoil.push(b); }
  const mz = new THREE.Object3D(); mz.position.set(len + 1.1, 0.75, 0); mz.name = 'mz'; t.add(mz);
  if (flip) t.rotation.y = Math.PI; turrets.push(t); group.add(t); return t;
}

function ship(type: "destroyer" | "cruiser" | "battleship" | "carrier" | "transport", accent: number): Model {
  const group = new THREE.Group(); const hull = mat(NAVY, 0.6, 0.3), deck = mat(0x7a7f80, 0.7, 0.2), sup = mat(GRAYBLUE, 0.6, 0.3), dark = mat(DARK, 0.7, 0.3);
  const recoil: THREE.Object3D[] = []; const turrets: THREE.Group[] = [];
  const cfg = {
    destroyer: { len: 24, beam: 3.6, depth: 3.2, guns: [[7, 1, 8], [-5.5, 1, 8]], bridge: 1, funnels: 2, gl: 3.4 },
    cruiser: { len: 32, beam: 4.4, depth: 3.6, guns: [[10, 3, 9], [7, 3, 9], [-8, 3, 9]], bridge: 1, funnels: 2, gl: 4 },
    battleship: { len: 44, beam: 6.4, depth: 4.4, guns: [[14, 3, 10], [9, 3, 10], [-10, 3, 10], [-15, 3, 10]], bridge: 2, funnels: 1, gl: 5.2 },
    carrier: { len: 52, beam: 7.6, depth: 4.4, guns: [], bridge: 1, funnels: 0, gl: 0 },
    transport: { len: 36, beam: 6.2, depth: 4.4, guns: [], bridge: 1, funnels: 1, gl: 0 },
  }[type] as any;
  const h = new THREE.Mesh(hullGeo(cfg.len, cfg.beam, cfg.depth), type === "transport" ? mat(0x54453a, 0.7, 0.2) : hull); h.castShadow = h.receiveShadow = true; h.position.y = cfg.depth * 0.45; group.add(h);
  const boot = box(cfg.len * 0.9, 0.35, cfg.beam * 0.95, mat(0x7a2e28, 0.8, 0), 0, 0.2, 0); group.add(boot);
  const deckTop = cfg.depth * 0.45 + cfg.depth * 0.45;
  if (type === "carrier") {
    const fl = box(cfg.len * 1.02, 0.35, cfg.beam * 1.18, deck, 0, deckTop + 0.2, 0); group.add(fl);
    group.add(box(cfg.len * 0.9, 0.04, 0.3, mat(0xeeeeee, 0.6, 0), 0, deckTop + 0.42, 0));
    const isl = box(5, 3.6, 1.6, sup, 4, deckTop + 2, cfg.beam * 0.5); group.add(isl);
    group.add(box(0.3, 3, 0.3, dark, 4, deckTop + 5.2, cfg.beam * 0.5));
    for (const x of [-12, -4, 6, 14]) { const p = box(3.4, 0.15, 3.6, mat(accent, 0.6, 0), x, deckTop + 0.45, -1); group.add(p); }
  } else if (type === "transport") {
    for (const x of [-9, 0, 9]) { group.add(box(5.5, 2.4, cfg.beam * 0.85, mat(0x6b6558, 0.8, 0.1), x, deckTop + 1.2, 0)); group.add(box(5.5, 0.15, cfg.beam * 0.9, mat(accent, 0.7, 0), x, deckTop + 2.5, 0)); }
    group.add(box(4, 3.2, 3.8, sup, 13, deckTop + 1.6, 0)); group.add(box(4.2, 0.2, 4, mat(accent, 0.7, 0), 13, deckTop + 3.3, 0));
    for (const x of [-4.5, 4.5]) { const crane = box(0.2, 5, 0.2, dark, x, deckTop + 3, cfg.beam * 0.45); crane.rotation.z = 0.2; group.add(crane); }
  } else {
    group.add(box(cfg.len * 0.84, 0.3, cfg.beam * 0.86, deck, -cfg.len * 0.05, deckTop + 0.15, 0));
  }
  for (const [x, , n] of cfg.guns as number[][]) turretShip(group, x!, deckTop + 0.5, n! > 9 ? 3 : n! > 8 ? 2 : 2, cfg.gl, sup, recoil, turrets, x! < 0);
  if (cfg.bridge && type !== "carrier" && type !== "transport") {
    const bx = type === "destroyer" ? 2 : 3; group.add(box(4.6, 2.4, cfg.beam * 0.55, sup, bx, deckTop + 1.4, 0));
    group.add(box(3.4, 1.8, cfg.beam * 0.5, sup, bx, deckTop + 3.4, 0));
    if (cfg.bridge === 2) group.add(box(2.6, 2.2, cfg.beam * 0.4, sup, bx, deckTop + 5.2, 0));
    const mast = cyl(0.12, 0.2, 6, dark, 6); mast.position.set(bx, deckTop + 6.8, 0); group.add(mast);
    group.add(box(0.15, 0.15, 3, dark, bx, deckTop + 8, 0));
  }
  for (let i = 0; i < cfg.funnels; i++) { const f = cyl(0.8, 1.0, 3, mat(0x35383b, 0.7, 0.2), 8); f.scale.z = 1.4; f.position.set(-3 - i * 4.2, deckTop + 2.4, 0); group.add(f); const cap = cyl(0.82, 0.82, 0.3, mat(accent, 0.6, 0), 8); cap.scale.z = 1.4; cap.position.set(-3 - i * 4.2, deckTop + 3.8, 0); group.add(cap); }
  const first = turrets[0];
  const muzzles = turrets.map((t) => t.getObjectByName('mz')!);
  const muzzle = muzzles[0] ?? new THREE.Object3D(); if (!muzzles.length) { muzzle.position.set(0, deckTop + 2, 0); group.add(muzzle); }
  group.scale.setScalar(0.95);
  return { group, turret: first, recoil, muzzle, muzzles, turrets, height: deckTop + 3, radius: cfg.len / 2 + 2, hullY: 0 };
}

function submarine(accent: number): Model {
  const group = new THREE.Group(); const m = mat(0x2e3a3f, 0.5, 0.4);
  const hull = sph(1, m, 12, 1.9, 1.9); hull.position.y = 0.3; group.add(hull);
  group.add(box(3, 2.6, 1.2, m, 1, 2.3, 0)); const peri = cyl(0.08, 0.08, 2.4, mat(DARK), 6); peri.position.set(1.4, 4.2, 0); group.add(peri);
  group.add(box(0.6, 0.15, 2.6, m, -7, 0.6, 0)); group.add(box(0.3, 0.15, 0.6, mat(accent, 0.5, 0), 1, 3.7, 0));
  group.add(box(0.15, 1.6, 0.15, mat(accent, 0.5, 0), 0.3, 3.6, 0));
  const muzzle = new THREE.Object3D(); muzzle.position.set(12, 0.2, 0); group.add(muzzle);
  group.scale.setScalar(1.0);
  return { group, recoil: [], muzzle, height: 3, radius: 12, hullY: -1.5 };
}

export function buildModel(type: UnitType, accentHex: number, allies: boolean): Model {
  switch (type) {
    case "infantry": return infantry(accentHex, allies);
    case "tank": return tank(accentHex);
    case "artillery": return artillery(accentHex);
    case "aa_gun": return aaGun(accentHex);
    case "fighter": return plane("fighter", accentHex, allies);
    case "bomber": return plane("bomber", accentHex, allies);
    case "submarine": return submarine(accentHex);
    case "destroyer": case "cruiser": case "battleship": case "carrier": case "transport": return ship(type, accentHex);
  }
}
export { SAND };
