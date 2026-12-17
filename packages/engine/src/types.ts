import type { WarLedger, BattleRecord } from "./war";
export type PowerId = "J" | "B" | "G" | "A" | "R";
export type Team = "Axis" | "Allies";
export type Owner = PowerId | "N";
export type Phase = "research" | "purchase" | "combat_move" | "combat" | "noncombat" | "deploy";
export type UnitType =
  | "infantry" | "artillery" | "tank" | "aa_gun" | "mobile_aa_gun" | "fighter" | "bomber"
  | "submarine" | "destroyer" | "cruiser" | "carrier" | "battleship" | "transport";
export type Breakthrough = "long_range" | "heavy_tanks" | "radar" | "logistics" | "sonar" | "fortified_hubs" | "kamikaze";

export interface UnitDef {
  cost: number; atk: number; def_: number; move: number; hp: number;
  dom: "land" | "air" | "sea"; tags: string[];
}
export interface RegionDef {
  name: string; owner: Owner; income: number; vp: number; hub: boolean;
  terrain: string; coast: string[];
  /** Sealed terrain (the Sahara): no land unit may enter, cross or land there; aircraft may only overfly it. */
  closed?: boolean;
}
export interface Toggles {
  research: boolean; power_abilities: boolean; loot: boolean; neutral_penalty: boolean;
  panama_canal: boolean; suez_canal: boolean;
  /** Closed land borders (mountains, desert, jungle). Missing in old saves = on. */
  impassable_borders?: boolean;
  /** The Arctic Ocean freezes every fourth round. Missing in old saves = on. */
  arctic_winter?: boolean; victory_vp: number; turn_limit: number;
}

export interface Unit {
  id: string; type: UnitType; owner: Owner; loc: string;
  dmg: number;            // damage taken (two-HP units)
  moves: number;          // movement left this turn
  m0?: number;            // movement allowance at the start of this turn
  from: string;           // where it started this turn (retreat target)
  loadedOn?: string;      // transport / carrier id
  raiding?: boolean;      // on a bombing raid (or has raided): stays out of the ground battle
  raidPending?: boolean;  // declared a raid in the attack moves; resolved when combat begins
  unloaded?: boolean;
  landPlan?: string;      // cargo: landing declared in the attack moves from a sea zone that holds enemy ships; it goes ashore only if that sea battle is won
  offloaded?: boolean;    // transport that unloaded cargo this turn: it cannot move again
  loadedFrom?: string[];  // transport: the territories it took cargo from in its current sea zone (the first is free, each extra costs 1 move; cleared when it sails)
  landedAt?: string;      // transport: the one territory it put cargo ashore in this turn
  bombarded?: boolean;    // already shelled a coast this turn
  submerged?: boolean;    // submarine hidden below the waves: out of battles, never blocks sea lanes; surfaces when its owner moves it
  navalFought?: boolean;  // fought a sea battle this turn (cannot bombard)
}
/** One strategic bombing raid, as shown in the combat panel and the report. */
export interface RaidReport {
  loc: string; power: PowerId; unitId: string;
  aaNeed?: number; aaRoll?: number; shotDown: boolean;
  dice?: number; damage: number; capacity: number; max: number;
}
export interface DieRoll { unitId: string; type: UnitType; owner: Owner; need: number; roll: number; hit: boolean; note?: string; targetId?: string }
export interface Casualty { unitId: string; type: UnitType; owner: Owner; fate: "destroyed" | "damaged" }
export interface UnitSnap { id: string; type: UnitType; owner: Owner; dmg: number }
export interface PreEvent { kind: "aa" | "bombard" | "first_strike"; label: string; side: "attacker" | "defender"; rolls: DieRoll[]; casualties: Casualty[] }
export interface RoundDetail {
  n: number; pre: PreEvent[]; attRolls: DieRoll[]; defRolls: DieRoll[]; attCas: Casualty[]; defCas: Casualty[];
  attLeft: UnitSnap[]; defLeft: UnitSnap[];
}
export type LossOrders = Record<string, Record<string, UnitType[]>>; // destination -> army origin -> unit types, first to die first
export interface CasualtyPolicy { attLandLast: boolean; attOrder: "cheap" | "costly"; defOrder: "cheap" | "costly" }
export interface BattleInfo {
  amphibFrom?: string; round: number; done: boolean; raidDone?: boolean; /** The war ledger has counted this battle's result. */ counted?: boolean;
  start?: { att: UnitSnap[]; def: UnitSnap[] }; history?: RoundDetail[];
}
export interface BattleReport {
  loc: string; attacker: PowerId; /** Game round the battle was fought in (absent in old saves). */ round?: number; rounds: number; outcome: "attacker_won" | "defender_won" | "retreated" | "stalemate" | "ongoing" | "draw";
  lines: string[];
  start?: { att: UnitSnap[]; def: UnitSnap[] }; history?: RoundDetail[]; amphib?: boolean;
}
export type DiaryKind = "round" | "income" | "research" | "purchase" | "move" | "battle" | "capture" | "raid" | "industry" | "deploy" | "intel" | "note";
export interface DiaryEntry {
  round: number; power: PowerId; kind: DiaryKind; text: string;
  loc?: string; to?: string;
  only?: PowerId;         // private note: only this power may read it
  result?: "won" | "lost" | "draw" | "retreated" | "ongoing";
}
/** Snapshot taken at the end of each power's turn (for trends). */
/** Dice a power has rolled: hits scored against the hits its target numbers predicted (in tenths of a hit, so it stays integer). */
/** A power's running war profit: net value won in battle (enemy value destroyed minus own value lost), plus credits looted. */
export interface ProfitTally { battles: number; net: number; loot: number }
export interface LuckTally { dice: number; hits: number; expTenths: number }
export interface RoundStat { round: number; power: PowerId; income: number; regions: number; vp: number; units: number; value: number; credits: number; luck?: number }
export interface ResearchAttempt { roll: number; hit: boolean; tech?: Breakthrough }
export interface ResearchResult { id: number; round: number; power: PowerId; cost: number; attempts: ResearchAttempt[] }
export type ChatChannel = "all" | "team";
export interface ChatMessage { id: number; round: number; from: PowerId; channel: ChatChannel; text: string; at: number }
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
  takenThisTurn?: string[]; // territories the active power captured this turn (aircraft can't land there yet)
  units: Unit[];
  nextId: number;
  tech: Record<PowerId, Breakthrough[]>;
  raidLog?: RaidReport[];  // raids resolved by the active power this turn
  bombardPick?: Record<string, string>; // ship id -> landing it shells (only matters when two landings are in reach)
  lossOrders?: LossOrders;   // attacker casualty order per army (units that entered from the same origin)
  revealed?: Partial<Record<PowerId, Breakthrough[]>>; // breakthroughs other powers have seen in use
  heldHubs: string[];
  deployed: Record<string, number>;
  incomeDamage: Record<string, number>;
  noIncome: Record<string, boolean>;
  neutralPaid: string[];
  battles: Record<string, BattleInfo>;
  ukSeaUsed: boolean;
  researchTried: boolean;
  policy: CasualtyPolicy;
  winner: Team | "draw" | null;
  winReason?: string;
  /** Alliances holding the victory-point threshold right now; they win only if they still hold it when the round ends. */
  vpPending?: Team[];
  lastReport?: BattleReport;
  log: string[];
  diary?: DiaryEntry[];
  history?: RoundStat[];
  /** Dice luck per power over the whole game (see luck.ts). Missing in old saves = nothing rolled yet. */
  luck?: Partial<Record<PowerId, LuckTally>>;
  /** War profit per power over the whole game (see profit.ts). Missing in old saves = nothing yet. */
  profit?: Partial<Record<PowerId, ProfitTally>>;
  /** Whole-war ledger per power: credits spent, units lost, battles against each opponent (see war.ts). Missing in old saves. */
  war?: WarLedger;
  /** One compact record per finished battle, for the end-of-war recaps (see war.ts). Missing in old saves. */
  warBattles?: BattleRecord[];
  /** In-game chat. Team messages are only shown to the sender's alliance. */
  chat?: ChatMessage[];
  /** Outcome of the most recent research phase, for the UI. Attempts are independent: a miss keeps nothing, but spent credits are the only loss. */
  lastResearch?: ResearchResult;
  /** Industrial facilities: the only places units can be deployed. damage lowers capacity until repaired. */
  facilities?: Record<string, { damage: number }>;
}

export type Action =
  | { type: "research"; attempts: number }
  | { type: "buy"; unit: UnitType; n: number }
  | { type: "unbuy"; unit: UnitType; n: number }
  | { type: "move"; unitIds: string[]; to: string; onto?: string; lossOrder?: UnitType[]; raid?: boolean }
  | { type: "fight"; loc: string; mode: "round" | "all" }
  | { type: "retreat"; loc: string; to?: string }
  | { type: "submerge"; loc: string; side: "attacker" | "defender" }
  | { type: "chat"; from: PowerId; channel: ChatChannel; text: string }
  | { type: "buildFacility"; at: string }
  | { type: "repair"; at: string; points: number }
  | { type: "raid"; unitId: string }
  | { type: "deploy"; unit: UnitType; at: string; sea?: string }
  | { type: "ukShip"; unitId: string; to: string }
  | { type: "policy"; policy: Partial<CasualtyPolicy> }
  | { type: "bombardTarget"; shipId: string; loc: string }
  | { type: "lossOrder"; loc: string; from: string; order: UnitType[] }
  | { type: "endPhase" };

export class EngineError extends Error {}
