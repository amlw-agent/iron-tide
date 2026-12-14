# battle2d: top-down 2D battle board

The default battle view. A resolved battle (`Replay` from `combat3d/replay.ts`, itself built from the engine's per-round report) becomes a
plain-data `Scene2D` in `scene2d.ts`; the engine stays the source of truth and nothing here decides an outcome.

- `scene2d.ts`: **all art direction and choreography**. Terrain primitives (ground, features, frame, compass pointing to where the attackers came from),
  unit layout (attackers on the side the real map says, by lane: front line, support, air; ships off the coast for bombardment),
  keyframed unit paths, timed shots (tracer, shell, torpedo, bomb, flak), dice events and banners. Deterministic from the replay seed.
- `draw2d.ts`: canvas painter, a pure function of `(scene, t)`.
- `Battle2D.tsx`: playback shell (HUD cards, dice chips, 1x/2x/4x, skip, result card).
- `view.ts`: the "Battle view" setting (`2d` default, `3d` = the original cinematic in `../combat3d`, untouched).
- iOS: `bridge.ts` ships the same `Scene2D` JSON; `Battle2DView.swift` paints it with the same rules as `draw2d.ts`.

## Terrain
`packages/design/biomes.json`: `regions` maps each region to a biome (cosmetic, as before) and `mats` gives each biome its mat: ground colours, vegetation
colour, tree kind and density, rocks, contour hills, and a style (fields, dunes, grass, drifts, woods, island, contour). `sea` holds the water palette.
Sea zones draw open water; amphibious battles draw the landing beach; a land battle with ships in it draws the sea strip behind the attackers.

## Preview
`pnpm dev`, then `/demo2d.html?kind=land|sea|air|amphib|real|navy&seed=7&loc=<region id>&east=1`. In dev `window.__b2dSeek(seconds)` paints a moment.

## Changing the look
Edit `scene2d.ts` (what is drawn and when) and keep `draw2d.ts` and `Battle2DView.swift` in step for any new primitive or effect kind. New colours or
densities belong in `biomes.json`.
