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
then test from Xcode or `scripts/ci-ios.sh`.

## Release gate

`docs/PARITY.md` must have no open gaps that John has not accepted.
