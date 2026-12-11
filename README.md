# aa1942-not-aa1942
## Playing "Iron Tide" (v1)

```
pnpm install
pnpm dev:web        # http://localhost:5173
pnpm test           # engine tests (rules, bots play full games)
```

The engine (`packages/engine`) implements the ruleset in `rules/RULES.md` and reads `packages/engine/src/data/ironTide.json`
(a copy of `rules/ruleset-v0.json`). `apply(state, action)` is pure and deterministic (seeded RNG in the state).
The web app is hotseat: each power can be Human or Bot; the game autosaves to localStorage.
