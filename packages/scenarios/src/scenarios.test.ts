import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { runScenario, type Scenario } from "./run";

const dir = join(dirname(fileURLToPath(import.meta.url)), "../scenarios");
const files = readdirSync(dir).filter((f) => f.endsWith(".json")).sort();

describe("recorded scenarios replay to identical states", () => {
  it("has scenarios", () => expect(files.length).toBeGreaterThanOrEqual(5));
  for (const f of files) {
    const sc = JSON.parse(readFileSync(join(dir, f), "utf8")) as Scenario;
    it(`${sc.name}: ${sc.description}`, () => {
      const r = runScenario(sc);
      expect(r.error).toBeNull();
      expect(r.checkpoints).toEqual(sc.expect.checkpoints);
      expect(r.summary).toEqual(sc.expect.summary);
    }, 30_000); // a whole bot war takes a few seconds on a CI runner
  }
  it("covers the situations parity cares about", () => {
    const all = files.map((f) => (JSON.parse(readFileSync(join(dir, f), "utf8")) as Scenario).expect.summary);
    expect(all.some((s) => s.amphibious > 0)).toBe(true);
    expect(all.some((s) => s.fuelLosses > 0)).toBe(true);
    expect(all.some((s) => s.winner)).toBe(true);
  });
});
