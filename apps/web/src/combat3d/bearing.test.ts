import { describe, expect, it } from "vitest";
import { battleBearing } from "./bearing";

describe("battle bearing", () => {
  it("Japan landing in the Russian Far East comes from the east, over the Sea of Japan", () => {
    const b = battleBearing("kamchatka", "J", true);
    expect(b.atkEast).toBe(true);
    expect(b.deg).toBeGreaterThan(90); expect(b.deg).toBeLessThan(180);
  });
  it("a landing in Korea from Japan comes from the east too; from China it would come from the west", () => {
    expect(battleBearing("hermit_peninsula", "J", true).atkEast).toBe(true);
  });
  it("Germany attacking Russia by land comes from the west", () => {
    expect(battleBearing("muscovy", "G", false).atkEast).toBe(false);
  });
  it("defaults to the west when nothing is known", () => {
    expect(battleBearing("nowhere", "N", false)).toEqual({ deg: 270, atkEast: false });
  });
});
