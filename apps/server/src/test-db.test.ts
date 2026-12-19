// Every server test file that picks a database must honour TEST_DATABASE_URL, so a second checkout (or a release
// candidate run) can point the whole suite at its own database. The default stays the shared local game_test.
import fs from "node:fs";
import { describe, expect, it } from "vitest";

const dir = new URL(".", import.meta.url);
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".test.ts") && f !== "test-db.test.ts");
const LINE = 'process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://game:game@localhost:5432/game_test";';

describe("server test databases", () => {
  it("finds the server test files", () => {
    expect(files.length).toBeGreaterThan(5);
  });
  for (const f of files) {
    it(`${f} takes its database from TEST_DATABASE_URL (default game_test)`, () => {
      const src = fs.readFileSync(new URL(f, dir), "utf8");
      const sets = src.split("\n").filter((l) => /process\.env\.DATABASE_URL\s*=/.test(l));
      // A file that never touches the database is fine; one that does must use the shared line, nothing hard-coded.
      for (const l of sets) expect(l.trim()).toBe(LINE);
      if (/from "\.\/db"|buildApp|pool\b/.test(src)) expect(sets.length).toBe(1);
    });
  }
});
