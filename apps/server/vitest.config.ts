import { defineConfig } from "vitest/config";
// The test files share one database (game_test), so they run one after another.
export default defineConfig({ test: { fileParallelism: false } });
