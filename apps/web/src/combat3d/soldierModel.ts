// Licensed infantry model (Osamu Watanabe, rigged WWII US soldier), posed in a rifle stance and baked to a static mesh
// by scripts/infantry-from-fbx.mjs. The GLB is paid art: it lives in the private iron-tide-assets repo (pnpm assets:fetch)
// and is git-ignored here, so when the file is
// missing the battles keep the procedural soldiers. The GLB faces +X, the battle's forward, with its feet at the origin.
import * as THREE from "three";
import { Parts, solid } from "./mb";

let src: { mesh: THREE.Mesh; rHand: THREE.Vector3; lHand: THREE.Vector3 } | null = null; let load: Promise<void> | null = null;

export function preloadSoldier(): Promise<void> {
  load ||= import("three/addons/loaders/GLTFLoader.js").then(async ({ GLTFLoader }) => {
    try {
      const gltf = await new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}models/infantry/soldier.glb`);
      let mesh: THREE.Mesh | null = null; gltf.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh && !mesh) mesh = o as THREE.Mesh; });
      if (!mesh) return; const m = mesh as THREE.Mesh; const ex = (m.userData ?? {}) as { rHand?: number[]; lHand?: number[] };
      const mat = m.material as THREE.MeshStandardMaterial; mat.envMapIntensity = 0.5;
      src = { mesh: m, rHand: new THREE.Vector3(...(ex.rHand ?? [0.06, 0.73, 0.03])), lHand: new THREE.Vector3(...(ex.lHand ?? [0.16, 0.76, -0.07])) };
    } catch { /* procedural fallback */ }
  });
  return load;
}

// One US-uniform model for every power, tinted into its albedo: US olive, UK tan, German field grey,
// Russian brown, Japanese mustard. The same sRGB values are in the iOS ModelLibrary.
const UNIFORM: Record<string, [number, number, number]> = { A: [0.82, 0.95, 0.76], B: [1, 0.98, 0.9], G: [0.64, 0.76, 0.95], R: [1, 0.76, 0.56], J: [1, 0.93, 0.56] };
const dressed = new Map<string, THREE.Material>();
function uniform(owner: string): THREE.Material {
  const t = UNIFORM[owner]; if (!t) return src!.mesh.material as THREE.Material;
  let m = dressed.get(owner); if (!m) { const c = (src!.mesh.material as THREE.MeshStandardMaterial).clone(); c.color.multiply(new THREE.Color().setRGB(t[0], t[1], t[2], THREE.SRGBColorSpace)); m = c; dressed.set(owner, m); }
  return m;
}
/** One licensed soldier, `height` world units tall, facing +X, with an M1 rifle in his hands; null until loaded. */
export function realSoldier(height: number, owner = "A"): THREE.Group | null {
  if (!src) return null;
  const g = new THREE.Group(); const body = new THREE.Mesh(src.mesh.geometry, uniform(owner)); body.scale.setScalar(height); g.add(body);
  // rifle along the line from the trigger hand through the support hand, stock back past the shoulder
  const r = src.rHand.clone().multiplyScalar(height), l = src.lHand.clone().multiplyScalar(height); const dir = l.clone().sub(r).normalize();
  const k = height / 2.6, wood = solid(0x5a3c22, 0.6, 0.05), steel = solid(0x26292c, 0.4, 0.7);
  const P = new Parts(0.6);
  P.box(0.07 * k, 0.12 * k, 0.5 * k, wood, 0, -0.03 * k, -0.18 * k, 0.02); // stock + grip
  P.box(0.05 * k, 0.06 * k, 0.62 * k, wood, 0, 0, 0.38 * k, 0.015); // fore-end
  P.box(0.055 * k, 0.07 * k, 0.16 * k, steel, 0, 0.03 * k, 0.12 * k, 0.01); // receiver
  P.cyl(0.016 * k, 0.016 * k, 0.5 * k, steel, 0, 0.02 * k, 0.88 * k, Math.PI / 2, 0, 0, 6); // barrel
  const rifle = P.build(); rifle.position.copy(r); rifle.quaternion.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir); g.add(rifle);
  g.userData.muzzle = r.clone().addScaledVector(dir, 1.13 * k);
  return g;
}
