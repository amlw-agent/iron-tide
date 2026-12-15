import { describe, expect, it } from "vitest";
import { POWERS, POWER_ABILITIES, RULES } from "@game/engine";
import { buildRulebook } from "./index";

const flat = () => JSON.stringify(buildRulebook());
describe("rulebook", () => {
  it("builds every chapter with content and survives JSON (iOS reads it as JSON)", () => {
    const rb = buildRulebook();
    expect(rb.chapters.length).toBeGreaterThanOrEqual(10);
    for (const c of rb.chapters) { expect(c.blocks.length, c.id).toBeGreaterThan(0); expect(c.title && c.summary).toBeTruthy(); }
    expect(JSON.parse(flat())).toEqual(rb);
  });
  it("takes its numbers from the engine", () => {
    const t = flat();
    for (const id of POWERS) expect(t).toContain(POWER_ABILITIES[id].name);
    for (const b of RULES.impassable) expect(t).toContain(b.name);
    for (const c of RULES.canals) expect(t).toContain(c.name);
    expect(t).toContain(`${RULES.toggles.victory_vp} of 13`);
  });
  it("explains the transport loading rule", () => {
    expect(flat()).toContain("free from one territory");
  });
  it("uses only **bold** markup", () => {
    expect(flat().replace(/\*\*/g, "")).not.toMatch(/[*_`#]/);
  });
});

describe("unit guide", () => {
  it("has an entry with engine stats for every unit", () => {
    const rb = buildRulebook(); const g = rb.chapters.find((c) => c.id === "unitguide")!;
    const heads = g.blocks.filter((b) => b.k === "h");
    expect(heads.length).toBe(Object.keys(RULES.units).length);
    const t = JSON.stringify(g);
    for (const u of Object.values(RULES.units)) expect(t).toContain(`${u.cost} credits`);
  });
});
