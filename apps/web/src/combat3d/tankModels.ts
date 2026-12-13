// Scanned WWII tanks (CC0, MetaWorldOS WWII Tank Pack), decimated to ~30-40k triangles with 1024 px WebP textures.
// Loaded lazily with the battle's scans; if a file is missing every tank falls back to the procedural model.
import * as THREE from "three";
import type { Model } from "./mb";

const FILES: Record<string, string[]> = { A: ["sherman"], B: ["sherman"], G: ["panzer-iv", "tiger-1"], R: ["t-34"] };
const cache = new Map<string, THREE.Object3D>(); let load: Promise<void> | null = null;
const LENGTH = 6.9; // world units, matches the procedural tank

export function preloadTanks(): Promise<void> {
  load ||= import("three/addons/loaders/GLTFLoader.js").then(async ({ GLTFLoader }) => {
    const loader = new GLTFLoader(); const names = [...new Set(Object.values(FILES).flat())];
    await Promise.all(names.map(async (n) => {
      try {
        const gltf = await loader.loadAsync(`${import.meta.env.BASE_URL}models/tanks/${n}.glb`);
        const root = gltf.scene; root.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(root); const size = box.getSize(new THREE.Vector3()), c = box.getCenter(new THREE.Vector3());
        const alongX = size.x >= size.z; const len = alongX ? size.x : size.z;
        // verified by eye per model: the bbox side is unreliable along z, so z-axis models are turned the other way
        const front = alongX ? (box.max.x - c.x > c.x - box.min.x ? 1 : -1) : (box.max.z - c.z > c.z - box.min.z ? 1 : -1);
        const pivot = new THREE.Group(); root.position.set(-c.x, -box.min.y, -c.z); pivot.add(root);
        pivot.rotation.y = alongX ? (front > 0 ? 0 : Math.PI) : front > 0 ? -Math.PI / 2 : Math.PI / 2;
        const s = LENGTH / len; const outer = new THREE.Group(); outer.add(pivot); outer.scale.setScalar(s);
        outer.userData = { height: size.y * s, front: len * s / 2 };
        root.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.castShadow = true; m.receiveShadow = true; const sm = m.material as THREE.MeshStandardMaterial; sm.envMapIntensity = 0.6; sm.roughness = Math.max(sm.roughness, 0.6); } });
        cache.set(n, outer);
      } catch { /* procedural fallback */ }
    }));
  });
  return load;
}

/** A scanned tank for this owner, or null while loading / for powers without one (Japan, neutral). */
export function realTank(owner: string): Model | null {
  const list = (FILES[owner] ?? []).filter((n) => cache.has(n)); if (!list.length) return null;
  const src = cache.get(list[Math.floor(Math.random() * list.length)]!)!; const h = src.userData.height as number, front = src.userData.front as number;
  const group = new THREE.Group(); group.add(src.clone()); const muzzle = new THREE.Object3D(); muzzle.position.set(front, h * 0.62, 0); group.add(muzzle);
  return { group, recoil: [], muzzle, height: h, radius: 3.8 };
}
