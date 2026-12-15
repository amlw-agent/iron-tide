# battle2d: isometric 2D battle board

The default battle view. A resolved battle (`Replay` from `combat3d/replay.ts`, itself built from the engine's per-round report) becomes a
plain-data `Scene2D` in `scene2d.ts`; the engine stays the source of truth and nothing here decides an outcome.

The look is **pre-rendered**: terrain backdrops and unit sprites are baked once through one fixed isometric camera (`ISO` in `scene2d.ts`), committed
under `public/battle2d`, and drawn as flat pictures. No 3D runs during a battle.

- `scene2d.ts`: choreography. Gameplay layout lives on a flat 1600 x 900 plane (attackers west, defenders east, ships in the sea strip off the coast,
  land units never within `ISO.coastX + 20`), then `project()` puts every position on the picture. The scene names its backdrop (`bg`).
  Keyframed paths, timed shots (tracer, shell, torpedo, bomb, flak), dice events, banners. Deterministic from the replay seed.
- `draw2d.ts`: canvas painter, a pure function of `(scene, t)`: backdrop, shadows, sprites (y-sorted), shots, smoke.
- `Battle2D.tsx`: playback shell (HUD cards, dice chips, 1x/2x/4x, skip, result card).
- `view.ts`: the "Battle view" setting (`2d` default, `3d` = the original cinematic in `../combat3d`, untouched).
- iOS: `bridge.ts` ships the same `Scene2D` JSON; `Battle2DView.swift` paints it with the same rules as `draw2d.ts`. `pnpm ios:assets` copies the art
  into the bundle as flat `b2d_*` files (an Xcode project regenerate, `cd apps/ios && xcodegen`, picks up new files).

## Art
`public/battle2d/bg/<biome>.jpg` (inland), `<biome>_coast.jpg` (water west of a sandy shore, for landings and ships off the coast) and `sea.jpg`;
`public/battle2d/sprites/<owner>_<type>_<r|l>.webp` at 2x with anchors in `sprites.json`. Biomes come from `packages/design/biomes.json`
(`regions`). Re-bake after changing models or the camera: `cd apps/web && npx vite --port 5188 &` then `node scripts/bake-battle2d.mjs [bg|sprites|all] [--only=name]`
(`bake.ts` renders; it uses the free procedural models, never licensed art). Then `pnpm ios:assets`.

## Preview
`pnpm dev`, then `/demo2d.html?kind=land|sea|air|amphib|real|navy&seed=7&loc=<region id>`. In dev `window.__b2dSeek(seconds)` paints a moment.

## Changing the look
Art: edit `bake.ts` and re-bake. Motion and effects: edit `scene2d.ts` and keep `draw2d.ts` and `Battle2DView.swift` in step.
