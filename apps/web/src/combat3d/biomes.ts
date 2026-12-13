// Cosmetic battle-scene biome per region (shared with iOS via packages/design/biomes.json). Not a rule: the engine's terrain still decides gameplay.
import data from "@game/design/biomes.json";
import type { CardId, ScanId } from "./tex";

export interface BiomeSpec {
  height: "mountain" | "desert" | "plains" | "tundra" | "forest";
  ground: ScanId; tint: [number, number, number]; sky: [number, number, number];
  trees: { mix: (CardId | "palm")[]; count: number }; rocks: number; massifs: number;
}
export function biomeFor(loc: string): BiomeSpec | undefined {
  const id = (data.regions as Record<string, string>)[loc]; return id ? ((data.biomes as unknown as Record<string, BiomeSpec>)[id]) : undefined;
}
