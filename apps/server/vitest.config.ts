import { defineConfig } from "vitest/config";
// The test files share one database (game_test, or TEST_DATABASE_URL), so they run one after another.
export default defineConfig({ test: { fileParallelism: false } });
