// Converts the licensed rigged infantry model (Mixamo-rigged FBX with embedded textures) into a small static GLB
// for the web battle scene: poses the skeleton in a rifle stance, bakes the skin, turns it to face +X (the battle's
// forward), puts the feet at the origin, scales it to 1 unit tall and shrinks the textures to 1024 px JPEG.
//   node scripts/infantry-from-fbx.mjs ~/Downloads/USWW2ARMY_Rigged_WithTexture.fbx
// Mac only (uses `sips`). The output, apps/web/public/models/infantry/, is git-ignored: paid art goes only in the private
// iron-tide-assets repo (then run soldier-to-usdz.mjs for iOS). Without the file, the battles fall back to procedural soldiers.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const fbxPath = process.argv[2];
if (!fbxPath) { console.error("usage: node scripts/infantry-from-fbx.mjs <model.fbx>"); process.exit(1); }
const out = join(root, "apps/web/public/models/infantry");
const T = join(root, "apps/web/node_modules/three");

// three's FBXLoader runs in Node with a few DOM stubs; textures are pulled out of the file separately below
globalThis.self = globalThis; globalThis.window = globalThis;
globalThis.document = { createElementNS: () => ({ style: {}, addEventListener() {}, removeEventListener() {} }), createElement: () => ({ style: {} }) };
const THREE = await import(join(T, "build/three.module.js"));
const { FBXLoader } = await import(join(T, "examples/jsm/loaders/FBXLoader.js"));
THREE.TextureLoader.prototype.load = () => new THREE.Texture();
const warn = console.warn; console.warn = () => {};
const buf = readFileSync(fbxPath);
const model = new FBXLoader().parse(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), "");
console.warn = warn;
model.updateMatrixWorld(true);

// ---------- pose: rifle at the shoulder, aimed along +Z (Mixamo faces +Z, character's left is +X) ----------
const bone = (n) => { const b = model.getObjectByName(`mixamorig${n}`); if (!b) throw new Error(`no bone ${n}`); return b; };
const wp = (o) => o.getWorldPosition(new THREE.Vector3());
/** Rotate `b` (in world space) so the direction from it to `child` becomes `dir`. */
function aim(b, child, dir) {
  model.updateMatrixWorld(true);
  const cur = wp(child).sub(wp(b)).normalize(); const q = new THREE.Quaternion().setFromUnitVectors(cur, dir.clone().normalize());
  const world = b.getWorldQuaternion(new THREE.Quaternion()); const parent = b.parent.getWorldQuaternion(new THREE.Quaternion());
  b.quaternion.copy(parent.invert().multiply(q.multiply(world))); model.updateMatrixWorld(true);
}
/** Two-bone IK: put the hand at `target`, elbow bending toward `pole`. */
function reach(side, target, pole) {
  const up = bone(`${side}Arm`), fore = bone(`${side}ForeArm`), hand = bone(`${side}Hand`);
  model.updateMatrixWorld(true);
  const S = wp(up), a = wp(fore).distanceTo(S), b = wp(hand).distanceTo(wp(fore));
  const toT = target.clone().sub(S); const d = Math.min(toT.length(), (a + b) * 0.999); const n = toT.normalize();
  const cosA = (a * a + d * d - b * b) / (2 * a * d); const along = a * cosA, off = a * Math.sqrt(Math.max(0, 1 - cosA * cosA));
  const p = pole.clone().sub(n.clone().multiplyScalar(pole.dot(n))).normalize();
  const E = S.clone().addScaledVector(n, along).addScaledVector(p, off);
  aim(up, fore, E.clone().sub(S)); aim(fore, hand, target.clone().sub(wp(fore)));
}
const V = (x, y, z) => new THREE.Vector3(x, y, z);
// legs: left foot forward, right foot back, knees soft
aim(bone("LeftUpLeg"), bone("LeftLeg"), V(0.1, -1, 0.32)); aim(bone("LeftLeg"), bone("LeftFoot"), V(0.06, -1, 0.05));
aim(bone("RightUpLeg"), bone("RightLeg"), V(-0.12, -1, -0.2)); aim(bone("RightLeg"), bone("RightFoot"), V(-0.08, -1, -0.32));
// lean into the rifle, cheek down on the stock
for (const n of ["Spine", "Spine1", "Spine2"]) bone(n).rotateX(0.06);
bone("Head").rotateX(0.12);
model.updateMatrixWorld(true);
// hands are placed relative to the right shoulder: trigger hand under the cheek, support hand forward on the stock
const rs = wp(bone("RightArm")); const trigger = rs.clone().add(V(9, -5, 20)), grip = rs.clone().add(V(20, -3, 52));
reach("Right", trigger, V(-1, -0.6, -0.2)); reach("Left", grip, V(0.6, -1, -0.1));
// curl the fingers round the grip
for (const s of ["Left", "Right"]) for (const f of ["Index", "Middle", "Ring", "Pinky"]) for (const k of [1, 2, 3]) bone(`${s}Hand${f}${k}`).rotateZ(s === "Left" ? 0.9 : -0.9);
model.updateMatrixWorld(true);
const rHand = wp(bone("RightHand")), lHand = wp(bone("LeftHand")), eye = wp(bone("Head")).add(V(0, 8, 8));

// ---------- bake every skinned mesh into one static geometry ----------
const pos = [], nor = [], uv = [];
const v = new THREE.Vector3(), nv = new THREE.Vector3();
model.traverse((o) => {
  if (!o.isMesh) return; const g = o.geometry; const P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv;
  const nm = new THREE.Matrix3().getNormalMatrix(o.matrixWorld);
  for (let i = 0; i < P.count; i++) {
    v.fromBufferAttribute(P, i); if (o.isSkinnedMesh) o.applyBoneTransform(i, v); v.applyMatrix4(o.matrixWorld); // skinning returns mesh-local space
    pos.push(v.x, v.y, v.z);
    // normals: skin with the same bone blend (rotation only) by transforming a nearby point
    nv.fromBufferAttribute(N, i);
    if (o.isSkinnedMesh) { const tip = new THREE.Vector3().fromBufferAttribute(P, i).addScaledVector(nv, 0.5); o.applyBoneTransform(i, tip); tip.applyMatrix4(o.matrixWorld); nv.copy(tip.sub(v)); } else nv.applyMatrix3(nm);
    nv.normalize(); nor.push(nv.x, nv.y, nv.z);
    uv.push(U.getX(i), 1 - U.getY(i)); // glTF UVs have v down
  }
});
// face +X, feet on the ground, 1 unit tall
const rot = new THREE.Matrix4().makeRotationY(Math.PI / 2);
const box = new THREE.Box3(); for (let i = 0; i < pos.length; i += 3) box.expandByPoint(v.set(pos[i], pos[i + 1], pos[i + 2]).applyMatrix4(rot));
const c = box.getCenter(new THREE.Vector3()), H = box.max.y - box.min.y;
const place = (p) => p.applyMatrix4(rot).sub(V(c.x, box.min.y, c.z)).multiplyScalar(1 / H);
for (let i = 0; i < pos.length; i += 3) { place(v.set(pos[i], pos[i + 1], pos[i + 2])); pos[i] = v.x; pos[i + 1] = v.y; pos[i + 2] = v.z; nv.set(nor[i], nor[i + 1], nor[i + 2]).applyMatrix4(rot); nor[i] = nv.x; nor[i + 1] = nv.y; nor[i + 2] = nv.z; }
const pts = { rHand: place(rHand).toArray(), lHand: place(lHand).toArray(), eye: place(eye).toArray() };

// ---------- textures: embedded PNGs, shrunk to 1024 px JPEG ----------
const tmp = mkdtempSync(join(tmpdir(), "infantry-"));
const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]); const tex = {};
for (let at = buf.indexOf(sig); at >= 0; at = buf.indexOf(sig, at + 8)) {
  const end = buf.indexOf("IEND", at) + 8; const name = buf.subarray(Math.max(0, at - 400), at).toString("latin1").match(/[A-Za-z_]+\.png/g)?.pop() ?? "";
  const kind = /normal/i.test(name) ? "nor" : /base|color|diff/i.test(name) ? "base" : null; if (!kind || tex[kind]) continue;
  const src = join(tmp, `${kind}.png`), dst = join(tmp, `${kind}.jpg`); writeFileSync(src, buf.subarray(at, end));
  execFileSync("sips", ["-s", "format", "jpeg", "-s", "formatOptions", kind === "nor" ? "90" : "82", "-Z", "1024", src, "--out", dst], { stdio: "ignore" });
  tex[kind] = readFileSync(dst);
}
rmSync(tmp, { recursive: true, force: true });
if (!tex.base) throw new Error("no base colour texture found in the FBX");

// ---------- write the GLB ----------
const chunks = []; let off = 0; const views = [];
const addView = (data, target) => { const b = Buffer.from(data.buffer ?? data, data.byteOffset ?? 0, data.byteLength ?? data.length); const pad = (4 - (b.length % 4)) % 4; views.push({ buffer: 0, byteOffset: off, byteLength: b.length, ...(target ? { target } : {}) }); chunks.push(b, Buffer.alloc(pad)); off += b.length + pad; return views.length - 1; };
const P = new Float32Array(pos), N = new Float32Array(nor), UV = new Float32Array(uv);
const bb = new THREE.Box3().setFromArray(P);
const accessors = [
  { bufferView: addView(P, 34962), componentType: 5126, count: P.length / 3, type: "VEC3", min: bb.min.toArray(), max: bb.max.toArray() },
  { bufferView: addView(N, 34962), componentType: 5126, count: N.length / 3, type: "VEC3" },
  { bufferView: addView(UV, 34962), componentType: 5126, count: UV.length / 2, type: "VEC2" },
];
const images = [{ bufferView: addView(tex.base), mimeType: "image/jpeg" }]; if (tex.nor) images.push({ bufferView: addView(tex.nor), mimeType: "image/jpeg" });
const json = {
  asset: { version: "2.0", generator: "scripts/infantry-from-fbx.mjs", copyright: "Osamu Watanabe (licensed model; do not redistribute)" },
  scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name: "soldier", mesh: 0, extras: pts }],
  meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, material: 0 }] }],
  materials: [{ name: "soldier", pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: 0, roughnessFactor: 0.85 }, ...(tex.nor ? { normalTexture: { index: 1 } } : {}) }],
  samplers: [{ magFilter: 9729, minFilter: 9987 }], images, textures: images.map((_, i) => ({ source: i, sampler: 0 })),
  accessors, bufferViews: views, buffers: [{ byteLength: off }],
};
let js = Buffer.from(JSON.stringify(json)); js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 0x20)]);
const bin = Buffer.concat(chunks); const head = Buffer.alloc(12); head.writeUInt32LE(0x46546c67, 0); head.writeUInt32LE(2, 4); head.writeUInt32LE(12 + 8 + js.length + 8 + bin.length, 8);
const ch = (type, data) => { const h = Buffer.alloc(8); h.writeUInt32LE(data.length, 0); h.writeUInt32LE(type, 4); return Buffer.concat([h, data]); };
mkdirSync(out, { recursive: true });
const file = join(out, "soldier.glb"); writeFileSync(file, Buffer.concat([head, ch(0x4e4f534a, js), ch(0x004e4942, bin)]));
console.log(`wrote ${file}: ${(P.length / 3) | 0} vertices, ${(off / 1024) | 0} KB`, pts);
