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
There are **no third-party assets**. Every model, texture (canvas-drawn), sound (WebAudio synthesis) and effect is generated in code,
and the visual design is original. Runtime libraries (all MIT): three, @react-three/fiber, @react-three/postprocessing, postprocessing.

## Quality
`low` (default on phones/coarse pointers): no shadows, no post, 1× pixel ratio, ~600 particles.
`medium` (default on desktop): shadows, ~1.6k particles. `high`: adds bloom, vignette, filmic tone mapping, 3.6k particles.
Skip is always available (button, Esc, Space); the result card closes itself after a few seconds.
