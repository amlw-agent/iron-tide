import { defineConfig } from "vitest/config";
// The test files share one database, so they run one after another. Every file takes it from TEST_DATABASE_URL and
// defaults to the shared local game_test (src/test-db.test.ts checks this); point TEST_DATABASE_URL at a database of
// your own when another checkout may be using game_test.
export default defineConfig({ test: { fileParallelism: false } });
