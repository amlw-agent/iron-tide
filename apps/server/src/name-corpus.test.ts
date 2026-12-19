// Keeps name-corpus/results.json in step with the filter and the comparison. After a change to the filter or the
// corpus, regenerate it: UPDATE_NAME_CORPUS=1 pnpm --filter @game/server exec vitest run src/name-corpus.test.ts
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { runComparison } from "./name-corpus/compare";

const file = path.join(path.dirname(fileURLToPath(import.meta.url)), "name-corpus", "results.json");

describe("name filter comparison corpus (illustrative)", () => {
  const res = runComparison();
  it("rebuilds the engine's matcher exactly", () => expect(res.disagreementsWithEngine).toBe(0));
  it("matches the committed results", () => {
    if (process.env.UPDATE_NAME_CORPUS) fs.writeFileSync(file, JSON.stringify(res, null, 1) + "\n");
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual(JSON.parse(JSON.stringify(res)));
  });
  it("keeps the corpus large and varied enough to be useful", () => {
    expect(res.benignNames).toBeGreaterThanOrEqual(450);
    expect(res.objectionableStrings).toBeGreaterThanOrEqual(700);
  });
});
