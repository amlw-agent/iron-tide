// The in-game rulebook. ONE source for web and iOS: web renders `buildRulebook()` directly; the iOS build
// (apps/ios/scripts/build-assets.mjs) writes the same output to Generated/rulebook.json for SwiftUI.
// Numbers (costs, stats, victory points, abilities, options, borders, canals) are read from the engine,
// so they cannot drift. Only the explanations are written by hand, in chapters.ts.
export type { Block, Chapter, Rulebook } from "./types";
export { buildRulebook } from "./chapters";
