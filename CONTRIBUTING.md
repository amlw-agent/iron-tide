# Working on Iron Tide

Setup: `pnpm install`. Web dev server: `pnpm dev:web`. Everything below is explained in [docs/PARITY.md](docs/PARITY.md).

## Where does my change go?

| Change | Goes in | Then |
| --- | --- | --- |
| Rule or mechanic | `packages/engine` | add or update an engine test; if outcomes change intentionally, `pnpm scenarios:record`; `pnpm ios:assets` |
| Colour, font, radius | `packages/design/tokens.json` | `pnpm tokens` |
| Unit art, map, 3D models | the web sources | `pnpm ios:assets` regenerates what iOS bundles |
| Anything a player sees or taps for a new mechanic | web UI **and** iOS UI | same change, or add a line to the parity list |
| Layout, gestures | per platform | native to the device; keep the same names and wording |

Never put rules logic in `apps/web` or `apps/ios`. If a UI needs a rule answer, add a query to the engine.

## Before you push

    pnpm parity          # tokens, typecheck, all tests, iOS bundle fresh, scenarios reproduce on the bundle

On a Mac also run `cd apps/ios && xcodegen` once after pulling (the Xcode project is generated from `project.yml`),
then run `scripts/ci-ios.sh` locally (iPhone and iPad simulator build, tests and screenshots). GitHub CI no longer
builds iOS: this local Mac simulator check is the iOS gate and must pass before merging.

## Paid art

Licensed models never go into this public repo. They live in the private `johntylernyc/iron-tide-assets` repo, with their licences.

- `pnpm assets:fetch` clones or updates it into `.licensed-assets/` and copies the files to their git-ignored homes (`apps/web/public/models/infantry/`, `apps/ios/IronTide/Resources/Licensed/`). Without access it does nothing and the builds use the free models.
- CI fetches them only if the `ASSETS_TOKEN` secret exists (a fine-grained token with read access to the assets repo's contents). Fork pull requests never get it.
- To add an asset: put the original and its licence under `source/`, the files the builds read under `web-public/` or `ios/`, and keep a free fallback in the code. Soldier: `scripts/infantry-from-fbx.mjs`, then `scripts/soldier-to-usdz.mjs .licensed-assets/ios/soldier.usdz`.

## Release gate

`docs/PARITY.md` must have no open gaps that John has not accepted.

## The rulebook

The in-game rulebook (settings cog, web and iOS) is generated from `packages/rulebook`. Numbers come from the engine; the explanations are in `packages/rulebook/src/chapters.ts`. When you change a rule or a power ability, update the matching chapter, then run `pnpm ios:assets` and commit `Generated/rulebook.json`.
