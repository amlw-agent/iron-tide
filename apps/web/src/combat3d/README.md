# combat3d — 3D battle cinematics

Plays a resolved battle as a short movie. **The engine stays the source of truth**: the viewer only depicts the
per-round detail the engine already produced (`BattleReport.history` → `RoundDetail`, one `DieRoll` per unit with
`roll / need / hit / targetId`, plus the casualty list). Nothing here rolls dice or decides an outcome.

## Interface
- `<Combat3DHost game controllers />` (mounted once in `App.tsx`) watches `game.lastReport`, converts any newly fought rounds with
  `replayFromReport()` and shows them full screen. It pauses the bot loop while a scene is up (`busy.ts`).
  Battles are shown when a human controls the attacker or the defender. A drawer toggle ("Play 3D battle scenes") turns it off.
- three.js is lazy-loaded (`React.lazy`), so the base bundle does not grow.
- `demo3d.html` (`pnpm dev`, then `/demo3d.html?kind=land|sea|air|amphib|real&seed=7`) previews scenes without playing a game.
  In dev, `window.__c3dStep(seconds)` steps the clock deterministically (used for screenshots).

## Files
`replay.ts` engine report → beats · `stage.ts` director, units, projectiles, effects · `models.ts` procedural unit models ·
`world.ts` sky/terrain/ocean/scenery · `gfx.ts` particles, debris, decals · `dice.ts` 3D d10s · `sound.ts` WebAudio synth ·
`CombatCinematic.tsx` React shell (HUD, skip, 1×/2×/4×, sound, quality).

## Assets and licences
There are **no downloaded or third-party assets**. All of it is generated at runtime from code, so there is nothing to attribute:
- **Models** (`models_*.ts`, `mb.ts`): geometry built from primitives, lofts, lathes and extrusions, merged per material.
- **Textures** (`tex.ts`): original procedural PBR sets (albedo, normal, roughness/metalness) from tileable noise: painted and riveted metal with camouflage, chipped paint, rust and grime; uniform cloth; ground for each terrain; ocean ripples; deck planking; tank tracks. Resolution is 1024 (High), 512 (Medium), 256 (Low).
- **Lighting**: the procedural sky is baked into an environment map (PMREM) so paint and steel reflect it.
- **Sound** (`sound.ts`): WebAudio synthesis. **Emblems**: simple canvas shapes in faction colours (no real insignia).
- Runtime libraries (all MIT): three, @react-three/fiber, @react-three/postprocessing, postprocessing.

Poly Haven / ambientCG (CC0) were considered, but this build environment cannot reach them. If their hosts are allowed later, photo-scanned maps can be dropped in through `tex.ts` (each recipe returns `{ map, normalMap, orm }`); record the source and licence here when that happens.

## Quality
`low` (default on phones/coarse pointers): 256 px textures, no shadows, no environment map, no post, 1× pixel ratio, ~600 particles.
`medium` (default on desktop): 512 px textures, shadows, reflections, bloom + grade + vignette, ~1.6k particles.
`high`: 1024 px textures, depth of field, chromatic aberration, film grain, 3.6k particles.
Skip is always available (button, Esc, Space); the result card closes itself after a few seconds.

## Camera
`Stage.schedule()` stages each round as: an establishing wide shot, then a handful of featured exchanges (kills first, alternating sides, closer pairs preferred), each cut to a framed two-shot found by `Stage.plan()`: it tries both sides and several angles, pulls back until the shooter, target and their full bodies fit the safe area, and rejects spots that put another unit or the ground in the way. Impact on a kill pushes in on the casualty with a short slow-motion. Everything else in the round fires as background action around those scenes.
