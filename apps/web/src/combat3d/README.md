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
Geometry (all unit models, trees, rocks, ships) is original and procedural. **Surface textures use real CC0 scans from [Poly Haven](https://polyhaven.com)** (public domain); each asset, author and URL is listed in [`apps/web/public/tex/LICENSE.md`](../../public/tex/LICENSE.md). No trademarked or game-ripped assets are used.

- **Scans** (`public/tex/<id>/{diff,nor,arm}.jpg`, 1024 px, about 6 MB total, fetched only when a battle opens): ground for each biome (grass, forest floor, sand, snow, rock, mud), deck planking, tank track rubber. Painted metal and cloth blend a scan's grain, wear and normals into the procedural paint/camo/colour, so faction colours still work. `preloadScans(quality)` decodes them at 1024/512/256 px for High/Medium/Low; if a file fails to load, each recipe falls back to its procedural version.
- **Infantry** (`soldierModel.ts`): a licensed rigged WWII soldier by Osamu Watanabe (VN3 licence, credit preferred), posed in a rifle stance and baked to `public/models/infantry/soldier.glb` by `node scripts/infantry-from-fbx.mjs <model.fbx>`. He is paid art: the files live in the private `iron-tide-assets` repo (`pnpm assets:fetch` puts them in place) and are git-ignored here; without them, battles use the procedural soldiers. Every unit model faces +X.
- **Procedural** (`tex.ts`): camo, panels, rivets, water ripples, and the fallback for everything above.
- **Lighting**: the procedural sky is baked into an environment map (PMREM) so paint and steel reflect it.
- To add a scan: `python3 fetch` the `Diffuse`, `nor_gl` and `arm` maps from `api.polyhaven.com/files/<id>`, put them in `public/tex/<id>/`, add the id to `SCAN_IDS` in `tex.ts`, and list it in `LICENSE.md`.

## Quality
`low` (default on phones/coarse pointers): 256 px textures, no shadows, no environment map, no post, 1× pixel ratio, ~600 particles.
`medium` (default on desktop): 512 px textures, shadows, reflections, bloom + grade + vignette, ~1.6k particles.
`high`: 1024 px textures, depth of field, chromatic aberration, film grain, 3.6k particles.
Skip is always available (button, Esc, Space); the result card closes itself after a few seconds.

## Camera
`Stage.schedule()` stages each round as: an establishing wide shot, then a handful of featured exchanges (kills first, alternating sides, closer pairs preferred), each cut to a framed two-shot found by `Stage.plan()`: it tries both sides and several angles, pulls back until the shooter, target and their full bodies fit the safe area, and rejects spots that put another unit or the ground in the way. Impact on a kill pushes in on the casualty with a short slow-motion. Everything else in the round fires as background action around those scenes.

## Map piece sprites (same models as the battles)
`sprites.ts` + `sprites3d.html` re-skin every unit model (built by the same `buildModel()` the battles use) as one satin-plastic material in the owner's colour, render it with an orthographic camera, and crop it to a transparent PNG with a dark rim, facing right, 2x oversampled. Run `pnpm dev --port 5199` then `pnpm sprites` to regenerate `public/pieces/<power>_<type>.png` (powers J, B, G, A, R, plus N for neutral) and `public/pieces/manifest.json` (`w`,`h` in file pixels, `w1`,`h1` at 1x). Change a model and re-run; the map pieces follow.
