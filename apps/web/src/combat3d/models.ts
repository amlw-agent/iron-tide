// Unit models. Everything is procedural: geometry from primitives/lofts, surfaces from generated PBR textures.
import type { UnitType } from "@game/engine";
import type { Quality } from "./gfx";
import { CHARRED, disposeMats, disposeSolids, type Model } from "./mb";
import { aaGun, artillery, infantry, tank } from "./models_land";
import { plane } from "./models_air";
import { landingCraft, ship, submarine } from "./models_sea";
import { disposeTextures } from "./tex";

export type { Model };
export const CHAR = CHARRED;
export const accentOf = (hex: string) => parseInt(hex.replace("#", ""), 16) || 0x999999;
export function buildModel(type: UnitType | "landing_craft", accent: number, allies: boolean, owner: string, q: Quality, single = false): Model {
  const ctx = { q, accent, allies, owner, single };
  switch (type) {
    case "infantry": return infantry(ctx);
    case "tank": return tank(ctx);
    case "artillery": return artillery(ctx);
    case "aa_gun": case "mobile_aa_gun": return aaGun(ctx);
    case "fighter": return plane(ctx, "fighter");
    case "bomber": return plane(ctx, "bomber");
    case "submarine": return submarine(ctx);
    case "landing_craft": return landingCraft(ctx);
    default: return ship(ctx, type as "destroyer" | "cruiser" | "battleship" | "carrier" | "transport");
  }
}
export function disposeModels() { disposeMats(); disposeSolids(); disposeTextures(); }
