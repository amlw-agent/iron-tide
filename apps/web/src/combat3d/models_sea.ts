import * as THREE from "three";
import { Parts, decal, decalFor, decalMat, extrude, lathe, paintMat, projectUV, solid, woodMat, type Model } from "./mb";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import type { Ctx } from "./models_land";

/** Lofted hull: stations along the length, flared sections, raked bow, flat deck on top. Origin at waterline mid-length. */
function hullGeos(len: number, beam: number, depth: number, free: number, bowLen = 0.2, sternFull = 0.55) {
  const S = 28, J = 7; const hb = beam / 2; const pos: number[] = []; const idx: number[] = [];
  const pts: THREE.Vector3[][][] = []; // [station][level][side]
  for (let k = 0; k <= S; k++) {
    const s = k / S; const x = (s - 0.5) * len;
    let w = 1; if (s > 1 - bowLen) { const t = (s - (1 - bowLen)) / bowLen; w = Math.pow(1 - t, 0.7); } if (s < 0.14) { const t = s / 0.14; w = sternFull + (1 - sternFull) * Math.sin(t * Math.PI / 2); }
    const half = hb * w; const row: THREE.Vector3[][] = [];
    for (let j = 0; j <= J; j++) {
      const f = j / J, sheer = free * 0.14 * Math.pow(Math.abs(s - 0.5) * 2, 2) * f, y = -depth + (depth + free) * f + sheer; const flare = 0.32 + 0.68 * Math.pow(f, 0.62);
      const rake = s > 1 - bowLen ? (f * 1.8 * bowLen * len * 0.35) * (1 - (1 - (s - (1 - bowLen)) / bowLen) * 0.0) : 0;
      row.push([new THREE.Vector3(x + rake * (s > 1 - bowLen ? 1 : 0), y, -half * flare), new THREE.Vector3(x + rake * (s > 1 - bowLen ? 1 : 0), y, half * flare)]);
    }
    pts.push(row);
  }
  const hull: THREE.BufferGeometry[] = [];
  const quad = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, d: THREE.Vector3, arr: number[]) => { arr.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, a.x, a.y, a.z, c.x, c.y, c.z, d.x, d.y, d.z); };
  const sideArr: number[] = [], deckArr: number[] = [];
  for (let k = 0; k < S; k++) for (let j = 0; j < J; j++) {
    const a = pts[k]![j]!, b = pts[k + 1]![j]!, c = pts[k + 1]![j + 1]!, d = pts[k]![j + 1]!;
    quad(a[1]!, b[1]!, c[1]!, d[1]!, sideArr); quad(b[0]!, a[0]!, d[0]!, c[0]!, sideArr);
  }
  for (let k = 0; k < S; k++) { const a = pts[k]![J]!, b = pts[k + 1]![J]!; quad(a[0]!, b[0]!, b[1]!, a[1]!, deckArr); }
  // keel (bottom)
  for (let k = 0; k < S; k++) { const a = pts[k]![0]!, b = pts[k + 1]![0]!; quad(b[0]!, a[0]!, a[1]!, b[1]!, sideArr); }
  // transom
  { const r = pts[0]!; for (let j = 0; j < J; j++) quad(r[j]![0]!, r[j + 1]![0]!, r[j + 1]![1]!, r[j]![1]!, sideArr); }
  const mk = (arr: number[]) => { const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(arr, 3)); g.computeVertexNormals(); return g; };
  void idx; void pos; void hull;
  return { side: mk(sideArr), deck: mk(deckArr) };
}

const rail = (P: Parts, mat: THREE.Material, x0: number, x1: number, z: number, y: number) => { const n = Math.max(2, Math.round((x1 - x0) / 1.3)); for (let i = 0; i <= n; i++) P.cyl(0.035, 0.035, 0.9, mat, x0 + ((x1 - x0) * i) / n, y + 0.45, z, 0, 0, 0, 4); P.cyl(0.03, 0.03, x1 - x0, mat, (x0 + x1) / 2, y + 0.9, z, 0, 0, Math.PI / 2, 4); P.cyl(0.025, 0.025, x1 - x0, mat, (x0 + x1) / 2, y + 0.45, z, 0, 0, Math.PI / 2, 4); };

function gunTurret(P: THREE.Group, x: number, y: number, tubes: number, len: number, mats: { paint: THREE.Material; dark: THREE.Material }, recoil: THREE.Object3D[], turrets: THREE.Group[], flip: boolean, sz: number) {
  const t = new THREE.Group(); t.position.set(x, y, 0); const T = new Parts(1.2);
  T.cyl(sz * 1.15, sz * 1.25, 0.6, mats.paint, 0, 0.3, 0, 0, 0, 0, 20);
  T.add(extrude([[-sz * 1.2, -sz * 0.95], [sz * 0.6, -sz * 1.05], [sz * 1.35, -sz * 0.7], [sz * 1.35, sz * 0.7], [sz * 0.6, sz * 1.05], [-sz * 1.2, sz * 0.95]], sz * 0.9, 0.12).rotateX(Math.PI / 2).translate(0, sz * 0.62 + 0.4, 0), mats.paint);
  T.box(0.5, 0.25, 0.4, mats.dark, sz * 0.2, sz * 1.15 + 0.5, sz * 0.4, 0.03); T.cyl(0.14, 0.14, 0.05, mats.dark, sz * 0.2, sz * 1.15 + 0.5, -0.3, 0, 0, 0, 8);
  t.add(T.build());
  for (let i = 0; i < tubes; i++) { const b = new THREE.Group(); b.position.set(sz * 1.3, sz * 0.7 + 0.4, (i - (tubes - 1) / 2) * (sz * 0.55)); const B = new Parts(0.5); const g = new THREE.CylinderGeometry(0.1 * sz * 0.8, 0.17 * sz * 0.8, len, 12).rotateZ(-Math.PI / 2).translate(len / 2, 0, 0); B.add(g, mats.dark); B.add(new THREE.CylinderGeometry(0.2 * sz * 0.8, 0.2 * sz * 0.8, 0.5, 10).rotateZ(Math.PI / 2), mats.dark, 0.2, 0, 0); b.add(B.build()); t.add(b); recoil.push(b); }
  const mz = new THREE.Object3D(); mz.position.set(sz * 1.3 + len, sz * 0.7 + 0.4, 0); mz.name = "mz"; t.add(mz);
  if (flip) t.rotation.y = Math.PI; turrets.push(t); P.add(t); return t;
}

/** Split a non-indexed triangle soup at a height so the hull can carry a separate below-waterline paint. */
function splitAtY(g: THREE.BufferGeometry, y: number): [THREE.BufferGeometry, THREE.BufferGeometry] {
  const p = g.attributes.position!; const hi: number[] = [], lo: number[] = [];
  for (let i = 0; i < p.count; i += 3) { const cy = (p.getY(i) + p.getY(i + 1) + p.getY(i + 2)) / 3; const arr = cy >= y ? hi : lo; for (let k = 0; k < 3; k++) arr.push(p.getX(i + k), p.getY(i + k), p.getZ(i + k)); }
  const mk = (a: number[]) => { const o = new THREE.BufferGeometry(); o.setAttribute("position", new THREE.Float32BufferAttribute(a, 3)); o.computeVertexNormals(); return o; };
  return [mk(hi), mk(lo)];
}

export function ship(ctx: Ctx, type: "destroyer" | "cruiser" | "battleship" | "carrier" | "transport"): Model {
  const { q, accent, owner, allies } = ctx; const group = new THREE.Group();
  const grey = paintMat(allies ? 0x6c7780 : 0x6b747a, q, { panels: 6, wear: 0.55, dirt: 0.55, streaks: 0.95 }), hullM = type === "transport" ? paintMat(0x4b4540, q, { panels: 6, wear: 0.7, dirt: 0.7, streaks: 1 }) : paintMat(allies ? 0x59646f : 0x5a636b, q, { panels: 14, panelsU: 5, wear: 0.4, dirt: 0.3, streaks: 1 });
  const dark = solid(0x1f2327, 0.55, 0.5), boot = solid(0x6e2a22, 0.8, 0.05), deckM = type === "carrier" ? paintMat(0x4b5256, q, { panels: 10, wear: 0.5, dirt: 0.6 }) : woodMat(q, 0x4e4234), steel = solid(0x8a9096, 0.4, 0.8), bandM = solid(accent, 0.55, 0.1), winM = solid(0x0e1418, 0.2, 0.2, 0x1b2a33);
  const cfg = {
    destroyer: { len: 26, beam: 4.4, depth: 2.2, free: 2.2, guns: [[8.5, 3, 1], [5.5, 3, 1], [-6.5, 3, 1], [-9.5, 3, 1]], torp: true, funnels: 2, bridge: 1, sz: 0.62, gl: 2.8, bow: 0.26 },
    cruiser: { len: 36, beam: 5.4, depth: 2.6, free: 2.6, guns: [[11.5, 3, 1], [8, 3, 1], [-9, 3, 1], [-12.5, 3, 1]], torp: false, funnels: 2, bridge: 1, sz: 0.8, gl: 3.6, bow: 0.24 },
    battleship: { len: 50, beam: 8, depth: 3.2, free: 3.2, guns: [[17, 3, 1.2], [11.5, 3, 1.2], [-9, 3, 1.2], [-15, 3, 1.2]], torp: false, funnels: 1, bridge: 2, sz: 1.1, gl: 5, bow: 0.22 },
    carrier: { len: 58, beam: 8.6, depth: 3.2, free: 3.4, guns: [], torp: false, funnels: 0, bridge: 1, sz: 0, gl: 0, bow: 0.18 },
    transport: { len: 40, beam: 7, depth: 3.4, free: 3.0, guns: [], torp: false, funnels: 1, bridge: 1, sz: 0, gl: 0, bow: 0.22 },
  }[type] as any;
  cfg.free *= 1.35; const { side, deck } = hullGeos(cfg.len, cfg.beam, cfg.depth, cfg.free, cfg.bow); projectUV(deck, 3);
  const [above, below] = splitAtY(side, -0.05); projectUV(above, 4); projectUV(below, 4); side.dispose();
  const hullD = hullM.clone(); hullD.side = THREE.DoubleSide; const hm = new THREE.Mesh(above, hullD); hm.castShadow = hm.receiveShadow = true; group.add(hm);
  const antifoul = paintMat(0x5b2c25, q, { panels: 10, panelsU: 5, wear: 0.5, dirt: 0.5, streaks: 1 }).clone(); antifoul.side = THREE.DoubleSide; const hb = new THREE.Mesh(below, antifoul); hb.castShadow = hb.receiveShadow = true; group.add(hb);
  const deckD = deckM.clone(); deckD.side = THREE.DoubleSide; const dk = new THREE.Mesh(deck, deckD); dk.position.y = 0.01; dk.receiveShadow = true; group.add(dk);
  const top = cfg.free; const P = new Parts(2.2); const recoil: THREE.Object3D[] = []; const turrets: THREE.Group[] = [];
  // railings along both sides (merged)
  const R = new Parts(1); for (const z of [-1, 1]) rail(R, steel, -cfg.len * 0.42, cfg.len * 0.38, z * cfg.beam * 0.46, top); group.add(R.build(false));
  // guns
  for (const [x, , tubes] of cfg.guns as number[][]) gunTurret(group, x!, top, tubes! > 1.1 ? 3 : 2, cfg.gl, { paint: grey, dark }, recoil, turrets, x! < 0, cfg.sz);
  if (type === "destroyer") for (const x of [-2, 0]) { P.cyl(0.4, 0.4, 2.6, dark, x - 3, top + 0.7, 0, 0, 0, Math.PI / 2, 8); } // torpedo tubes
  // superstructure
  const bx = type === "destroyer" ? 3 : type === "cruiser" ? 4 : 5;
  if (type === "carrier") {
    const fd = new THREE.Mesh(new THREE.BoxGeometry(cfg.len * 1.02, 0.45, cfg.beam * 1.28), deckM); fd.position.y = top + 0.4; fd.castShadow = fd.receiveShadow = true; const fg = fd.geometry; projectUV(fg, 4); group.add(fd);
    const sp = new Parts(2); for (const z of [-1, 1]) { sp.box(cfg.len * 0.9, 0.5, 0.5, grey, 0, top + 0.1, z * cfg.beam * 0.64, 0.03); }
    for (let i = 0; i < 10; i++) { sp.box(0.35, 0.3, 0.12, dark, -cfg.len * 0.42 + i * 0.5, top + 0.2, -cfg.beam * 0.64, 0.02); } group.add(sp.build());
    const lm = new THREE.MeshBasicMaterial({ color: 0xe9e6dc, transparent: true, opacity: 0.8, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    const strip = new THREE.Mesh(new THREE.PlaneGeometry(cfg.len * 0.82, 0.3), lm); strip.rotation.x = -Math.PI / 2; strip.position.set(0, top + 0.64, 0); group.add(strip);
    for (const z of [-1, 1]) { const e = new THREE.Mesh(new THREE.PlaneGeometry(cfg.len * 0.8, 0.14), lm); e.rotation.x = -Math.PI / 2; e.position.set(0, top + 0.64, z * cfg.beam * 0.5); group.add(e); }
    const d = decal(3.4, decalMat(accent, decalFor(owner)), -cfg.len * 0.32, top + 0.66, 0, 0, -Math.PI / 2); group.add(d);
    const Is = new Parts(1.5); Is.box(6.5, 4.4, 2.2, grey, 3, top + 2.9, cfg.beam * 0.58, 0.18); Is.box(4.5, 1.8, 2.3, grey, 3.4, top + 5.8, cfg.beam * 0.58, 0.12); for (let i = 0; i < 8; i++) Is.box(0.4, 0.3, 2.3, winM, 0.8 + i * 0.75, top + 6.0, cfg.beam * 0.58 + 0.02, 0.02); Is.cyl(0.1, 0.16, 7, dark, 4.2, top + 9.4, cfg.beam * 0.58, 0, 0, 0, 6); Is.box(0.15, 0.15, 3.4, dark, 4.2, top + 11, cfg.beam * 0.58); Is.cyl(1.1, 1.1, 0.08, steel, 2.0, top + 7.5, cfg.beam * 0.58, 0.9, 0, 0, 14);
    Is.cyl(0.9, 1.0, 2.2, grey, 7.2, top + 6.4, cfg.beam * 0.58 - 0.4, 0, 0, 0.0, 10); Is.cyl(0.92, 0.92, 0.2, bandM, 7.2, top + 7.5, cfg.beam * 0.58 - 0.4, 0, 0, 0, 10); group.add(Is.build());
    // parked aircraft silhouettes on deck
    const plm = paintMat(0x5a6a50, q, { panels: 4, wear: 0.5 });
    for (let i = 0; i < 5; i++) { const a = new Parts(1); a.add(lathe([[0, -3], [0.5, -2], [0.6, 0], [0.45, 2], [0.1, 3]], 8).rotateZ(-Math.PI / 2), plm); a.box(1.0, 0.1, 7.0, plm, 0.1, 0, 0, 0.03); a.box(0.5, 0.5, 0.1, plm, -2.6, 0.5, 0); const m = a.build(); m.position.set(-cfg.len * 0.12 + i * 5.8, top + 1.0, i % 2 ? 2.2 : -2.4); m.rotation.y = 0.25 * (i % 3 - 1); group.add(m); }
  } else if (type === "transport") {
    const Tp = new Parts(2); const crate = paintMat(0x5d5446, q, { panels: 2, wear: 0.8 });
    for (const x of [-12, -3, 6]) { Tp.box(6, 1.4, cfg.beam * 0.75, crate, x, top + 0.8, 0, 0.08); Tp.box(5.4, 0.2, cfg.beam * 0.7, solid(accent, 0.6, 0.1), x, top + 1.6, 0, 0.04); for (let i = 0; i < 3; i++) Tp.box(1.5, 1.3, 1.8, i % 2 ? crate : paintMat(0x6d5a3a, q, { panels: 2, wear: 0.9 }), x - 1.8 + i * 1.8, top + 2.4, i % 2 ? 0.6 : -0.5, 0.06); }
    Tp.box(8, 4.2, cfg.beam * 0.7, grey, 13, top + 2.4, 0, 0.15); Tp.box(5.2, 2, cfg.beam * 0.6, grey, 13.5, top + 5.4, 0, 0.12); for (let i = 0; i < 6; i++) Tp.box(0.5, 0.45, cfg.beam * 0.6 + 0.06, winM, 11 + i * 0.9, top + 5.5, 0, 0.02);
    for (const x of [-7.5, 1.5]) for (const z of [-1, 1]) { Tp.cyl(0.14, 0.14, 8, dark, x, top + 4, z * 1.4, 0, 0, 0.0, 6); Tp.cyl(0.07, 0.07, 6.5, dark, x + 2.4, top + 6.5, z * 1.4, 0, 0, -0.9, 5); }
    Tp.cyl(1.2, 1.4, 3.6, solid(0x2a2d30, 0.6, 0.3), -8, top + 3.6, 0, 0, 0, 0, 14); Tp.cyl(1.25, 1.25, 0.5, bandM, -8, top + 5.4, 0, 0, 0, 0, 14); group.add(Tp.build());
  } else {
    P.box(cfg.len * 0.24, 2.2, cfg.beam * 0.5, grey, bx, top + 1.2, 0, 0.14); P.box(cfg.len * 0.16, 2.0, cfg.beam * 0.42, grey, bx + 0.6, top + 3.1, 0, 0.12);
    for (let i = 0; i < 7; i++) { P.box(0.55, 0.4, cfg.beam * 0.5 + 0.04, winM, bx + 2.2 - i * 0.9, top + 3.5, 0, 0.02); }
    if (cfg.bridge === 2) { P.box(cfg.len * 0.12, 2.6, cfg.beam * 0.38, grey, bx + 0.8, top + 5.6, 0, 0.1); P.box(cfg.len * 0.09, 1.4, cfg.beam * 0.3, grey, bx + 0.8, top + 7.4, 0, 0.1); P.cyl(0.14, 0.2, 7, dark, bx + 0.8, top + 11, 0, 0, 0, 0, 6); P.box(0.15, 0.15, 3.4, dark, bx + 0.8, top + 12, 0); P.cyl(1.1, 1.1, 0.08, steel, bx - 1.2, top + 9, 0, 0.7, 0, 0, 14); } else { P.cyl(0.1, 0.16, 6, dark, bx + 0.6, top + 8, 0, 0, 0, 0, 6); P.box(0.12, 0.12, 2.8, dark, bx + 0.6, top + 9, 0); P.cyl(0.8, 0.8, 0.06, steel, bx - 0.4, top + 6.8, 0, 0.8, 0, 0, 12); }
    for (let i = 0; i < cfg.funnels; i++) { const fx = bx - 5.5 - i * 4.6; P.cyl(0.95, 1.2, 3.8, grey, fx, top + 3.3, 0, 0, 0, 0.12, 14); P.cyl(1.0, 1.0, 0.3, dark, fx + 0.2, top + 5.3, 0, 0, 0, 0.12, 14); P.cyl(1.22, 1.22, 0.18, bandM, fx - 0.2, top + 4.3, 0, 0, 0, 0.12, 14); }
    for (const x of [-13, 12]) P.cyl(0.1, 0.1, 5, dark, x, top + 3, 0, 0, 0, 0.1, 6);
  }
  for (const z of [-1, 1]) for (const x of [-cfg.len * 0.12, cfg.len * 0.0]) { P.add(new THREE.SphereGeometry(1, 10, 6, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2).rotateX(Math.PI), solid(0x7a6a50, 0.7, 0.1), x + 3, top + 3.2, z * cfg.beam * 0.3, 0, 0, 0, 1.6, 0.5, 0.6); } // boats on the deckhouse
  P.cyl(0.4, 0.4, 0.8, dark, cfg.len * 0.46, top + 0.5, 0, 0, 0, 0, 10); // capstan
  group.add(P.build());
  if (type !== "carrier" && type !== "transport") { const d = decal(2.6, decalMat(accent, decalFor(owner)), cfg.len * 0.3, top - 0.7, 0, Math.PI / 2); void d; }
  const muzzles = turrets.map((t) => t.getObjectByName("mz")!); const muzzle = muzzles[0] ?? new THREE.Object3D(); if (!muzzles.length) { muzzle.position.set(0, top + 2, 0); group.add(muzzle); }
  group.scale.setScalar(0.95);
  void mergeGeometries;
  return { group, turret: turrets[0], recoil, muzzle, muzzles, turrets, height: top + 4, radius: cfg.len / 2 + 2, hullY: 0 };
}

export function submarine(ctx: Ctx): Model {
  const { q, accent } = ctx; const group = new THREE.Group(); const hullM = paintMat(0x2f3b40, q, { panels: 9, wear: 0.7, dirt: 0.8, streaks: 1 }), dark = solid(0x15181a, 0.6, 0.4), deck = woodMat(q, 0x4a4036), steel = solid(0x7a8084, 0.4, 0.8);
  const P = new Parts(2.4);
  P.add(lathe([[0, -13], [0.8, -12], [1.8, -9], [2.2, -5], [2.35, 0], [2.2, 6], [1.7, 10], [1.0, 12.2], [0.2, 13.2]], 24).rotateZ(-Math.PI / 2), hullM, 0, 0.4, 0);
  P.box(20, 0.1, 1.5, deck, -0.5, 2.62, 0, 0.02); for (let i = 0; i < 12; i++) P.box(0.3, 0.3, 0.1, dark, -9 + i * 1.6, 2.3, 2.2, 0.02); // casing, free-flood slots
  P.box(5.4, 2.6, 1.6, hullM, 1.2, 3.8, 0, 0.5); P.box(3.6, 1.0, 1.7, hullM, 1.6, 5.2, 0, 0.2); P.cyl(0.07, 0.07, 3.6, steel, 1.6, 7.0, 0.3, 0, 0, 0, 6); P.cyl(0.07, 0.07, 2.8, steel, 2.4, 6.6, -0.4, 0, 0, 0, 6); P.box(0.25, 0.12, 0.5, dark, 1.6, 8.8, 0.3);
  P.cyl(0.14, 0.14, 1.8, dark, 6.6, 3.0, 0, 0, 0, Math.PI / 2, 8); P.box(1.0, 0.7, 0.6, dark, 6.0, 2.9, 0, 0.1); // deck gun
  for (const z of [-1, 1]) { P.box(0.9, 0.1, 3.0, hullM, -9.5, 0.2, z * 1.9, 0.02, 0, z * 0.1, 0); P.box(0.8, 0.1, 2.2, hullM, 8, 0.2, z * 1.6, 0.02); }
  P.box(0.5, 2.6, 0.1, hullM, -12.2, 0.4, 0, 0.03); P.box(0.9, 0.12, 0.9, solid(accent, 0.6, 0.1), 1.2, 5.78, 0, 0.03); P.cyl(0.3, 0.3, 0.3, steel, -13.2, 0.4, 0, 0, 0, Math.PI / 2, 8);
  group.add(P.build());
  const muzzle = new THREE.Object3D(); muzzle.position.set(13, 0.4, 0); group.add(muzzle);
  return { group, recoil: [], muzzle, height: 4, radius: 12, hullY: -1.3 };
}

/**
 * A WWII landing craft (Higgins-style LCVP): open flat-bottomed well, armoured stern cockpit, bow ramp. Bow points along +x.
 * `ramp` is how far the ramp is lowered (0 = raised, 1 = down on the beach). Origin: waterline, mid-hull. Scenery for landings.
 */
export function landingCraft(ctx: Ctx, ramp = 1): Model {
  const { q, accent, allies } = ctx; const group = new THREE.Group();
  const L = 6.4, BOW = 4.9, W = 3.7, H = 1.7, BASE = -0.55;
  const hull = paintMat(allies ? 0x5a6247 : 0x5b605a, q, { panels: 6, panelsU: 3, wear: 0.65, dirt: 0.7, streaks: 1 });
  const dark = solid(0x1f2327, 0.6, 0.4), steel = solid(0x6f757a, 0.45, 0.7), deckM = woodMat(q, 0x4a3f30), band = solid(accent, 0.55, 0.1);
  const P = new Parts(2.2);
  // side walls: one profile with the raked bow, extruded thin
  const profile: [number, number][] = [[-L, BASE], [BOW - 0.2, BASE], [BOW + 1.05, 0.45], [BOW + 1.05, H], [-L, H]];
  for (const z of [-1, 1]) P.add(extrude(profile, 0.18, 0.02), hull, 0, 0, z * (W / 2 - 0.09));
  P.box(L + BOW - 0.4, 0.16, W - 0.1, deckM, (BOW - L) / 2 - 0.2, BASE + 0.1, 0, 0.02);          // floor of the well
  P.box(1.5, 0.16, W - 0.1, hull, BOW + 0.35, BASE + 0.45, 0, 0.02, 0, 0, 0.74);               // raked bow bottom
  P.box(0.2, H - BASE, W, hull, -L, (H + BASE) / 2, 0, 0.03);                                    // transom
  // stern: armoured cockpit with a slit, engine cover, cleats
  P.box(1.7, 1.25, 1.25, hull, -L + 1.2, H + 0.45, 0, 0.05); P.box(1.1, 0.1, 0.5, dark, -L + 1.9, H + 0.75, 0, 0.02);
  P.box(1.4, 0.18, 1.35, steel, -L + 1.2, H + 1.12, 0, 0.03);
  P.box(0.5, 0.5, W - 0.5, hull, -L + 0.5, H - 0.2, 0, 0.03); P.box(0.2, 0.4, W - 0.2, band, -L + 0.12, H - 0.35, 0, 0.02);
  for (const z of [-1, 1]) { P.cyl(0.07, 0.07, 0.35, dark, -L + 0.8, H + 0.1, z * (W / 2 - 0.2), 0, 0, 0, 6); P.box(0.35, 0.1, 0.1, dark, BOW - 0.4, H + 0.08, z * (W / 2 - 0.06), 0.01); } // cleats, ramp-pivot brackets
  for (const x of [-3.2, -0.4, 2.4]) P.box(0.12, 0.2, W - 0.1, steel, x, BASE + 0.26, 0, 0.01); // floor ribs
  // bow ramp: hinged at the top of the bow, lowered onto the beach
  const a = 0.42 * ramp, rl = 3.1; const rampG = new THREE.Group(); rampG.position.set(BOW + 1.05, 0.55, 0); rampG.rotation.z = -a - 0.04 + (1 - ramp) * 1.45;
  const R = new Parts(2.2);
  R.box(rl, 0.14, W - 0.45, steel, rl / 2, 0, 0, 0.02);
  for (let i = 0; i < 9; i++) R.box(0.07, 0.1, W - 0.45, dark, 0.2 + i * 0.34, 0.1, 0, 0.01);
  for (const z of [-1, 1]) R.box(rl, 0.22, 0.1, steel, rl / 2, 0.1, z * (W / 2 - 0.3), 0.01);
  rampG.add(R.build()); group.add(rampG);
  group.add(P.build());
  const muzzle = new THREE.Object3D(); muzzle.position.set(0, H + 1, 0); group.add(muzzle);
  return { group, recoil: [], muzzle, height: H + 1.5, radius: 7, hullY: 0 };
}
