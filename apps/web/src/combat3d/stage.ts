// The Stage plays a Replay as a 3D movie. It never decides outcomes: every hit, miss and
// casualty comes from the engine's own roll log, the Stage only stages it.
import { biomeFor } from "./biomes";
import * as THREE from "three";
import { RULES, type UnitType } from "@game/engine";
import { Debris, Decals, Particles, QUALITY, Rings, clamp, glowTex, lerp, puffTex, rnd, type Quality } from "./gfx";
import { CHAR, accentOf, buildModel, disposeModels, type Model } from "./models";
import { buildWorld, type World } from "./world";
import { DiceHud } from "./dice";
import { sfx } from "./sound";
import type { Beat, Replay, RUnit, Side } from "./replay";

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const AIR = new Set<UnitType>(["fighter", "bomber"]);
const SEA = new Set<UnitType>(["submarine", "destroyer", "cruiser", "battleship", "carrier", "transport"]);

interface Unit {
  deferred?: () => void; ru: RUnit; model: Model; side: Side; alive: boolean; dmg: number; hp: number;
  pos: THREE.Vector3; yaw: number; home: THREE.Vector3;
  orbit?: { cx: number; cz: number; r: number; alt: number; w: number; a: number; dir: number };
  burn: number; smoke: number; fall?: { v: THREE.Vector3; spin: THREE.Vector3; t: number };
  sink?: { t: number; tilt: number; dur: number }; ragdoll?: { o: THREE.Object3D; v: THREE.Vector3; w: THREE.Vector3; done: boolean }[]; aim?: number; recoilT: number[];
  offshore?: boolean; bob: number;
}
interface Proj { style?: "tank" | "artillery" | "naval"; w?: number; col?: number; kind: "shell" | "tracer" | "bomb" | "torpedo" | "flak"; p: THREE.Vector3; v: THREE.Vector3; g: number; t: number; max: number; mesh?: THREE.Object3D; from: THREE.Vector3; to: THREE.Vector3; arc: number; side: Side; land: () => void; trail: number }
export interface StageCallbacks { onRound(n: number, total: number): void; onCounts(atk: number, def: number): void; onDone(): void; onBanner?(txt: string): void; onRoll?(b: Beat): void; onFire?(b: Beat): void; onDeath?(id: string): void }
type Ev = { t: number; fn: () => void };

export class Stage {
  scene: THREE.Scene; world: World; units = new Map<string, Unit>(); projs: Proj[] = []; later: Ev[] = []; pend = new Map<string, number>(); fired = 0; scheduled = 0; deaths = 0; timeline: Ev[] = []; cursor = 0; head = 0;
  fire!: Particles; smoke!: Particles; debris!: Debris; rings!: Rings; decals!: Decals; dice!: DiceHud; lights: THREE.PointLight[] = []; lightT: number[] = [];
  center = V(); S = 1; ts = 1; slow = 0; done = false; finished = false; trauma = 0; clock = 0; paused = false;
  cam = { pos: V(0, 40, 90), look: V(), tpos: V(0, 40, 90), tlook: V(), drift: V(), ease: 3, fov: 45, tfov: 45, follow: undefined as undefined | (() => THREE.Vector3) };
  private tracerMesh: THREE.Mesh; private shellGeo = new THREE.SphereGeometry(0.35, 8, 6); private shellMat = new THREE.MeshBasicMaterial({ color: 0xfff1c0 });
  private tracerGeo = new THREE.BoxGeometry(0.1, 0.1, 2); private tracerMats = { atk: new THREE.MeshBasicMaterial({ color: 0xffffff }), def: new THREE.MeshBasicMaterial({ color: 0xffffff }) }; private tc = new THREE.Color();
  private tracers: THREE.InstancedMesh; private tracerMax = 400; private roundEnd = 0;
  private disposeList: { dispose(): void }[] = []; private objs: THREE.Object3D[] = []; private rand: () => number;
  private lastCut = -9; private heroCount = 0; private total = 0;

  constructor(public replay: Replay, private renderer: THREE.WebGLRenderer, private camera: THREE.PerspectiveCamera, public quality: Quality, private colors: Record<string, string>, private allies: Record<string, boolean>, private cb: StageCallbacks, scene?: THREE.Scene) {
    this.scene = scene ?? new THREE.Scene();
    // the scene is built with the attackers in the west; when they really come from the east the whole world is mirrored (the camera follows)
    this.root = new THREE.Group(); this.mirror = replay.atkEast ? -1 : 1; this.root.scale.x = this.mirror; this.scene.add(this.root);
    const sea = replay.sea; this.S = sea ? 2.6 : 1;
    const coast = !sea && (replay.amphib || replay.terrain === "island");
    this.world = buildWorld(replay.seed, replay.terrain, sea, replay.amphib, quality, this.scene, renderer, biomeFor(replay.loc));
    void coast; this.root.add(this.world.group);
    const Q = QUALITY[quality];
    let a = replay.seed ^ 0x9e3779b9; this.rand = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    const glow = glowTex(); const puff = puffTex(); this.disposeList.push(glow, puff);
    this.fire = new Particles(Math.round(Q.particles * 0.6), glow, true); this.smoke = new Particles(Q.particles, puff, false);
    this.debris = new Debris(Math.round(Q.particles / 10), (x, z) => this.world.groundY(x, z)); this.rings = new Rings(10); this.decals = new Decals(60, (x, z) => this.world.groundY(x, z));
    this.root.add(this.fire.points, this.smoke.points, this.debris.mesh, this.rings.group, this.decals.group);
    for (let i = 0; i < Q.lights; i++) { const l = new THREE.PointLight(0xff9a40, 0, 120, 1.6); this.root.add(l); this.lights.push(l); this.lightT.push(0); }
    this.tracers = new THREE.InstancedMesh(this.tracerGeo, this.tracerMats.atk, this.tracerMax); this.tracers.frustumCulled = false; this.tracers.count = 0; this.root.add(this.tracers);
    this.tracerMesh = new THREE.Mesh(this.tracerGeo, this.tracerMats.atk); void this.tracerMesh;
    this.scene.add(camera); this.dice = new DiceHud(camera, glow);
    this.layout(); this.schedule();
    this.cb.onCounts(this.count("atk"), this.count("def"));
    this.cam.pos.copy(this.wideShot(0).pos); this.cam.look.copy(this.center);
  }

  count(side: Side) { let n = 0; for (const u of this.units.values()) if (u.side === side && u.alive && !u.offshore) n++; return n; }

  // ---------- layout ----------
  private layout() {
    const r = this.replay, sea = r.sea, S = this.S; const sides: Record<Side, RUnit[]> = { atk: [], def: [] };
    for (const u of r.units) sides[u.side].push(u);
    const gap = sea ? 120 : 34;
    const colorOf = (o: string) => accentOf(this.colors[o] ?? "#999999");
    const place = (side: Side) => {
      const sgn = side === "atk" ? -1 : 1; const list = sides[side];
      const rows: RUnit[][] = [[], [], [], []]; // front, mid, rear, air
      for (const u of list) {
        const t = u.type;
        if (AIR.has(t)) rows[3]!.push(u);
        else if (sea) rows[t === "carrier" || t === "transport" ? 2 : t === "battleship" || t === "cruiser" ? 1 : 0]!.push(u);
        else rows[t === "infantry" || t === "tank" ? 0 : t === "artillery" || t === "aa_gun" || t === "mobile_aa_gun" ? 1 : 2]!.push(u);
      }
      const spacing = sea ? 40 : 10.5, rowGap = sea ? 34 : 11;
      let rowX = gap / 2;
      let airN = 0;
      rows.slice(0, 3).forEach((row) => {
        if (!row.length) return;
        const cols = sea ? 5 : 7; const n = row.length;
        row.forEach((ru, i) => {
          const sub = Math.floor(i / cols), c = i % cols, inRow = Math.min(cols, n - sub * cols);
          const z = (c - (inRow - 1) / 2) * spacing + (sub % 2 ? spacing * 0.5 : 0);
          const x = sgn * (rowX + sub * rowGap * 0.9 + (c % 2) * (sea ? 6 : 2.5));
          this.addUnit(ru, V(x, 0, z), side, colorOf(ru.owner), false);
        });
        rowX += (Math.ceil(n / cols) * 0.9 + 0.6) * rowGap;
      });
      rows[3]!.forEach((ru) => {
        const orbitR = (sea ? 120 : 52) + (airN % 3) * (sea ? 30 : 14); const alt = (sea ? 60 : 28) + (airN % 4) * (sea ? 10 : 5) + (ru.type === "bomber" ? 6 : 0);
        const a0 = (airN / Math.max(1, rows[3]!.length)) * Math.PI * 2;
        const u = this.addUnit(ru, V(0, alt, 0), side, colorOf(ru.owner), true);
        u.orbit = { cx: sgn * gap * 0.15, cz: 0, r: orbitR, alt, w: (sea ? 0.18 : 0.42) * (ru.type === "bomber" ? 0.8 : 1), a: a0, dir: airN % 2 ? 1 : -1 }; airN++;
      });
    };
    place("atk"); place("def");
    // bombarding ships supporting a landing sit offshore on the attacker's side
    if (!sea) {
      // the landing's transports lie moored just off the beach: scenery only, never targeted or counted
      if (this.replay.amphib) {
        const owner = this.replay.attackerOwner; const accent = accentOf(this.colors[owner] ?? "#999999"); const al = !!this.allies[owner];
        // landing craft beached on the shoreline, bow ramps down, with infantry storming off them at the start
        [-30, 1, 31].forEach((z, i) => {
          const cx = -64 - (i % 2) * 2.5, craft = buildModel("landing_craft", accent, al, owner, this.quality);
          craft.group.position.set(cx, -0.45, z); craft.group.rotation.y = (i - 1) * 0.05; this.root.add(craft.group); this.decor.push({ model: craft, y: -0.45, bob: i * 2.1 });
          for (let j = 0; j < 5; j++) {
            const man = buildModel("infantry", accent, al, owner, this.quality); const x0 = cx - 4.5 + (j % 3) * 1.6, zz = z + ((j * 7) % 5 - 2) * 0.55;
            man.group.position.set(x0, -0.2, zz); this.root.add(man.group);
            this.decor.push({ model: man, y: 0, bob: 0, run: { x0, z: zz, t0: 0.3 + j * 0.45 + i * 0.25, dist: 15 + (j % 3) * 2.5 } });
          }
        });
      }
      let k = 0; for (const u of this.units.values()) if (u.side === "atk" && SEA.has(u.ru.type)) { u.offshore = true; u.home.set(-(165 + k * 9), 0, (k % 2 ? 1 : -1) * (26 + 26 * Math.floor(k / 2))); u.pos.copy(u.home); u.model.group.position.copy(u.home); k++; }
    }
    this.center.set(0, sea ? 0 : 2, 0);
    for (const u of this.units.values()) this.syncUnit(u, 0);
  }
  private addUnit(ru: RUnit, home: THREE.Vector3, side: Side, accent: number, air: boolean) {
    const model = buildModel(ru.type, accent, !!this.allies[ru.owner], ru.owner, this.quality);
    const gy = SEA.has(ru.type) ? (ru.type === "submarine" ? -1.6 : -0.8) : this.world.groundY(home.x, home.z);
    if (!air) home.y = gy;
    const u: Unit = { ru, model, side, alive: true, dmg: ru.dmg, hp: 0, pos: home.clone(), yaw: side === "atk" ? 0 : Math.PI, home, burn: 0, smoke: 0, recoilT: model.recoil.map(() => 0), bob: Math.random() * 6 };
    model.group.position.copy(home); model.group.rotation.y = u.yaw; this.root.add(model.group); this.units.set(ru.id, u);
    model.group.traverse((o) => { if ((o as THREE.Mesh).isMesh) { (o as THREE.Mesh).castShadow = QUALITY[this.quality].shadows; (o as THREE.Mesh).receiveShadow = QUALITY[this.quality].shadows; } });
    if (ru.dmg > 0) u.smoke = 0.4;
    return u;
  }
  private syncUnit(u: Unit, dt: number) {
    const g = u.model.group;
    if (u.orbit && u.alive) {
      const o = u.orbit; o.a += o.w * o.dir * dt; const x = o.cx + Math.cos(o.a) * o.r * 1.25, z = o.cz + Math.sin(o.a) * o.r * 0.8;
      const nx = o.cx + Math.cos(o.a + 0.01 * o.dir) * o.r * 1.25, nz = o.cz + Math.sin(o.a + 0.01 * o.dir) * o.r * 0.8;
      u.pos.set(x, o.alt + Math.sin(o.a * 3 + u.bob) * 1.2, z);
      const dc = u.pos.distanceTo(this.camera.position); if (!this.focusIds.has(u.ru.id) && dc < 38 * this.S) { u.pos.y += (38 * this.S - dc) * 1.2 + 8; } // never let a bystander aircraft fly through the lens
      g.position.copy(u.pos);
      const yaw = Math.atan2(-(nz - z), nx - x); g.rotation.set(0, yaw, -0.35 * o.dir, "YXZ"); u.yaw = yaw;
    }
    if (u.model.props && !u.fall) for (const p of u.model.props) p.rotation.x += dt * 45;
    if (SEA.has(u.ru.type) && u.alive && !u.sink) { u.bob += dt; g.position.y = u.home.y + Math.sin(u.bob * 0.9) * 0.35; g.rotation.z = Math.sin(u.bob * 0.7) * 0.025; g.rotation.x = Math.sin(u.bob * 0.55 + 1) * 0.02; u.pos.copy(g.position); }
  }

  // ---------- scheduling ----------
  private schedule() {
    const rounds = this.replay.rounds; this.total = rounds.filter((r) => r.round > 0).length;
    let t = 1.6; const rr = this.replay;
    const add = (at: number, fn: () => void) => this.timeline.push({ t: at, fn });
    add(0.05, () => { this.setShot(this.wideShot(0)); this.cb.onBanner?.(`${rr.name}`); });
    let rn = 0;
    rounds.forEach((rd) => {
      const ri = rd.round > 0 ? rn++ : 0, pace = 1 + Math.min(1.4, 0.35 * ri);
      const beats = rd.beats; if (!beats.length) return;
      this.scheduled += beats.filter((x) => x.targetId).length;
      for (const b of beats) this.pend.set(b.shooterId, (this.pend.get(b.shooterId) ?? 0) + 1); // fire is simultaneous: a unit that dies this round still shoots first
      // 1. establishing wide shot while the round's volleys begin
      add(t, () => { if (rd.round > 0) this.cb.onRound(rd.round, this.total); this.dice.clear(); this.setShot(this.wideShot(ri + (rd.round ? 0 : 1))); this.ts = 1; });
      t += 1.5 / pace;
      // 2. pick the exchanges worth a close look: kills first, then hits, alternating sides so both are seen
      const maxF = rd.round === 0 ? 3 : clamp(Math.round(6 - ri * 1.3), 2, 6);
      const score = (b: Beat) => (b.hit ? 2 : 0) + (b.destroyed ? 4 : 0) + (["tank", "battleship", "cruiser", "carrier", "bomber", "fighter", "submarine"].includes(b.targetType) ? 1 : 0) + this.rand() * 1.5 - this.pairDist(b) / (35 * this.S);
      const ranked = [...beats].filter((b) => b.targetId).sort((x, y) => score(y) - score(x));
      const feat: Beat[] = []; const want = { atk: Math.ceil(maxF / 2), def: Math.ceil(maxF / 2) };
      for (const b of ranked) { if (feat.length >= maxF) break; if (want[b.shooterSide] > 0) { feat.push(b); want[b.shooterSide]--; } }
      for (const b of ranked) { if (feat.length >= maxF) break; if (!feat.includes(b)) feat.push(b); }
      feat.sort((x, y) => beats.indexOf(x) - beats.indexOf(y));
      const bg = beats.filter((b) => !feat.includes(b));
      // 3. play each featured exchange as its own framed scene; background fire rattles on around them
      const t0 = t; let tc = t;
      const slots = feat.map((b) => ((b.hit && b.destroyed ? 3.9 : b.hit ? 2.8 : 2.2) + (["bombard"].includes(b.kind) ? 0.6 : 0)) / pace);
      const total = slots.reduce((a, c) => a + c, 0) || 1.5;
      bg.forEach((b, i) => { const tf = t0 + 0.4 + ((i + this.rand() * 0.8) / Math.max(1, bg.length)) * Math.max(1.2, total - 0.4); add(tf - 0.5, () => this.rollDie(b)); add(tf, () => this.fireBeat(b, false)); });
      feat.forEach((b, i) => {
        add(tc, () => this.frameBeat(b));
        add(tc + 0.15, () => this.rollDie(b));
        add(tc + 0.95 / pace, () => this.fireBeat(b, true));
        tc += slots[i]!;
      });
      t = Math.max(tc, t0 + 1.5) + 0.3;
      add(t, () => this.setShot(this.wideShot(ri + 2))); t += 1.4 / pace;
    });
    add(t + 0.2, () => { this.setShot(this.wideShot(rounds.length + 1)); this.cb.onBanner?.(""); });
    add(t + 2.6, () => { this.done = true; this.cb.onDone(); });
    this.timeline.sort((a, b) => a.t - b.t);
  }

  // ---------- camera ----------
  private wideShot(i: number) {
    const sea = this.replay.sea, S = this.S, k = i % 3, sgn = (this.replay.seed >> 4) & 1 ? 1 : -1;
    const ang = [0.6, -0.55, 0.15][k]! * sgn, d = (sea ? 62 : 92) * S, h = (sea ? [30, 20, 44][k]! : [38, 26, 52][k]!) * S;
    return { pos: V(Math.sin(ang) * d * 0.8, h, Math.cos(ang) * d), look: V(0, 4 * S, 0), drift: V(sgn * -2.2 * S, 0.4, -1.2 * S), fov: 42, ease: 2.2 };
  }
  private setShot(s: { pos: THREE.Vector3; look: THREE.Vector3; drift?: THREE.Vector3; fov?: number; ease?: number; follow?: () => THREE.Vector3 }, snap = true) {
    this.cam.tpos.copy(s.pos); this.cam.tlook.copy(s.look); this.cam.drift.copy(s.drift ?? V()); this.cam.tfov = s.fov ?? 45; this.cam.ease = s.ease ?? 3; this.cam.follow = s.follow;
    if (snap) { this.cam.pos.copy(s.pos); this.cam.look.copy(s.look); this.cam.fov = this.cam.tfov; }
    this.lastCutT = this.clock;
  }
  private lastCutT = 0;
  private root: THREE.Group; private mirror = 1;
  /** World position of an object, in the unmirrored coordinates the staging logic works in. */
  private lw(o: THREE.Object3D) { return this.root.worldToLocal(o.getWorldPosition(V())); }
  private decor: { model: Model; y: number; bob: number; run?: { x0: number; z: number; t0: number; dist: number } }[] = [];
  private updateCamera(dt: number) {
    const c = this.cam; c.tpos.addScaledVector(c.drift, dt);
    if (c.follow) c.tlook.copy(c.follow());
    const k = 1 - Math.exp(-c.ease * dt);
    c.pos.lerp(c.tpos, k); c.look.lerp(c.tlook, 1 - Math.exp(-c.ease * 1.8 * dt)); c.fov = lerp(c.fov, c.tfov, k);
    const tr = this.trauma ** 2; const t = this.clock * 22;
    const off = V(Math.sin(t * 1.3) * tr * 1.2, Math.sin(t * 1.7 + 2) * tr * 0.9, Math.sin(t * 1.1 + 5) * tr * 1.2);
    const hand = V(Math.sin(this.clock * 0.7) * 0.18, Math.sin(this.clock * 0.9 + 1) * 0.12, 0).multiplyScalar(this.S);
    this.camera.position.copy(c.pos).add(off).add(hand);
    // keep the camera out of the ground
    const gy = this.world.groundY(this.camera.position.x, this.camera.position.z); if (this.camera.position.y < Math.max(gy, 0) + 2.2) this.camera.position.y = Math.max(gy, 0) + 2.2;
    this.camera.position.x *= this.mirror; this.camera.lookAt(c.look.x * this.mirror, c.look.y, c.look.z); this.camera.fov = c.fov; this.camera.updateProjectionMatrix();
    this.trauma = Math.max(0, this.trauma - dt * 1.5);
    this.dice.setView(this.camera.aspect, c.fov);
  }
  focusIds = new Set<string>();
  private tmpCam = new THREE.PerspectiveCamera(40, 1.6, 0.5, 3000); private lastSide = 1;
  /** Frame the shooter and target together, from a side that nothing blocks, as close as still shows both. */
  private plan(A: THREE.Vector3, B: THREE.Vector3, preferHigh = false) {
    const S = this.S; const M = A.clone().lerp(B, 0.5); const dir = B.clone().sub(A).setY(0); const D = dir.length() || 1; dir.normalize(); if (D < 0.5) dir.set(1, 0, 0);
    const perp = V(-dir.z, 0, dir.x); const cam = this.tmpCam; cam.fov = 40; cam.aspect = this.camera.aspect || 1.6; cam.updateProjectionMatrix();
    const others = [...this.units.values()].filter((u) => u.alive && !u.offshore && u.pos.distanceTo(A) > 1 && u.pos.distanceTo(B) > 1);
    const ra = (this.nearestUnit(A)?.model.radius ?? 3) * 0.8, rb = (this.nearestUnit(B)?.model.radius ?? 3) * 0.8;
    const around = (p: THREE.Vector3, r: number) => [V(r, 0, 0), V(-r, 0, 0), V(0, 0, r), V(0, 0, -r), V(0, r * 0.5, 0), V(0, -r * 0.4, 0)].map((o) => p.clone().add(o));
    const pts = [A, B, ...around(A, ra), ...around(B, rb)];
    let best: { pos: THREE.Vector3; score: number; look: THREE.Vector3 } | null = null;
    const look = M.clone(); look.y = Math.max(look.y, 2.2 * S) ;
    for (const sgn of [1, -1]) for (const back of [-0.55, -0.2, 0.25]) for (const el of preferHigh ? [0.42, 0.62] : [0.16, 0.3, 0.5]) {
      const hd = perp.clone().multiplyScalar(sgn).addScaledVector(dir, back).normalize();
      let k = Math.max(16 * S, D * 0.55), fits = false, pos = V();
      for (let i = 0; i < 26; i++, k *= 1.13) {
        pos.copy(M).addScaledVector(hd, k); pos.y = M.y + k * el + 2 * S;
        const gy = this.world.groundY(pos.x, pos.z); if (pos.y < Math.max(gy, 0) + 2.6) pos.y = Math.max(gy, 0) + 2.6;
        cam.position.copy(pos); cam.lookAt(look); cam.updateMatrixWorld(); cam.matrixWorldInverse.copy(cam.matrixWorld).invert();
        fits = pts.every((p) => { const q = p.clone().project(cam); return q.z < 1 && Math.abs(q.x) < 0.8 && q.y > -0.5 && q.y < 0.62; });
        if (fits) break;
      }
      if (!fits) continue;
      let score = k / S + (sgn === this.lastSide ? 3 : 0) + Math.abs(back) * 6;
      for (const u of others) { const c = u.pos.clone().add(V(0, u.model.height * 0.5, 0)); for (const e of [A, B, M]) { const seg = e.clone().sub(pos); const L = seg.length(); seg.normalize(); const tt = clamp(c.clone().sub(pos).dot(seg), 0, L); const d = pos.clone().addScaledVector(seg, tt).distanceTo(c); if (d < u.model.radius * 0.8 + 1 && tt < L - 2) score += 30; } if (u.pos.distanceTo(pos) < u.model.radius + 3 * S) score += 80; }
      if (!best || score < best.score) best = { pos: pos.clone(), score, look: look.clone() };
    }
    const pos = best?.pos ?? M.clone().add(V(0, 40 * S, 70 * S));
    return { pos, look: best?.look ?? look, drift: look.clone().sub(pos).normalize().multiplyScalar(1.3 * S), fov: 40, ease: 6 };
  }
  private pairDist(b: Beat) { const a = this.units.get(b.shooterId), c = this.units.get(b.targetId); return a && c ? a.pos.distanceTo(c.pos) : 99; }
  private nearestUnit(p: THREE.Vector3) { let best: Unit | undefined, bd = 1e9; for (const u of this.units.values()) { const d = u.pos.distanceTo(p); if (d < bd) { bd = d; best = u; } } return best; }
  private unitFocus(u: Unit) { return u.pos.clone().add(V(0, u.model.height * 0.5, 0)); }
  /** Cut to a framed two-shot of an exchange: who fires, and what they fire at. */
  private frameBeat(b: Beat) {
    const sh = this.units.get(b.shooterId), tg = this.units.get(b.targetId); if (!sh || !tg) return;
    this.focusIds = new Set([sh.ru.id, tg.ru.id]); const s = this.plan(this.unitFocus(sh), this.unitFocus(tg), AIR.has(sh.ru.type) || AIR.has(tg.ru.type));
    this.lastSide = Math.sign(s.pos.clone().sub(sh.pos).cross(tg.pos.clone().sub(sh.pos)).y) || 1; this.setShot(s, true); this.ts = 1;
  }
  /** After a kill: ease in toward the casualty so the loss is unmistakable. */
  private pushIn(tg: Unit) {
    const f = this.unitFocus(tg); const c = this.cam; const d = c.tpos.clone().sub(f); const L = d.length(); const want = Math.max(18 * this.S, L * 0.55);
    c.tpos.copy(f).addScaledVector(d.normalize(), want); const gy = this.world.groundY(c.tpos.x, c.tpos.z); c.tpos.y = Math.max(c.tpos.y, Math.max(gy, 0) + 3);
    c.tlook.copy(f); c.ease = 1.6; c.tfov = 36; c.drift.set(0, 0, 0); c.follow = undefined;
  }

  // ---------- effects ----------
  private flash(p: THREE.Vector3, intensity: number, life = 0.25) {
    if (!this.lights.length) return; let k = 0; for (let i = 1; i < this.lights.length; i++) if (this.lightT[i]! < this.lightT[k]!) k = i;
    this.lights[k]!.position.copy(p); this.lights[k]!.intensity = intensity; this.lightT[k] = life; (this.lights[k] as any)._max = life; (this.lights[k] as any)._i = intensity;
  }
  private muzzleFlash(u: Unit, m: THREE.Object3D, big: number) {
    const p = this.lw(m); const f = this.fire, s = this.smoke;
    f.emit(p.x, p.y, p.z, 0, 0, 0, 0.09, 4 * big, 1, 0xfff2b0, 0xff9a30, 1);
    for (let i = 0; i < 6 * big; i++) f.emit(p.x, p.y, p.z, rnd(-14, 14), rnd(-4, 10), rnd(-14, 14), rnd(0.1, 0.25), 1 * big, 0.2, 0xffd070, 0xff5010, 0.9);
    if (big > 1.5) for (let i = 0; i < 4; i++) s.emit(p.x, p.y, p.z, rnd(-3, 3), rnd(0.5, 3), rnd(-3, 3), rnd(1.2, 2.2), 2.5 * big, 7 * big, 0xcfcac0, 0x9a968e, 0.5);
    this.flash(p, 14 * big, 0.12);
    void u;
  }
  private explode(p: THREE.Vector3, size: number, kind: "ground" | "water" | "air" | "ship" = "ground", hero = false) {
    const f = this.fire, s = this.smoke; const x = p.x, y = p.y, z = p.z;
    sfx.boom(size, this.camera.position.distanceTo(p) / this.S);
    if (kind === "water") {
      for (let i = 0; i < 18 * size; i++) { const a = rnd(0, 6.28), v = rnd(2, 9) * size; s.emit(x, y, z, Math.cos(a) * v * 0.5, rnd(8, 24) * size, Math.sin(a) * v * 0.5, rnd(1.2, 2.2), 2.5 * size, 7 * size, 0xdff4ff, 0x9fc4d8, 0.75, 14, 0.4); }
      f.emit(x, y + 1, z, 0, 0, 0, 0.18, 9 * size, 2, 0xffffff, 0xaad8ff, 0.8);
      this.rings.add(x, y, z, 14 * size, 1.4, 0xbfe6ff); this.rings.add(x, y, z, 8 * size, 0.9, 0xffffff);
      this.trauma = Math.min(1, this.trauma + 0.12 * size); return;
    }
    // fireball core + flame
    f.emit(x, y + 1, z, 0, 0, 0, 0.22, 16 * size, 4, 0xffffff, 0xffc060, 1);
    const n = Math.round(16 * size);
    for (let i = 0; i < n; i++) { const a = rnd(0, 6.28), e = rnd(0.2, 1), v = rnd(2, 10) * size; f.emit(x, y + 0.5, z, Math.cos(a) * v * e, rnd(2, 12) * size, Math.sin(a) * v * e, rnd(0.35, 0.9), rnd(4, 8) * size, 1.5, 0xffd060, 0xe02a00, 0.95, 0, 1.5); }
    for (let i = 0; i < 12 * size; i++) f.emit(x, y + 0.5, z, rnd(-24, 24) * size * 0.6, rnd(6, 30) * size * 0.6, rnd(-24, 24) * size * 0.6, rnd(0.4, 1.0), 0.7, 0.15, 0xffe39a, 0xff6a20, 1, 30, 0.2);
    for (let i = 0; i < 9 * size; i++) { const a = rnd(0, 6.28); s.emit(x, y + 1, z, Math.cos(a) * rnd(1, 4) * size, rnd(3, 9) * size, Math.sin(a) * rnd(1, 4) * size, rnd(2.2, 4.2), 3.5 * size, 11 * size, kind === "ground" ? 0x6b5a45 : 0x2a2724, 0x7d7a74, 0.62, -1.2, 0.6); }
    if (kind !== "air") {
      for (let i = 0; i < 14 * size; i++) { const a = rnd(0, 6.28), v = rnd(7, 15) * size; s.emit(x, y + 0.4, z, Math.cos(a) * v, rnd(0.2, 1.6), Math.sin(a) * v, rnd(1.3, 2.4), 3 * size, 8.5 * size, 0x8a7355, 0x9a8a70, 0.5, 0, 2.2); }
      this.rings.add(x, y, z, 16 * size, 0.7, 0xffd9a0); this.decals.add(x + rnd(-0.5, 0.5), z + rnd(-0.5, 0.5), 5 * size);
      this.debris.burst(x, y + 1, z, Math.round(7 * size), 13 * size, 0.55);
    } else this.debris.burst(x, y, z, Math.round(5 * size), 10 * size, 0.5);
    this.flash(V(x, y + 3, z), 90 * size, 0.38);
    this.trauma = Math.min(1, this.trauma + (hero ? 0.55 : 0.2) * Math.min(1.6, size) * clamp(70 * this.S / Math.max(8, this.camera.position.distanceTo(p)), 0.15, 1));
  }
  private burnEmit(u: Unit, dt: number) {
    if (u.burn <= 0 && u.smoke <= 0) return; const p = u.pos; const h = u.model.height * 0.9;
    const rate = (u.burn > 0 ? 28 : 9) * (this.quality === "low" ? 0.5 : 1); const n = Math.floor(rate * dt + Math.random());
    for (let i = 0; i < n; i++) {
      const jx = rnd(-1, 1) * u.model.radius * 0.35, jz = rnd(-1, 1) * u.model.radius * 0.3;
      if (u.burn > 0 && Math.random() < 0.5) this.fire.emit(p.x + jx, p.y + h * 0.5, p.z + jz, rnd(-0.6, 0.6), rnd(3, 6), rnd(-0.6, 0.6), rnd(0.35, 0.7), rnd(3, 5) * (u.model.radius / 4), 0.5, 0xffb040, 0xd02800, 0.85);
      this.smoke.emit(p.x + jx, p.y + h, p.z + jz, rnd(-0.5, 0.5) + 1.2, rnd(3, 6), rnd(-0.5, 0.5), rnd(3, 5.5), rnd(2.5, 4) * (u.model.radius / 4), rnd(9, 15) * (u.model.radius / 4), u.burn > 0 ? 0x1e1c1a : 0x66625c, 0x8c8882, u.burn > 0 ? 0.7 : 0.4, -0.5, 0.2);
    }
  }
  private aimAt(u: Unit, target: THREE.Vector3, instant = false) {
    const g = u.model.group; const dx = target.x - u.pos.x, dz = target.z - u.pos.z; const world = Math.atan2(-dz, dx);
    if (u.model.turrets) for (const t of u.model.turrets) t.rotation.y = world - g.rotation.y;
    else if (u.model.turret && !AIR.has(u.ru.type)) u.model.turret.rotation.y = world - g.rotation.y;
    else if (u.ru.type === "infantry") { g.rotation.y = world; u.yaw = world; }
    void instant;
  }

  // ---------- projectiles ----------
  private spawn(kind: Proj["kind"], from: THREE.Vector3, to: THREE.Vector3, time: number, arc: number, side: Side, land: () => void, opt: { style?: Proj["style"]; w?: number; col?: number } = {}) {
    const p: Proj = { kind, p: from.clone(), v: V(), g: 0, t: 0, max: time, from: from.clone(), to: to.clone(), arc, side, land, trail: 0, ...opt };
    if (kind === "shell") {
      // tank rounds are thin glowing penetrators, field guns throw a dark brass shell, naval guns a long heavy one
      const st = opt.style ?? "tank"; const r = st === "naval" ? 0.5 : st === "artillery" ? 0.32 : 0.16, len = st === "naval" ? 2.2 : st === "artillery" ? 1.5 : 1.0;
      const m = new THREE.Mesh(new THREE.CapsuleGeometry(r, len, 4, 8).rotateX(Math.PI / 2), st === "tank" ? new THREE.MeshBasicMaterial({ color: 0xffe0a0 }) : new THREE.MeshStandardMaterial({ color: st === "naval" ? 0x2c2f33 : 0x8a6a30, metalness: 0.8, roughness: 0.35, emissive: 0x401800 }));
      this.root.add(m); p.mesh = m;
    } else if (kind === "bomb") {
      // finned aerial bomb: teardrop body, cruciform tail
      const g = new THREE.Group(); const body = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 1.3, 4, 10).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x3a3f33, metalness: 0.5, roughness: 0.5 })); g.add(body);
      for (let i = 0; i < 2; i++) { const f = new THREE.Mesh(new THREE.BoxGeometry(i ? 1.1 : 0.05, i ? 0.05 : 1.1, 0.7), new THREE.MeshStandardMaterial({ color: 0x23262a })); f.position.z = -1.0; g.add(f); }
      this.root.add(g); p.mesh = g;
    } else if (kind === "torpedo") {
      // long steel fish with a red warhead band, running just under the surface
      const g = new THREE.Group(); const hull = new THREE.Mesh(new THREE.CapsuleGeometry(0.4, 4.2, 4, 10).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x6b7378, metalness: 0.8, roughness: 0.35 })); g.add(hull);
      const band = new THREE.Mesh(new THREE.CylinderGeometry(0.41, 0.41, 0.4, 10).rotateX(Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0xb02a1e })); band.position.z = 1.4; g.add(band);
      for (let i = 0; i < 2; i++) { const f = new THREE.Mesh(new THREE.BoxGeometry(i ? 1.0 : 0.05, i ? 0.05 : 1.0, 0.5), new THREE.MeshStandardMaterial({ color: 0x23262a })); f.position.z = -2.3; g.add(f); }
      this.root.add(g); p.mesh = g;
    }
    this.projs.push(p);
  }
  private updateProjs(dt: number) {
    let ti = 0; const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), sc = V(1, 1, 1), up = V(0, 1, 1);
    for (let i = this.projs.length - 1; i >= 0; i--) {
      const p = this.projs[i]!; p.t += dt; const k = clamp(p.t / p.max, 0, 1); const prev = p.p.clone();
      p.p.lerpVectors(p.from, p.to, p.kind === "bomb" ? k * k * 0.4 + k * 0.6 : k);
      if (p.kind === "bomb") { p.p.y = lerp(p.from.y, p.to.y, k * k); } else if (p.kind === "torpedo") { p.p.y = -0.15; } else p.p.y += Math.sin(k * Math.PI) * p.arc;
      const dir = p.p.clone().sub(prev); const l = dir.length(); if (l > 1e-4) dir.divideScalar(l);
      if (p.mesh) { p.mesh.position.copy(p.p); if (l > 1e-4) p.mesh.lookAt(p.p.clone().add(dir)); if (p.kind === "shell" && p.style === "tank") p.mesh.scale.set(1, 1, 1 + Math.min(3, l / Math.max(dt, 0.001) / 80)); }
      if (p.kind === "shell" && p.style === "tank") { this.fire.emit(p.p.x, p.p.y, p.p.z, 0, 0, 0, 0.1, 0.9, 0.12, 0xffe6a8, 0xff8a30, 0.9); }
      else if (p.kind === "shell" || p.kind === "flak") { this.fire.emit(p.p.x, p.p.y, p.p.z, 0, 0, 0, 0.18, 1.7, 0.2, 0xffb050, 0xff4010, 0.9); this.smoke.emit(p.p.x, p.p.y, p.p.z, rnd(-0.3, 0.3), rnd(0, 0.4), rnd(-0.3, 0.3), 0.9, 0.9, 2.6, 0xd0ccc4, 0xa09c94, 0.28); }
      if (p.kind === "bomb") this.smoke.emit(p.p.x, p.p.y, p.p.z, 0, 0, 0, 0.7, 0.8, 2, 0xbfbab0, 0x9a968e, 0.2);
      if (p.kind === "torpedo") { this.smoke.emit(p.p.x, 0.3, p.p.z, rnd(-0.4, 0.4), 0.5, rnd(-0.4, 0.4), 1.8, 1.2, 3.2, 0xe8f6ff, 0xb0d4e6, 0.5); this.fire.emit(p.p.x, 0.2, p.p.z, 0, 0, 0, 0.15, 1.1, 0.5, 0xbfe9ff, 0x80c0ff, 0.7); }
      if (p.kind === "tracer") { // instanced streak
        if (ti < this.tracerMax) { q.setFromUnitVectors(V(0, 0, 1), dir.lengthSq() ? dir : V(0, 0, 1)); const w = p.w ?? 1; sc.set(w, w, 1 + Math.min(2.5, l * 0.5)); m4.compose(p.p, q, sc); this.tracers.setColorAt(ti, this.tc.setHex(p.col ?? 0xffd45a)); this.tracers.setMatrixAt(ti++, m4); }
      }
      if (k >= 1) { if (p.mesh) { this.scene.remove(p.mesh); p.mesh.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } }); } this.projs.splice(i, 1); p.land(); }
    }
    this.tracers.count = ti; this.tracers.instanceMatrix.needsUpdate = true; if (this.tracers.instanceColor) this.tracers.instanceColor.needsUpdate = true; void up;
  }

  // ---------- firing a beat ----------
  /** The die for a beat appears in 3D and on the battle board at the same instant. */
  private rollDie(b: Beat) { this.dice.roll(b.shooterSide, b.roll, b.need, b.hit, 0); this.cb.onRoll?.(b); }
  private fireBeat(b: Beat, hero: boolean) {
    this.cb.onFire?.(b);
    const sh = this.units.get(b.shooterId), tg = this.units.get(b.targetId);
    this.fired++;
    const left = (this.pend.get(b.shooterId) ?? 1) - 1; this.pend.set(b.shooterId, left);
    if (left <= 0 && sh?.deferred) { const k = sh.deferred; sh.deferred = undefined; this.later.push({ t: this.head + 1.1, fn: k }); } // its return fire has gone out: now it dies
    if (!sh || !tg) return;
    // dice resolve instantly in the scene (they already rolled); the shot follows
    if (!sh.alive && !(b.kind === "aa")) { if (!sh.fall && !sh.sink) return; }
    const kind = this.volleyKind(sh, tg, b);
    const S = this.S, tp = () => tg.pos.clone().add(V(0, tg.model.height * 0.5, 0));
    const muz = (sh.model.muzzles && sh.model.muzzles.length ? sh.model.muzzles[Math.floor(this.rand() * sh.model.muzzles.length)]! : sh.model.muzzle);
    const target = tp(); this.aimAt(sh, target);
    const doLand = (hitPos: THREE.Vector3, size: number, landKind: "ground" | "water" | "air" | "ship") => {
      if (b.hit) { this.onHit(b, tg, hitPos, size, landKind, hero && b.destroyed); if (hero && b.destroyed) this.later.push({ t: this.head + 0.12, fn: () => this.pushIn(tg) }); }
      else this.onMiss(b, tg, hitPos, landKind);
    };
    const water = this.replay.sea || SEA.has(tg.ru.type);
    const flight = (spd: number, min = 0.35, max = 2.4) => clamp(sh.pos.distanceTo(target) / (spd * (this.S > 1 ? 1.8 : 1)), min, max);
    const missOff = () => V(rnd(-1, 1), 0, rnd(-1, 1)).normalize().multiplyScalar(rnd(7, 16) * (S > 1 ? 2.2 : 1));
    const land = (kindL: "ground" | "water" | "air" | "ship") => {
      if (b.hit) return target.clone();
      const o = missOff(); const q = target.clone().add(o); q.y = kindL === "air" ? target.y + rnd(2, 5) : (water ? 0 : this.world.groundY(q.x, q.z)); return q;
    };
    if (kind === "shell") {
      const big = ["battleship", "cruiser"].includes(sh.ru.type) ? 2.2 : sh.ru.type === "destroyer" ? 1.3 : sh.ru.type === "artillery" ? 1.6 : 1.4;
      this.muzzleFlash(sh, muz, big); sfx.cannon(big, this.camera.position.distanceTo(sh.pos) / S);
      this.kick(sh, 0, 1.2 * (big > 2 ? 1.5 : 1));
      const to = land(water ? "ship" : "ground"); const t = flight(sh.ru.type === "artillery" ? 70 : sh.ru.type === "tank" ? 120 : 95);
      const arc = sh.ru.type === "artillery" ? sh.pos.distanceTo(to) * 0.35 : sh.ru.type === "tank" ? 1.5 : sh.pos.distanceTo(to) * 0.12;
      const from = this.lw(muz); if (!b.hit) to.y = water ? 0 : to.y;
      this.spawn("shell", from, b.hit ? target : to, t, arc, b.shooterSide, () => doLand(b.hit ? target : to, sizeOf(tg.ru.type), water ? (tg.ru.type === "submarine" ? "water" : "ship") : "ground"), { style: sh.ru.type === "tank" ? "tank" : sh.ru.type === "artillery" ? "artillery" : "naval" });
      if (hero && b.hit && b.destroyed) this.heroImpact(t);
    } else if (kind === "tracerBurst" || kind === "aaBurst") {
      const aa = kind === "aaBurst"; const n = aa ? 9 : sh.ru.type === "infantry" ? 7 : 8; const from = this.lw(muz);
      sfx.rattle(aa ? 1.2 : 0.6, this.camera.position.distanceTo(sh.pos) / S);
      const end = land(AIR.has(tg.ru.type) ? "air" : "ground");
      for (let i = 0; i < n; i++) {
        const dly = i * (aa ? 0.07 : 0.09); const spread = V(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(aa ? 2.2 : 1.6);
        this.later.push({ t: this.head + dly, fn: () => { const f0 = this.lw(muz); this.muzzleFlash(sh, muz, aa ? 1 : 0.5); const to = (b.hit ? target : end).clone().add(spread); this.spawn("tracer", f0, to, clamp(f0.distanceTo(to) / 150, 0.12, 0.9), 0, b.shooterSide, () => { if (!b.hit) { this.puffDirt(to, water); return; } if (i === n - 1) doLand(target, sizeOf(tg.ru.type), AIR.has(tg.ru.type) ? "air" : water ? "ship" : "ground"); else this.sparks(to); }, aa ? { w: 1.7, col: 0xff5a30 } : { w: 0.6, col: 0xffe27a }); } });
      }
      void from;
      if (aa) this.later.push({ t: this.head + 0.5, fn: () => { const bp = (b.hit ? target : end); for (let i = 0; i < 3; i++) { const q = bp.clone().add(V(rnd(-3, 3), rnd(-2, 3), rnd(-3, 3))); this.smoke.emit(q.x, q.y, q.z, 0, 1, 0, 2.2, 3, 9, 0x2a2927, 0x6a6862, 0.8); this.fire.emit(q.x, q.y, q.z, 0, 0, 0, 0.14, 7, 1, 0xfff0b0, 0xffa040, 0.9); } } });
    } else if (kind === "strafe") {
      const from = sh.pos.clone(); sfx.rattle(1.4, this.camera.position.distanceTo(sh.pos) / S);
      const end = land("ground"); const n = 14;
      for (let i = 0; i < n; i++) this.later.push({ t: this.head + i * 0.035, fn: () => { const f0 = sh.pos.clone().add(V(0, -1, i % 2 ? 4 : -4)); const to = (b.hit ? target : end).clone().add(V(rnd(-3, 3), 0, rnd(-3, 3))); this.fire.emit(f0.x, f0.y, f0.z, 0, 0, 0, 0.06, 3, 0.5, 0xfff0a0, 0xff9a40, 1); this.spawn("tracer", f0, to, clamp(f0.distanceTo(to) / 170, 0.15, 1), 0, b.shooterSide, () => { if (i === n - 1) doLand(target, sizeOf(tg.ru.type), water ? "ship" : "ground"); else this.puffDirt(to, water); }, { w: 1.1, col: 0xfff3b0 }); } });
      void from;
    } else if (kind === "bomb") {
      const from = sh.pos.clone().add(V(0, -2, 0)); const to = land(water ? "ship" : "ground"); const t = clamp((from.y - to.y) / 20 + 0.5, 1.0, 2.6);
      sfx.whistle(); this.spawn("bomb", from, b.hit ? target : to, t, 0, b.shooterSide, () => doLand(b.hit ? target : to, sizeOf(tg.ru.type) * 1.15, water ? "ship" : "ground"));
      if (hero && b.hit && b.destroyed) this.heroImpact(t);
    } else if (kind === "torpedo") {
      const from = this.lw(muz); from.y = -1; const to = b.hit ? V(tg.pos.x, -1, tg.pos.z) : land("water").setY(-1); sfx.cannon(0.6, 20);
      const dist = from.distanceTo(to); const t = clamp(dist / 30, 1.4, 5.5);
      this.spawn("torpedo", from, to, t, 0, b.shooterSide, () => doLand(V(to.x, 0.5, to.z), sizeOf(tg.ru.type) * 1.1, "water"));
      if (hero && b.hit && b.destroyed) this.heroImpact(t);
    }
  }
  private volleyKind(sh: Unit, tg: Unit, b: Beat): "shell" | "tracerBurst" | "aaBurst" | "strafe" | "bomb" | "torpedo" {
    const t = sh.ru.type, ta = AIR.has(tg.ru.type);
    if (t === "aa_gun" || t === "mobile_aa_gun" || b.kind === "aa") return "aaBurst";
    if (t === "submarine") return ta ? "aaBurst" : "torpedo";
    if (t === "fighter") return "strafe";
    if (t === "bomber") return "bomb";
    if (ta) return "aaBurst";
    if (t === "infantry") return "tracerBurst";
    if (t === "carrier" || t === "transport") return "aaBurst";
    return "shell";
  }
  private kick(u: Unit, i: number, amount: number) { u.recoilT = u.recoilT.map(() => amount); void i; }
  private heroImpact(flight: number) { this.later.push({ t: this.head + Math.max(0.1, flight - 0.35), fn: () => { this.slow = 1.3; } }); }
  private puffDirt(p: THREE.Vector3, water: boolean) { const y = water ? 0 : this.world.groundY(p.x, p.z); if (p.y > y + 5) return; for (let i = 0; i < 3; i++) this.smoke.emit(p.x, y + 0.3, p.z, rnd(-1.2, 1.2), rnd(1, 3), rnd(-1.2, 1.2), 0.9, 0.9, 2.8, water ? 0xe8f6ff : 0x8a7355, water ? 0xcfe8f4 : 0x9a8a70, 0.6, 3); }
  private sparks(p: THREE.Vector3) { for (let i = 0; i < 4; i++) this.fire.emit(p.x, p.y, p.z, rnd(-5, 5), rnd(1, 6), rnd(-5, 5), 0.25, 0.5, 0.1, 0xffe9a0, 0xff7020, 1, 20); }

  private onMiss(b: Beat, tg: Unit, p: THREE.Vector3, kind: "ground" | "water" | "air" | "ship") {
    const air = AIR.has(tg.ru.type);
    if (air) { for (let i = 0; i < 3; i++) this.smoke.emit(p.x + rnd(-3, 3), p.y + rnd(-1, 2), p.z + rnd(-3, 3), 0, 0.5, 0, 2.2, 3, 9, 0x2a2927, 0x6a6862, 0.8); this.fire.emit(p.x, p.y, p.z, 0, 0, 0, 0.14, 8, 1, 0xfff0b0, 0xffa040, 0.9); return; }
    const water = this.replay.sea || kind === "water" || SEA.has(tg.ru.type); const q = p.clone(); q.y = water ? 0 : this.world.groundY(q.x, q.z);
    this.explode(q, water ? 0.85 : 0.65, water ? "water" : "ground");
  }
  private onHit(b: Beat, tg: Unit, p: THREE.Vector3, size: number, kind: "ground" | "water" | "air" | "ship", hero: boolean) {
    if (!tg.alive) { this.explode(p, size * 0.6, kind === "air" ? "air" : "ground"); return; }
    const t = tg.ru.type; const sea = SEA.has(t);
    if (b.destroyed) {
      this.destroy(tg, p, hero);
    } else {
      // survives: two-hit units show damage
      tg.dmg += 1; tg.smoke = 1; this.explode(p, size * 0.8, AIR.has(t) ? "air" : sea ? (t === "submarine" ? "water" : "ship") : "ground", hero);
    }
  }
  private destroy(u: Unit, p: THREE.Vector3, hero: boolean) {
    if ((this.pend.get(u.ru.id) ?? 0) > 0 && !u.deferred) { u.deferred = () => this.destroy(u, u.pos.clone().add(V(0, u.model.height * 0.5, 0)), hero); u.smoke = 1; this.explode(p, sizeOf(u.ru.type) * 0.8, AIR.has(u.ru.type) ? "air" : SEA.has(u.ru.type) ? "ship" : "ground", false); return; }
    u.alive = false; this.deaths++; this.cb.onDeath?.(u.ru.id); const t = u.ru.type; const size = sizeOf(t); this.cb.onCounts(this.count("atk"), this.count("def"));
    if (!hero) this.trauma = Math.min(1, this.trauma + 0.15);
    if (AIR.has(t)) {
      this.explode(u.pos.clone(), 1.2, "air", hero); u.fall = { v: V(rnd(-6, 6), 2, rnd(-6, 6)).add(V(Math.cos(u.yaw), 0, -Math.sin(u.yaw)).multiplyScalar(22)), spin: V(rnd(2, 4) * (Math.random() < 0.5 ? -1 : 1), rnd(-1, 1), rnd(-2, 2)), t: 0 }; u.burn = 1; return;
    }
    if (t === "infantry") {
      this.explode(p, 0.9, "ground", hero); u.ragdoll = (u.model.soldiers ?? []).map((o) => ({ o, v: V(rnd(-5, 5), rnd(8, 14), rnd(-5, 5)), w: V(rnd(-6, 6), rnd(-3, 3), rnd(-6, 6)), done: false })); this.fire.emit(p.x, p.y + 1, p.z, 0, 0, 0, 0.2, 10, 3, 0xffffff, 0xff9040, 1); return;
    }
    if (SEA.has(t)) {
      const big = t === "battleship" || t === "carrier" ? 2.4 : t === "cruiser" || t === "transport" ? 1.9 : t === "destroyer" ? 1.5 : 1.3;
      this.explode(p.clone().setY(u.pos.y + 3), big, t === "submarine" ? "water" : "ship", hero);
      const dur = t === "submarine" ? 3.2 : 8 + big * 1.5; u.sink = { t: 0, tilt: (Math.random() < 0.5 ? -1 : 1) * (0.3 + Math.random() * 0.35), dur }; u.burn = t === "submarine" ? 0 : 1;
      if (t !== "submarine") for (let i = 0; i < 4; i++) this.later.push({ t: this.head + 0.35 + i * 0.5 + rnd(0, 0.3), fn: () => { const q = u.pos.clone().add(V(rnd(-1, 1) * u.model.radius * 0.7, u.model.height, rnd(-1, 1) * 3)); this.explode(q, rnd(0.7, 1.3), "ship"); } });
      return;
    }
    // tanks, guns
    this.explode(p, size * 1.25, "ground", hero); u.burn = 1;
    u.model.group.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh && !m.userData.keep) m.material = CHAR; });
    if (t === "tank" && u.model.turret) {
      const tur = u.model.turret; const wp = this.lw(tur); u.model.group.remove(tur); tur.position.copy(wp); tur.rotation.set(0, tur.rotation.y + u.model.group.rotation.y, 0); this.root.add(tur);
      u.ragdoll = [{ o: tur, v: V(rnd(-4, 4), rnd(16, 22), rnd(-4, 4)), w: V(rnd(-3, 3), rnd(-2, 2), rnd(-3, 3)), done: false }];
    }
  }

  // ---------- per-frame ----------
  update(rawDt: number, speed: number, force = false) {
    if ((this.paused && !force) || this.finished) return;
    // slow-motion window on hero impacts (measured in real time)
    if (this.slow > 0) { this.slow -= rawDt; this.ts = lerp(this.ts, 0.22, 1 - Math.exp(-14 * rawDt)); } else this.ts = lerp(this.ts, 1, 1 - Math.exp(-5 * rawDt));
    const dt = Math.min(0.05, rawDt) * speed * this.ts; this.head += dt; this.clock += rawDt;
    while (this.cursor < this.timeline.length && this.timeline[this.cursor]!.t <= this.head) this.timeline[this.cursor++]!.fn();
    for (let i = this.later.length - 1; i >= 0; i--) if (this.later[i]!.t <= this.head) { const e = this.later.splice(i, 1)[0]!; e.fn(); }
    this.world.update(this.clock, this.center);
    for (const u of this.units.values()) { this.syncUnit(u, dt); this.stepUnit(u, dt); this.burnEmit(u, dt); }
    for (const d of this.decor) {
      const g = d.model.group;
      if (d.run) { const r = d.run, k = clamp((this.clock - r.t0) * 3.1, 0, r.dist), x = r.x0 + k; const moving = k > 0 && k < r.dist; g.position.set(x, Math.max(this.world.groundY(x, r.z), x < -57 ? -0.55 : -9) + (moving ? Math.abs(Math.sin(this.clock * 9 + r.z)) * 0.12 : 0), r.z); g.rotation.set(0, 0, moving ? -0.12 : 0); continue; }
      d.bob += dt; g.position.y = d.y + Math.sin(d.bob * 0.9) * 0.12; g.rotation.z = Math.sin(d.bob * 0.7) * 0.01;
    }
    this.updateProjs(dt);
    this.fire.update(dt); this.smoke.update(dt); this.debris.update(dt); this.rings.update(dt);
    for (let i = 0; i < this.lights.length; i++) { const l = this.lights[i]!; if (this.lightT[i]! > 0) { this.lightT[i]! -= dt; const k = Math.max(0, this.lightT[i]! / ((l as any)._max || 1)); l.intensity = ((l as any)._i || 0) * k * k; if (this.lightT[i]! <= 0) l.intensity = 0; } }
    this.updateCamera(rawDt * Math.max(0.35, speed * Math.max(this.ts, 0.35)));
    this.dice.update(rawDt * Math.max(0.5, Math.min(speed, 2)));
    // distant glow in the sky from the fight: keep a slow ambient smoke plume
    if (Math.random() < dt * 6) this.smoke.emit(this.center.x + rnd(-50, 50) * this.S, 0, this.center.z + rnd(-60, -20) * this.S, 1.5, rnd(4, 7), 0, rnd(5, 8), 6, 26, 0x2a2826, 0x777570, 0.18, -0.3, 0.1);
  }
  private stepUnit(u: Unit, dt: number) {
    const g = u.model.group;
    u.model.recoil.forEach((r, i) => { const t = u.recoilT[i] ?? 0; if (t > 0) { const k = Math.min(1, t); r.position.x = (r.userData.x0 ??= r.position.x) - k * 0.7 * 1; u.recoilT[i] = Math.max(0, t - dt * 5); } else if (r.userData.x0 !== undefined) r.position.x = r.userData.x0; });
    if (u.fall) { const f = u.fall; f.t += dt; f.v.y -= 28 * dt; g.position.addScaledVector(f.v, dt); g.rotation.x += f.spin.x * dt; g.rotation.y += f.spin.y * dt * 0.3; g.rotation.z += f.spin.z * dt * 0.2; u.pos.copy(g.position);
      if (Math.random() < 0.8) this.smoke.emit(u.pos.x, u.pos.y, u.pos.z, 0, 1, 0, 2.5, 3, 9, 0x141312, 0x5a5854, 0.85);
      const gy = SEA.has(u.ru.type) || this.replay.sea ? 0 : this.world.groundY(u.pos.x, u.pos.z);
      if (u.pos.y <= gy + 1.5) { const water = this.replay.sea || gy < 0; this.explode(V(u.pos.x, Math.max(gy, 0), u.pos.z), water ? 1.2 : 1.7, water ? "water" : "ground"); g.visible = !water; u.fall = undefined; u.burn = water ? 0 : 1; u.smoke = 0; if (!water) { g.position.y = gy + 0.8; g.rotation.set(0, g.rotation.y, 0.2); g.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) m.material = CHAR; }); } } }
    if (u.sink) { const s = u.sink; s.t += dt; const k = clamp(s.t / s.dur, 0, 1); g.position.y = u.home.y - (k * k * (u.model.height + 6)); g.rotation.z = s.tilt * Math.min(1, k * 2.4); g.rotation.x = Math.sin(k * 3) * 0.05; u.pos.copy(g.position);
      if (k < 0.9 && Math.random() < dt * 8) this.smoke.emit(u.pos.x + rnd(-6, 6), 0.2, u.pos.z + rnd(-4, 4), rnd(-1, 1), 3, rnd(-1, 1), 1.6, 2.5, 6, 0xeaf6ff, 0xc0dcea, 0.55);
      if (k >= 1) { g.visible = false; u.burn = 0; u.smoke = 0; u.sink = undefined; } }
    if (u.ragdoll) for (const r of u.ragdoll) { if (r.done) continue; r.v.y -= 28 * dt; r.o.position.addScaledVector(r.v, dt); r.o.rotation.x += r.w.x * dt; r.o.rotation.z += r.w.z * dt;
      const base = r.o.parent === g ? g.position.y : 0; const gy = this.world.groundY((r.o.parent === g ? g.position.x + r.o.position.x : r.o.position.x), (r.o.parent === g ? g.position.z + r.o.position.z : r.o.position.z)); const yy = r.o.parent === g ? g.position.y + r.o.position.y : r.o.position.y; void base;
      if (r.v.y < 0 && yy <= gy + 0.4) { r.done = true; if (r.o.parent === g) { r.o.position.y = 0.1; r.o.rotation.x = Math.PI / 2; r.o.rotation.z = rnd(-0.3, 0.3); } else { r.o.position.y = gy + 0.6; r.o.rotation.x = 0; r.o.rotation.z = rnd(-0.3, 0.3); } this.puffDirt(V(r.o.position.x, gy, r.o.position.z), false); } }
  }

  skip() { if (this.finished) return; this.finished = true; this.cb.onDone(); }
  setQualityRender() { /* quality changes rebuild the stage */ }
  dispose() {
    this.finished = true; this.world.dispose(); this.dice.dispose();
    for (const u of this.units.values()) this.scene.remove(u.model.group);
    for (const d of this.decor) this.root.remove(d.model.group);
    for (const o of [this.fire.points, this.smoke.points, this.debris.mesh, this.rings.group, this.decals.group, this.tracers, ...this.lights, this.camera]) this.scene.remove(o);
    this.fire.dispose(); this.smoke.dispose(); this.tracerGeo.dispose(); this.shellGeo.dispose(); this.shellMat.dispose();
    for (const d of this.disposeList) d.dispose(); disposeModels(); for (const o of this.objs) this.scene.remove(o);
    this.scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { m.geometry?.dispose(); } });
  }
}
function sizeOf(t: UnitType) { switch (t) { case "infantry": return 0.8; case "tank": case "artillery": case "aa_gun": case "mobile_aa_gun": return 1.1; case "fighter": return 1.0; case "bomber": return 1.2; case "submarine": case "destroyer": return 1.3; default: return 1.7; } }
void RULES;
