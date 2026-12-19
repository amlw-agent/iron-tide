// The view model produced by packages/bridge/src/bridge.ts. Field names match its JSON one for one.
import Foundation

struct Rules: Decodable, Sendable {
    struct Power: Decodable, Sendable, Identifiable { let id, name, team, color: String }
    struct Region: Decodable, Sendable { let name: String; let income, vp: Int; let terrain: String }
    struct Option: Decodable, Sendable, Identifiable { let key, label, text: String; var id: String { key } }
    struct Ability: Decodable, Sendable, Identifiable { let id, name, text: String }
    let powers: [Power]
    let options: [Option]
    struct Capital: Decodable, Sendable, Identifiable { let id, region, name: String }
    struct CapitalRule: Decodable, Sendable { let title, text: String }
    let abilities: [Ability]
    let capitals: [Capital]
    let capitalRule: CapitalRule
    let regions: [String: Region]
    let seaNames: [String: String]
    /// Online games: for each number of players, the powers in each side a host can pick.
    let onlineSplits: [String: [[String]]]
    /// The community rules (docs/COMMUNITY.md, engine community.ts): links, the sign-in line and the notice version.
    struct Community: Decodable, Sendable { let version, url, privacyUrl, agreement, supportEmail, reportEmail: String }
    let community: Community
}

struct ViewModel: Decodable, Sendable {
    let toast: String?
    let game: GameVM?
    let replay: ReplayItem?
    let save: String?
    /// Set once, the moment a war ends: the record and report document for the profile (see Profile.swift).
    let finished: FinishedWar?
    /// Set once when a solo war ends: its seed, settings and moves for gameplay sharing (JSON, sent as is).
    let telemetry: String?
}

struct GameVM: Decodable, Sendable {
    let header: Header
    let controllers: [String: String]
    let map: MapVM
    let panel: PanelVM
    let battle: BattleVM?
    let diary: DiaryVM
    let chat: ChatVM
    let report: WarReportVM
    /// Set while an online game (on the Iron Tide server) is open.
    let online: OnlineVM?
    /// The VoiceOver move route, in the move phases of a human power (bridge.ts `routeView`).
    let route: RouteVM?
}

/// Places with units to move and the picked units' destinations, with spoken labels (MoveRoute.swift).
struct RouteVM: Decodable, Sendable, Equatable {
    struct Stop: Decodable, Sendable, Equatable, Identifiable { let id, label: String }
    struct Dest: Decodable, Sendable, Equatable, Identifiable { let id, name, label: String; let attack: Bool }
    let stops: [Stop]
    let dest: [Dest]
    /// "3 infantry picked", or nil with nothing picked.
    let picked: String?
    /// The newest order as spoken ("Moved 1 infantry to Manchuria"), and how many orders there are (it changes per order).
    let lastOrder: String?
    let orders: Int
}

/// An online game as the bridge sees it (see bridge.ts `onlineView`).
struct OnlineVM: Decodable, Sendable, Equatable {
    struct Waiting: Decodable, Sendable, Equatable { let player: String?; let power: String }
    /// A move waiting to be sent to the server, in order. `action` is the engine action as JSON; undo has none.
    /// A phase advance carries `expect` (JSON): where the game was, so the server ignores it if the game has moved on.
    struct Outgoing: Decodable, Sendable, Equatable { let seq: Int; let kind, requestId: String; let action: String?; let expect: String? }
    let gameId, name, status: String
    let version: Int
    let holdsTurn: Bool
    let players: Int
    let turnHours: Double
    let waitingFor: Waiting?
    /// When the turn passes automatically (the server enforces it), milliseconds since 1970.
    let deadline: Double?
    let mine: [String]
    let sending: Bool
    let outbox: [Outgoing]
    /// A phase advance is on its way to the server: the advance buttons say so and ignore taps (bridge.ts advanceWait).
    let advancing: Bool?
    /// Milliseconds until advances are taken again; the store asks the bridge again then, so they never stay stuck.
    let advanceWait: Double?
    /// What to say if the queue can't reach the server (web: the offline bar; apps/web/src/offlineText.ts).
    struct Offline: Decodable, Sendable, Equatable { let title, body: String }
    let offline: Offline?
    /// Who controls each power (a player's name, or CPU).
    struct Roster: Decodable, Sendable, Equatable, Identifiable { let power, name, player: String; let you, cpu, joined: Bool; var id: String { power } }
    let roster: [Roster]?
}

struct Header: Decodable, Sendable, Equatable {
    struct Phase: Decodable, Sendable, Equatable { let id, label: String }
    let active, name, team, season, phase, phaseLabel: String
    let round, turnLimit, credits, income, axis, allies, vpTarget: Int
    let winter, human, bot, canUndo, watch3d: Bool
    /// "2d" (top-down board, default) or "3d" (cinematic); the choice lives in the bridge so saves and both clients agree.
    let battleView: String?
    let phases: [Phase]
    let winner, winReason: String?
    /// Set once the war is over: the id its report is filed under in the profile (there is none for hotseat wars).
    let warId: String?
    let vpPending: [String]?
}

struct MapVM: Decodable, Sendable, Equatable {
    struct Arrow: Decodable, Sendable, Equatable { let from, to, color: String; let n: Int; let plan: Bool; let owner: String?; let cargo: [String: Int]?; let aboard: [String: Int]? }
    struct Stack: Decodable, Sendable, Equatable { let loc, owner, type: String; let n, dmg, cargo: Int }
    struct Facility: Decodable, Sendable, Equatable { let id: String; let capacity, max, damage: Int }
    struct Canal: Decodable, Sendable, Equatable { let id, owner: String; let open: Bool }
    let owners: [String: String]
    let selected: String?
    let sources, targets, battles, warn: [String]
    let costs: [String: Int]
    let arrows: [Arrow]
    let stacks: [Stack]
    let facilities: [Facility]
    let frozen, barriersOn: Bool
    let canals: [Canal]
}

struct OrderOdds: Decodable, Sendable { let win, draw, lose: Double }
struct Odds: Decodable, Sendable { let win, draw, lose, rounds, attLoss, defLoss: Double }

struct PanelVM: Decodable, Sendable {
    struct Research: Decodable, Sendable, Identifiable { let n: Int; let title: String; let enabled: Bool; var id: Int { n } }
    struct ShopRow: Decodable, Sendable, Identifiable { let unit, label, stats: String; let cost, count: Int; let canBuy: Bool; var id: String { unit } }
    struct Facility: Decodable, Sendable, Identifiable { let id, name, capacity: String; let damage, repair: Int }
    struct Shop: Decodable, Sendable { let capacity, room, reserve, buildCost: Int; let rows: [ShopRow]; let facilities: [Facility]; let building, canBuild: Bool }
    struct Battle: Decodable, Sendable, Identifiable { let loc, name, attackers, defenders: String; let win: Double?; var id: String { loc } }
    struct BombardOption: Decodable, Sendable, Identifiable { let loc, name: String; var id: String { loc } }
    struct Bombard: Decodable, Sendable, Identifiable { let shipId, ship: String; let pick: String?; let options: [BombardOption]; var id: String { shipId } }
    struct Raid: Decodable, Sendable, Identifiable { let unitId, name: String; var id: String { unitId } }
    struct DeployType: Decodable, Sendable, Identifiable { let unit, label: String; let count: Int; let selected: Bool; var id: String { unit } }
    struct Capacity: Decodable, Sendable, Identifiable { let id, name: String; let left, of: Int }
    struct DeploySea: Decodable, Sendable, Identifiable { let id, name: String; let ok: Bool; let reason: String? }
    struct DeployOption: Decodable, Sendable, Identifiable { let hub, name: String; let left, of: Int; let ok: Bool; let reason: String?; let seas: [DeploySea]; var id: String { hub } }
    struct DeploySelected: Decodable, Sendable { let unit, label: String; let count: Int; let ship: Bool }
    struct Deploy: Decodable, Sendable { let types: [DeployType]; let capacity: [Capacity]; let hint: String?; let selected: DeploySelected?; let options: [DeployOption] }
    struct Move: Decodable, Sendable, Identifiable { let index: Int; let text, sub: String; let odds: OrderOdds?; let trip: String?; let assault: String?; let from, to: String?; let step: Int; var id: Int { index } }
    struct AutoLoad: Decodable, Sendable, Identifiable { let transportId, optionId, from, fromName, text: String; let cost, shores: Int; var id: String { transportId + optionId } }
    struct Unlanded: Decodable, Sendable { let loc, text: String }
    struct UnitRow: Decodable, Sendable, Identifiable {
        let key, owner, type, label, detail, stats: String
        let selected, max: Int
        let movable, mine: Bool
        var id: String { key }
    }
    struct Location: Decodable, Sendable { let id, name, subtitle: String; let barriers: [String]; let rows: [UnitRow]; let power: [String]; let canSelect, ukAvailable, ukOn: Bool; let picked: Int; let autoLoad: [AutoLoad] }
    struct OrderItem: Decodable, Sendable, Identifiable { let unit, label: String; var id: String { unit } }
    struct RaidPlan: Decodable, Sendable { let on, canFight: Bool; let capacity, max, damage, guns: Int }
    struct RaidResult: Decodable, Sendable, Identifiable { let name, text: String; let lost: Bool; var id: String { name + text } }
    struct Plan: Decodable, Sendable { let name, army: String; let legal, keepLand: Bool; let order: [OrderItem]; let odds: Odds?; let raid: RaidPlan?; let soloHint: Bool?; let seaFirst: Bool? }
    struct Report: Decodable, Sendable { let name: String; let lines: [String] }

    struct ResearchDie: Decodable, Sendable { let roll: Int; let hit: Bool; let name, text: String? }
    struct ResearchResult: Decodable, Sendable { let power, name: String; let cost: Int; let attempts: [ResearchDie] }

    struct AdvanceAsk: Decodable, Sendable { let title, body, confirm: String }
    let help: String
    let advanceAsk: AdvanceAsk?
    let researchResult: ResearchResult?
    let research: [Research]?
    let shop: Shop?
    let battles: [Battle]?
    let raids: [Raid]?
    let raidLog: [RaidResult]?
    let bombard: [Bombard]?
    let deploy: Deploy?
    let moves: [Move]?
    let unlanded: [Unlanded]?
    let location: Location?
    let plan: Plan?
    struct BoardOption: Decodable, Sendable, Identifiable { let id, text: String }
    struct BoardAsk: Decodable, Sendable { let name, cargo: String; let options: [BoardOption] }
    let boardAsk: BoardAsk?
    let report: Report?
    struct PowerLuck: Decodable, Sendable, Identifiable { let power, name: String; let dice, hits: Int; let expected, luck: Double; var id: String { power } }
    let luck: [PowerLuck]?
    /// Move-phase coach (engine moveHint, the same words as the web panel): steps, the current one, map highlight legend.
    struct MoveHint: Decodable, Sendable {
        struct Legend: Decodable, Sendable, Identifiable { let kind, text: String; var id: String { kind } }
        let title: String; let step: Int; let steps: [String]; let legend: [Legend]; let note: String
    }
    let moveHint: MoveHint?
}

struct RetreatDest: Decodable, Sendable, Identifiable { let id, name: String }

struct BattleVM: Decodable, Sendable {
    struct Units: Decodable, Sendable, Identifiable { let key, owner, type, label: String; let need, n: Int; let damaged: Bool; var id: String { key } }
    struct Die: Decodable, Sendable, Identifiable { let id, need, roll: Int; let type, owner: String; let hit: Bool }
    struct Opening: Decodable, Sendable, Identifiable { let id: Int; let label: String; let attacker: Bool; let dice: [Die]; let lost: String }
    struct Round: Decodable, Sendable { let n: Int; let pre: [Opening]; let att, def: [Die]; let attLost, defLost: String }
    /// One die rolled by a unit this round; `target` is the unit type it struck (hits only).
    struct RowDie: Decodable, Sendable, Identifiable { let id, need, roll: Int; let hit: Bool; let target: String? }
    /// One unit on the board: what it needs to hit, what it rolled, and whether it fell.
    struct Row: Decodable, Sendable, Identifiable {
        let id, type, owner, label: String
        let need, dmg, hp: Int
        let fate: String?      // "destroyed" or "damaged" in the round just fought
        let support: Bool      // fired from outside the line (shore bombardment)
        let rolls: [RowDie]
    }
    struct Sides<T: Decodable & Sendable>: Decodable, Sendable { let att, def: T }
    struct Hits: Decodable, Sendable { let round, total, wasted, wastedTotal: Int }
    /// What a side lost: units destroyed, their purchase value, and the attack and defence strength with them.
    struct Loss: Decodable, Sendable { let units, damaged, cost, atk, def: Int }
    struct Losses: Decodable, Sendable { let round: Sides<Loss>?; let battle: Sides<Loss>?; let multi: Bool }
    /// Dice luck: hits scored against the hits the target numbers predicted (positive = lucky).
    struct Luck: Decodable, Sendable { let dice, hits: Int; let expected, luck: Double }
    struct LuckSet: Decodable, Sendable { let round: Sides<Luck>?; let battle: Sides<Luck>? }
    let luck: LuckSet
    let rows: Sides<[Row]>
    let hits: Sides<Hits>
    let loss: Losses
    let loc, name, attacker, defender: String
    let sea, amphib, pending, canRetreat, keepLand: Bool
    let retreatTo: [RetreatDest]
    let canSubmerge: Int
    let canSubmergeDef: Int
    let round: Int
    let attUnits, defUnits: [Units]
    let odds: Odds?
    let last: Round?
    let result, next: String?
}

struct ChatVM: Decodable, Sendable {
    /// A notice shown over the chat (none at present; kept for the bridge's shape).
    let note: String?
    let canSend: Bool
    struct Speaker: Decodable, Sendable, Identifiable { let id, name: String }
    /// `author` (the sender's name) is set for other players' messages online, so a message can be reported or its sender blocked.
    struct Message: Decodable, Sendable, Identifiable { let id, round: Int; let power, channel, text: String; let own: Bool; let author: String?; let player: String? }
    /// Everyone else in the online game, by the first power they play (for blocking a player who has not written anything).
    struct Player: Decodable, Sendable, Identifiable { let power: String; let alias: String; var id: String { power } }
    let players: [Player]
    /// Where reports go (shared with the web through the engine).
    let reportEmail: String
    /// Set when the last message was refused by the word filter; `sent` counts this device's messages.
    let error: String?
    let sent: Int
    let speakers: [Speaker]
    /// The power whose voice is used; nil when nobody here is human.
    let `as`: String?
    let team: String?
    let max, unread, last: Int
    let messages: [Message]
}

struct DiaryVM: Decodable, Sendable {
    struct Item: Decodable, Sendable, Identifiable { let id: Int; let kind, text: String; let loc, result: String? }
    struct Turn: Decodable, Sendable, Identifiable { let id, round: Int; let power: String; let items: [Item] }
    let powers: [String]; let rounds: [Int]; let power: String?; let round: Int; let moves: Bool; let turns: [Turn]
}

struct ReplayItem: Decodable, Sendable {
    struct Unit: Decodable, Sendable { let id, type, owner, side: String; let dmg: Int; let atk, def: Int? }
    struct Beat: Decodable, Sendable {
        let round: Int
        let kind, shooterId, shooterType, shooterSide, targetId, targetType, targetSide: String
        let need, roll: Int
        let hit, destroyed: Bool
    }
    struct Round: Decodable, Sendable { let round: Int; let beats: [Beat] }
    struct Replay: Decodable, Sendable {
        let key, loc, name, terrain, attackerOwner, defenderOwner: String
        let sea, amphib: Bool
        let bearing: Int?     // compass bearing the attackers come from
        let atkEast: Bool?    // true: attackers come from the east, the battle is laid out mirrored
        let units: [Unit]
        let rounds: [Round]
        let seed: UInt32
    }
    let replay: Replay
    let outcome: String
    /// The top-down 2D board for this battle (built by the shared TypeScript scene builder); nil when the 3D view is chosen.
    let scene2d: Scene2D?
}

/// Plain-data 2D battle scene from apps/web/src/battle2d/scene2d.ts: terrain primitives, units with keyframed paths, and timed shots.
struct Scene2D: Decodable, Sendable {
    struct Op: Decodable, Sendable {
        let k: String
        let x, y, w, h, r, rx, ry, rot, a, sw, a0, a1: Double?
        let f, s, c0, c1: String?
        let p: [Double]?
        let c, vertical: Bool?
    }
    struct Key: Decodable, Sendable { let t, x, y: Double }
    /// Aircraft circle their station: picture-pixel ellipse offset (see flyOff in scene2d.ts).
    struct Fly: Decodable, Sendable { let rx, ry, w, ph: Double }
    struct Actor: Decodable, Sendable {
        let id, type, owner, side, color: String
        let face: Int
        let air, sea, counts: Bool
        let sc: Double
        let atk, def, dmg: Int
        let fly: Fly?
        let path: [Key]
        let hurtAt, dieAt: Double?
    }
    struct Shot: Decodable, Sendable {
        let kind: String
        let t0, t1: Double
        let from, to: [Double]
        let hit, kill, big, water: Bool
        let shooter, target: String
        let arc: Double
    }
    struct Roll: Decodable, Sendable { let t: Double; let id: Int; let round: Int; let shooter, owner, side: String; let need, roll: Int; let hit: Bool }
    struct Banner: Decodable, Sendable { let t: Double; let text: String }
    let w, h, dur: Double
    /// Seconds an animated die tumbles before it lands (exactly when its shot is fired).
    let diceLead: Double
    let sea: Bool
    let name: String
    let bg: String
    let overlay: [Op]
    let actors: [Actor]
    let shots: [Shot]
    let rolls: [Roll]
    let banners: [Banner]
}

/// The war report dashboard (the web's Report.tsx): balance of power, per-power table, breakthroughs, trends.
struct WarReportVM: Decodable, Sendable {
    struct Team: Decodable, Sendable, Identifiable { let team: String; let vp, vpToWin, income, regions, hubs, value, land, air, sea: Int; var id: String { team } }
    struct Power: Decodable, Sendable, Identifiable {
        let id, name, team: String; let active: Bool
        let income, credits, regions, vp, hubs, units, value: Int
        let capital: Bool
        let byType: [String: Int]
    }
    struct Tech: Decodable, Sendable, Identifiable { let id: String; let known, secret: [Item]; let mine: Bool }
    struct Item: Decodable, Sendable, Identifiable, Hashable { let id: String; let name, text, counter: String }
    struct Point: Decodable, Sendable { let round: Int; let power: String; let income, regions, value, vp: Int; let luck: Double }
    let teams: [Team]
    let powers: [Power]
    struct LendRoute: Decodable, Sendable, Identifiable { let id, name, to, why: String; let open: Bool }
    struct LendLease: Decodable, Sendable { let bonus, ukAid, ruAid, aid: Int; let routes: [LendRoute] }
    let abilities: Bool?
    let lendLease: LendLease?
    let tech: [Tech]?
    let history: [Point]
    let luck: [PanelVM.PowerLuck]
    struct Profit: Decodable, Sendable, Identifiable { let power, name: String; let battles, net, loot, total: Int; var id: String { power } }
    let profit: [Profit]?
    struct RecapCard: Decodable, Sendable, Identifiable { let id, title, place, headline, detail, tone: String; let round: Int }
    struct RecapRegion: Decodable, Sendable, Identifiable { let place, span, attackers: String; let battles, rounds, dice, valueLost, unitsValue: Int; var id: String { place } }
    struct Recaps: Decodable, Sendable { let cards: [RecapCard]; let regions: [RecapRegion]; let battles: Int }
    let recaps: Recaps?
}
