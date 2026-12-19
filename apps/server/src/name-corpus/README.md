# Name filter comparison corpus

This is decision input for the name filter (`filterName` in `packages/engine/src/moderation.ts`). All counts are
**illustrative** for these curated and generated sets. They are not population rates.

- `corpus.json` holds 486 synthetic benign names in 20 groups: English, Spanish, French, German, Italian, Portuguese,
  Dutch, Polish, Turkish, Japanese romaji, Korean romanised, Chinese pinyin, Arabic and Hindi transliterations, Nordic,
  Slavic, African, gamer handles, places, and WWII and historical terms. A further 7 handles of deliberately ambiguous
  intent are counted separately.
  - Any entry the current filter flags, and every ambiguous handle, is stored as `rot13:...`, the same encoding as
    `wordfilter.json`. Entries in plain text are the ones the filter passes.
  - Vulgar non-English words were left out: they aren't benign, and the list doesn't cover them.
- `compare.ts` decodes the corpus and builds the objectionable set at run time: every listed word of 3 or more letters
  in 13 disguises, plus the list's number code alone and as a handle suffix, 704 strings in all.
  - It scores the options: (a) current, (a+) current plus stretched letters, (b) whole words only, (c) an allow-list of
    real-name tokens, (d) reject exact words and mask the rest, (e) human review.
  - It checks that its rebuilt matcher agrees with the engine's `filterName` on every string.
- `results.json` holds the counts per option and per group, and the flagged names, all ROT13.

## Regenerate

After changing the filter list or the corpus:

    UPDATE_NAME_CORPUS=1 pnpm --filter @game/server exec vitest run src/name-corpus.test.ts

`pnpm parity` (the server tests) fails while `results.json` is stale.

To add names, edit `corpus.json`. Encode any entry the filter flags as `rot13:` + ROT13 of the name, so no flagged
token sits in plain text; `name-corpus.test.ts` uses the same ROT13 as the filter data. Then regenerate. The working
copy this was first built from (plain text, outside the repo) was converted with a one-off script that applies exactly
that rule.
