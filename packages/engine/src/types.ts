export type PowerId = "J" | "B" | "G" | "A" | "R";
export type Team = "Axis" | "Allies";
export type Owner = PowerId | "N";
export type Phase = "research" | "purchase" | "combat_move" | "combat" | "noncombat" | "deploy";
export type UnitType =
  | "infantry" | "artillery" | "tank" | "aa_gun" | "fighter" | "bomber"
  | "submarine" | "destroyer" | "cruiser" | "carrier" | "battleship" | "transport";
export type Breakthrough = "long_range" | "heavy_tanks" | "radar" | "logistics" | "sonar" | "fortified_hubs";

export interface UnitDef {
  cost: number; atk: number; def_: number; move: number; hp: number;
  dom: "land" | "air" | "sea"; tags: string[];
}
export interface RegionDef {
  name: string; owner: Owner; income: number; vp: number; hub: boolean;
  terrain: string; coast: string[];
}
export interface Toggles {
  research: boolean; power_abilities: boolean; loot: boolean; neutral_penalty: boolean;
  panama_canal: boolean; victory_vp: number; turn_limit: number;
}

export interface Unit {
  id: string; type: UnitType; owner: Owner; loc: string;
  dmg: number;            // damage taken (two-HP units)
  moves: number;          // movement left this turn
  from: string;           // where it started this turn (retreat target)
  loadedOn?: string;      // transport / carrier id
  raiding?: boolean;
  unloaded?: boolean;
}
export interface BattleInfo { amphibFrom?: string; round: number; done: boolean; raidDone?: boolean }
export interface BattleReport {
  loc: string; attacker: PowerId; rounds: number; outcome: "attacker_won" | "defender_won" | "retreated" | "stalemate" | "ongoing";
  lines: string[];
}
export interface GameState {
  version: 1;
  toggles: Toggles;
  rng: number;
  round: number;
  active: PowerId;
  phase: Phase;
  credits: Record<PowerId, number>;
  reserve: Record<PowerId, UnitType[]>;
  owners: Record<string, Owner>;
  units: Unit[];
  nextId: number;
  tech: Record<PowerId, Breakthrough[]>;
  heldHubs: string[];
  deployed: Record<string, number>;
  incomeDamage: Record<string, number>;
  noIncome: Record<string, boolean>;
  neutralPaid: string[];
  battles: Record<string, BattleInfo>;
  ukSeaUsed: boolean;
  researchTried: boolean;
  winner: Team | "draw" | null;
  winReason?: string;
  lastReport?: BattleReport;
  log: string[];
}

export type Action =
  | { type: "research"; attempts: number }
  | { type: "buy"; unit: UnitType; n: number }
  | { type: "unbuy"; unit: UnitType; n: number }
  | { type: "move"; unitIds: string[]; to: string; onto?: string }
  | { type: "fight"; loc: string; mode: "round" | "all" }
  | { type: "retreat"; loc: string }
  | { type: "raid"; unitId: string }
  | { type: "deploy"; unit: UnitType; at: string; sea?: string }
  | { type: "ukShip"; unitId: string; to: string }
  | { type: "endPhase" };

export class EngineError extends Error {}
