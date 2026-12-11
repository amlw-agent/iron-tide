// Dev-only turntable for inspecting unit models: /gallery3d.html?unit=tank&az=35&el=14&d=16&q=high&mood=1
import * as THREE from "three";
import type { UnitType } from "@game/engine";
import { buildModel } from "./models";
import { buildWorld } from "./world";
import { preloadScans } from "./tex";
import type { Quality } from "./gfx";

const q = new URLSearchParams(location.search); const unit = (q.get("unit") ?? "tank") as UnitType; const quality = (q.get("q") ?? "high") as Quality;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); renderer.setSize(innerWidth, innerHeight); renderer.shadowMap.enabled = true; renderer.toneMapping = THREE.ACESFilmicToneMapping; document.body.appendChild(renderer.domElement);
void preloadScans(quality).then(() => {
const scene = new THREE.Scene(); const sea = ["destroyer", "cruiser", "battleship", "carrier", "transport", "submarine"].includes(unit);
const world = buildWorld(+(q.get("mood") ?? 1) * 8 + 5, sea ? "sea" : (q.get("terrain") ?? "plains"), sea, false, quality, scene, renderer);
const m = buildModel(unit, 0xb63b3b, true, q.get("owner") ?? "R", quality); m.group.position.y = sea ? (unit === "submarine" ? -1 : -0.8) : (unit === "fighter" || unit === "bomber" ? 6 : world.groundY(0, 0)); scene.add(m.group);
if (m.turret && q.get("aim")) m.turret.rotation.y = +q.get("aim")!;
const camera = new THREE.PerspectiveCamera(+(q.get("fov") ?? 40), innerWidth / innerHeight, 0.3, 3000);
const az = (+(q.get("az") ?? 35) * Math.PI) / 180, el = (+(q.get("el") ?? 14) * Math.PI) / 180, d = +(q.get("d") ?? 16);
const c = new THREE.Vector3(0, m.height * 0.45 + m.group.position.y, 0);
camera.position.set(Math.cos(az) * Math.cos(el) * d, c.y + Math.sin(el) * d, Math.sin(az) * Math.cos(el) * d); camera.lookAt(c);
world.update(1, c); renderer.render(scene, camera); (window as any).__ready = true;
});
