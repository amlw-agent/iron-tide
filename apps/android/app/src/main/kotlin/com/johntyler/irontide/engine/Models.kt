package com.johntyler.irontide.engine

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement

val EngineJson = Json {
    ignoreUnknownKeys = true
    isLenient = true
    explicitNulls = false
}

@Serializable
data class Rules(
    val powers: List<Power> = emptyList(),
    val options: List<Option> = emptyList(),
    val abilities: List<Ability> = emptyList(),
    val capitals: List<Capital> = emptyList(),
    val capitalRule: CapitalRule = CapitalRule("", ""),
    val regions: Map<String, Region> = emptyMap(),
    val seaNames: Map<String, String> = emptyMap(),
    val onlineSplits: Map<String, List<List<String>>> = emptyMap(),
) {
    @Serializable data class Power(val id: String, val name: String, val team: String, val color: String)
    @Serializable data class Region(val name: String, val income: Int, val vp: Int, val terrain: String)
    @Serializable data class Option(val key: String, val label: String, val text: String)
    @Serializable data class Ability(val id: String, val name: String, val text: String)
    @Serializable data class Capital(val id: String, val region: String, val name: String)
    @Serializable data class CapitalRule(val title: String, val text: String)
}

@Serializable
data class ViewModel(
    val toast: String? = null,
    val game: GameVM? = null,
    val replay: ReplayItem? = null,
    val save: String? = null,
    val finished: FinishedWar? = null,
    val telemetry: String? = null,
)

@Serializable
data class GameVM(
    val header: Header,
    val controllers: Map<String, String>,
    val map: MapVM,
    val panel: PanelVM,
    val battle: BattleVM? = null,
    val diary: DiaryVM,
    val chat: ChatVM,
    val report: WarReportVM,
    val online: OnlineVM? = null,
    val route: RouteVM? = null,
) {
    val deciding: Boolean
        get() = panel.plan != null || panel.boardAsk != null

    val hasCombatChoices: Boolean
        get() = header.human && header.phase == "combat" &&
            !(panel.bombard.isNullOrEmpty() && panel.raids.isNullOrEmpty() && panel.raidLog.isNullOrEmpty())

    val moveTray: PanelVM.Location?
        get() {
            if (!header.human) return null
            if (header.phase != "combat_move" && header.phase != "noncombat") return null
            if (deciding) return null
            val loc = panel.location ?: return null
            return if (loc.canSelect || ordersAt(loc.id).isNotEmpty()) loc else null
        }

    fun ordersAt(id: String): List<PanelVM.Move> =
        panel.moves.orEmpty().filter { it.to == id || it.from == id }
}

@Serializable
data class RouteVM(
    val stops: List<Stop> = emptyList(),
    val dest: List<Dest> = emptyList(),
    val picked: String? = null,
    val lastOrder: String? = null,
    val orders: Int = 0,
) {
    @Serializable data class Stop(val id: String, val label: String)
    @Serializable data class Dest(val id: String, val name: String, val label: String, val attack: Boolean = false)
}

@Serializable
data class OnlineVM(
    val gameId: String = "",
    val name: String = "",
    val status: String = "active",
    val version: Int = 0,
    val holdsTurn: Boolean = false,
    val players: Int = 2,
    val turnHours: Double = 24.0,
    val waitingFor: Waiting? = null,
    val deadline: Double? = null,
    val mine: List<String> = emptyList(),
    val sending: Boolean = false,
    val outbox: List<Outgoing> = emptyList(),
    val advancing: Boolean? = null,
    val advanceWait: Double? = null,
    val offline: Offline? = null,
    val roster: List<RosterEntry> = emptyList(),
) {
    @Serializable data class Waiting(val player: String? = null, val power: String)
    /** `action` and `expect` are JSON text. A phase advance carries `expect` (phase, round, active power), so the server
     *  ignores a second press of the same advance (bridge.ts `Outgoing`). */
    @Serializable data class Outgoing(val seq: Int, val kind: String, val requestId: String, val action: String? = null, val expect: String? = null)
    @Serializable data class Offline(val title: String, val body: String)
    @Serializable data class RosterEntry(val power: String, val name: String, val player: String, val you: Boolean = false, val cpu: Boolean = false, val joined: Boolean = false)
}

@Serializable
data class Header(
    val active: String,
    val name: String,
    val team: String,
    val season: String,
    val phase: String,
    val phaseLabel: String,
    val round: Int,
    val turnLimit: Int,
    val credits: Int,
    val income: Int,
    val axis: Int,
    val allies: Int,
    val vpTarget: Int,
    val winter: Boolean,
    val human: Boolean,
    val bot: Boolean,
    val canUndo: Boolean,
    val watch3d: Boolean,
    val battleView: String? = "2d",
    val phases: List<Phase> = emptyList(),
    val winner: String? = null,
    val winReason: String? = null,
    val warId: String? = null,
    val vpPending: List<String>? = null,
) {
    @Serializable data class Phase(val id: String, val label: String)
}

@Serializable
data class MapVM(
    val owners: Map<String, String> = emptyMap(),
    val selected: String? = null,
    val sources: List<String> = emptyList(),
    val targets: List<String> = emptyList(),
    val battles: List<String> = emptyList(),
    val warn: List<String> = emptyList(),
    val costs: Map<String, Int> = emptyMap(),
    val arrows: List<Arrow> = emptyList(),
    val stacks: List<Stack> = emptyList(),
    val facilities: List<Facility> = emptyList(),
    val frozen: Boolean = false,
    val barriersOn: Boolean = true,
    val canals: List<Canal> = emptyList(),
) {
    @Serializable
    data class Arrow(
        val from: String,
        val to: String,
        val color: String,
        val n: Int,
        val plan: Boolean,
        val owner: String? = null,
        val cargo: Map<String, Int>? = null,
        val aboard: Map<String, Int>? = null,
    )
    @Serializable data class Stack(val loc: String, val owner: String, val type: String, val n: Int, val dmg: Int, val cargo: Int)
    @Serializable data class Facility(val id: String, val capacity: Int, val max: Int, val damage: Int)
    @Serializable data class Canal(val id: String, val owner: String, val open: Boolean)
}

@Serializable data class OrderOdds(val win: Double, val draw: Double, val lose: Double)
@Serializable data class Odds(val win: Double, val draw: Double, val lose: Double, val rounds: Double, val attLoss: Double, val defLoss: Double)

@Serializable
data class PanelVM(
    val help: String = "",
    val moveHint: MoveHint? = null,
    val advanceAsk: AdvanceAsk? = null,
    val researchResult: ResearchResult? = null,
    val research: List<Research>? = null,
    val shop: Shop? = null,
    val battles: List<Battle>? = null,
    val raids: List<Raid>? = null,
    val raidLog: List<RaidResult>? = null,
    val bombard: List<Bombard>? = null,
    val deploy: Deploy? = null,
    val moves: List<Move>? = null,
    val unlanded: List<Unlanded>? = null,
    val location: Location? = null,
    val plan: Plan? = null,
    val boardAsk: BoardAsk? = null,
    val report: Report? = null,
    val luck: List<PowerLuck>? = null,
) {
    @Serializable data class Research(val n: Int, val title: String, val enabled: Boolean)
    @Serializable data class ShopRow(val unit: String, val label: String, val stats: String, val cost: Int, val count: Int, val canBuy: Boolean)
    @Serializable data class Facility(val id: String, val name: String, val capacity: String, val damage: Int, val repair: Int)
    @Serializable data class Shop(val capacity: Int, val room: Int, val reserve: Int, val buildCost: Int, val rows: List<ShopRow>, val facilities: List<Facility>, val building: Boolean, val canBuild: Boolean)
    @Serializable data class Battle(val loc: String, val name: String, val attackers: String, val defenders: String, val win: Double? = null)
    @Serializable data class BombardOption(val loc: String, val name: String)
    @Serializable data class Bombard(val shipId: String, val ship: String, val pick: String? = null, val options: List<BombardOption>)
    @Serializable data class Raid(val unitId: String, val name: String)
    @Serializable data class DeployType(val unit: String, val label: String, val count: Int, val selected: Boolean)
    @Serializable data class Capacity(val id: String, val name: String, val left: Int, val of: Int)
    @Serializable data class DeploySea(val id: String, val name: String, val ok: Boolean, val reason: String? = null)
    @Serializable data class DeployOption(val hub: String, val name: String, val left: Int, val of: Int, val ok: Boolean, val reason: String? = null, val seas: List<DeploySea> = emptyList())
    @Serializable data class DeploySelected(val unit: String, val label: String, val count: Int, val ship: Boolean)
    @Serializable data class Deploy(val types: List<DeployType>, val capacity: List<Capacity>, val hint: String? = null, val selected: DeploySelected? = null, val options: List<DeployOption> = emptyList())
    @Serializable data class Move(val index: Int, val text: String, val sub: String, val odds: OrderOdds? = null, val trip: String? = null, val assault: String? = null, val from: String? = null, val to: String? = null, val step: Int = 0)
    @Serializable data class AutoLoad(val transportId: String, val optionId: String, val from: String, val fromName: String, val text: String, val cost: Int, val shores: Int)
    @Serializable data class Unlanded(val loc: String, val text: String)
    @Serializable data class UnitRow(val key: String, val owner: String, val type: String, val label: String, val detail: String, val stats: String, val selected: Int, val max: Int, val movable: Boolean, val mine: Boolean)
    @Serializable data class Location(val id: String, val name: String, val subtitle: String, val barriers: List<String> = emptyList(), val rows: List<UnitRow> = emptyList(), val power: List<String> = emptyList(), val canSelect: Boolean = false, val ukAvailable: Boolean = false, val ukOn: Boolean = false, val picked: Int = 0, val autoLoad: List<AutoLoad> = emptyList())
    @Serializable data class OrderItem(val unit: String, val label: String)
    @Serializable data class RaidPlan(val on: Boolean, val canFight: Boolean, val capacity: Int, val max: Int, val damage: Int, val guns: Int)
    @Serializable data class RaidResult(val name: String, val text: String, val lost: Boolean)
    @Serializable data class Plan(val name: String, val army: String, val legal: Boolean, val keepLand: Boolean, val order: List<OrderItem> = emptyList(), val odds: Odds? = null, val raid: RaidPlan? = null, val soloHint: Boolean? = null, val seaFirst: Boolean? = null)
    @Serializable data class BoardOption(val id: String, val text: String)
    @Serializable data class BoardAsk(val name: String, val cargo: String, val options: List<BoardOption> = emptyList())
    @Serializable data class Report(val name: String, val lines: List<String>)
    @Serializable data class ResearchDie(val roll: Int, val hit: Boolean, val name: String? = null, val text: String? = null)
    @Serializable data class ResearchResult(val power: String, val name: String, val cost: Int, val attempts: List<ResearchDie>)
    @Serializable data class AdvanceAsk(val title: String, val body: String, val confirm: String)
    @Serializable data class PowerLuck(val power: String, val name: String, val dice: Int, val hits: Int, val expected: Double, val luck: Double)
    @Serializable data class MoveHintLegend(val kind: String, val text: String)
    @Serializable data class MoveHint(
        val title: String = "",
        val step: Int = 0,
        val steps: List<String> = emptyList(),
        val legend: List<MoveHintLegend> = emptyList(),
        val note: String = "",
    )
}

@Serializable data class RetreatDest(val id: String, val name: String)

@Serializable
data class BattleVM(
    val luck: LuckSet,
    val rows: Sides<List<Row>>,
    val hits: Sides<Hits>,
    val loss: Losses,
    val loc: String,
    val name: String,
    val attacker: String,
    val defender: String,
    val sea: Boolean,
    val amphib: Boolean,
    val pending: Boolean,
    val canRetreat: Boolean,
    val keepLand: Boolean,
    val retreatTo: List<RetreatDest> = emptyList(),
    val canSubmerge: Int = 0,
    val canSubmergeDef: Int = 0,
    val round: Int = 0,
    val attUnits: List<Units> = emptyList(),
    val defUnits: List<Units> = emptyList(),
    val odds: Odds? = null,
    val last: Round? = null,
    val result: String? = null,
    val next: String? = null,
) {
    @Serializable data class Units(val key: String, val owner: String, val type: String, val label: String, val need: Int, val n: Int, val damaged: Boolean)
    @Serializable data class Die(val id: Int, val need: Int, val roll: Int, val type: String, val owner: String, val hit: Boolean)
    @Serializable data class Opening(val id: Int, val label: String, val attacker: Boolean, val dice: List<Die>, val lost: String)
    @Serializable data class Round(val n: Int, val pre: List<Opening> = emptyList(), val att: List<Die> = emptyList(), val def: List<Die> = emptyList(), val attLost: String = "", val defLost: String = "")
    @Serializable data class RowDie(val id: Int, val need: Int, val roll: Int, val hit: Boolean, val target: String? = null)
    @Serializable data class Row(val id: String, val type: String, val owner: String, val label: String, val need: Int, val dmg: Int, val hp: Int, val fate: String? = null, val support: Boolean = false, val rolls: List<RowDie> = emptyList())
    @Serializable data class Sides<T>(val att: T, val def: T)
    @Serializable data class Hits(val round: Int, val total: Int, val wasted: Int, val wastedTotal: Int)
    @Serializable data class Loss(val units: Int, val damaged: Int, val cost: Int, val atk: Int, val def: Int)
    @Serializable data class Losses(val round: Sides<Loss>? = null, val battle: Sides<Loss>? = null, val multi: Boolean = false)
    @Serializable data class Luck(val dice: Int, val hits: Int, val expected: Double, val luck: Double)
    @Serializable data class LuckSet(val round: Sides<Luck>? = null, val battle: Sides<Luck>? = null)
}

@Serializable
data class ChatVM(
    val note: String? = null,
    val canSend: Boolean = true,
    val players: List<Player> = emptyList(),
    val reportEmail: String = "",
    val error: String? = null,
    val sent: Int = 0,
    val speakers: List<Speaker> = emptyList(),
    @SerialName("as") val asPower: String? = null,
    val team: String? = null,
    val max: Int = 300,
    val unread: Int = 0,
    val last: Int = 0,
    val messages: List<Message> = emptyList(),
) {
    @Serializable data class Speaker(val id: String, val name: String)
    @Serializable data class Message(val id: Int, val round: Int, val power: String, val channel: String, val text: String, val own: Boolean, val author: String? = null, val player: String? = null)
    @Serializable data class Player(val power: String = "", val alias: String)
}

@Serializable
data class DiaryVM(
    val powers: List<String> = emptyList(),
    val rounds: List<Int> = emptyList(),
    val power: String? = null,
    val round: Int = 0,
    val moves: Boolean = false,
    val turns: List<Turn> = emptyList(),
) {
    @Serializable data class Item(val id: Int, val kind: String, val text: String, val loc: String? = null, val result: String? = null)
    @Serializable data class Turn(val id: Int, val round: Int, val power: String, val items: List<Item> = emptyList())
}

@Serializable
data class ReplayItem(
    val replay: Replay,
    val outcome: String,
    val scene2d: Scene2D? = null,
) {
    @Serializable data class Unit(val id: String, val type: String, val owner: String, val side: String, val dmg: Int, val atk: Int? = null, val def: Int? = null)
    @Serializable data class Beat(val round: Int, val kind: String, val shooterId: String, val shooterType: String, val shooterSide: String, val targetId: String, val targetType: String, val targetSide: String, val need: Int, val roll: Int, val hit: Boolean, val destroyed: Boolean)
    @Serializable data class Round(val round: Int, val beats: List<Beat>)
    @Serializable data class Replay(
        val key: String,
        val loc: String,
        val name: String,
        val terrain: String,
        val attackerOwner: String,
        val defenderOwner: String,
        val sea: Boolean,
        val amphib: Boolean,
        val bearing: Int? = null,
        val atkEast: Boolean? = null,
        val units: List<Unit> = emptyList(),
        val rounds: List<Round> = emptyList(),
        val seed: Long = 0,
    )
}

@Serializable
data class Scene2D(
    val w: Double,
    val h: Double,
    val dur: Double,
    val diceLead: Double = 0.0,
    val sea: Boolean = false,
    val name: String = "",
    val bg: String = "",
    val overlay: List<Op> = emptyList(),
    val actors: List<Actor> = emptyList(),
    val shots: List<Shot> = emptyList(),
    val rolls: List<Roll> = emptyList(),
    val banners: List<Banner> = emptyList(),
) {
    @Serializable
    data class Op(
        val k: String,
        val x: Double? = null, val y: Double? = null, val w: Double? = null, val h: Double? = null,
        val r: Double? = null, val rx: Double? = null, val ry: Double? = null, val rot: Double? = null,
        val a: Double? = null, val sw: Double? = null, val a0: Double? = null, val a1: Double? = null,
        val f: String? = null, val s: String? = null, val c0: String? = null, val c1: String? = null,
        val p: List<Double>? = null,
        val c: Boolean? = null, val vertical: Boolean? = null,
    )
    @Serializable data class Key(val t: Double, val x: Double, val y: Double)
    @Serializable data class Fly(val rx: Double, val ry: Double, val w: Double, val ph: Double)
    @Serializable data class Actor(
        val id: String, val type: String, val owner: String, val side: String, val color: String,
        val face: Int, val air: Boolean, val sea: Boolean, val counts: Boolean, val sc: Double,
        val atk: Int, val def: Int, val dmg: Int,
        val fly: Fly? = null, val path: List<Key> = emptyList(),
        val hurtAt: Double? = null, val dieAt: Double? = null,
    )
    @Serializable data class Shot(
        val kind: String, val t0: Double, val t1: Double,
        val from: List<Double>, val to: List<Double>,
        val hit: Boolean, val kill: Boolean, val big: Boolean, val water: Boolean,
        val shooter: String, val target: String, val arc: Double = 0.0,
    )
    @Serializable data class Roll(val t: Double, val id: Int, val round: Int, val shooter: String, val owner: String, val side: String, val need: Int, val roll: Int, val hit: Boolean)
    @Serializable data class Banner(val t: Double, val text: String)
}

@Serializable
data class WarReportVM(
    val teams: List<Team> = emptyList(),
    val powers: List<Power> = emptyList(),
    val abilities: Boolean? = null,
    val lendLease: LendLease? = null,
    val tech: List<Tech>? = null,
    val history: List<Point> = emptyList(),
    val luck: List<PanelVM.PowerLuck> = emptyList(),
    val profit: List<Profit>? = null,
    val recaps: Recaps? = null,
) {
    @Serializable data class Team(val team: String, val vp: Int, val vpToWin: Int, val income: Int, val regions: Int, val hubs: Int, val value: Int, val land: Int, val air: Int, val sea: Int)
    @Serializable data class Power(val id: String, val name: String, val team: String, val active: Boolean, val income: Int, val credits: Int, val regions: Int, val vp: Int, val hubs: Int, val units: Int, val value: Int, val capital: Boolean, val byType: Map<String, Int> = emptyMap())
    @Serializable data class Tech(val id: String, val known: List<Item> = emptyList(), val secret: List<Item> = emptyList(), val mine: Boolean = false)
    @Serializable data class Item(val id: String, val name: String, val text: String, val counter: String = "")
    @Serializable data class Point(val round: Int, val power: String, val income: Int, val regions: Int, val value: Int, val vp: Int, val luck: Double)
    @Serializable data class LendRoute(val id: String, val name: String, val to: String, val why: String, val open: Boolean)
    @Serializable data class LendLease(val bonus: Int, val ukAid: Int, val ruAid: Int, val aid: Int, val routes: List<LendRoute>)
    @Serializable data class Profit(val power: String, val name: String, val battles: Int, val net: Int, val loot: Int, val total: Int)
    @Serializable data class RecapCard(val id: String, val title: String, val place: String, val headline: String, val detail: String, val tone: String, val round: Int)
    @Serializable data class RecapRegion(val place: String, val span: String, val attackers: String, val battles: Int, val rounds: Int, val dice: Int, val valueLost: Int, val unitsValue: Int)
    @Serializable data class Recaps(val cards: List<RecapCard> = emptyList(), val regions: List<RecapRegion> = emptyList(), val battles: Int = 0)
}

@Serializable
data class FinishedWar(
    val id: String,
    val finishedAt: String,
    val power: String,
    val team: String,
    val result: String, // "win" | "loss" | "draw"
    val rounds: Int,
    val winner: String,
    val reason: String,
    val html: String? = null,
)

data class Record3(var wins: Int = 0, var losses: Int = 0, var draws: Int = 0) {
    val played: Int get() = wins + losses + draws
    val text: String get() = if (draws > 0) "$wins–$losses–$draws" else "$wins–$losses"
    fun add(result: String) {
        when (result) {
            "win" -> wins++
            "loss" -> losses++
            else -> draws++
        }
    }
}

@Serializable
data class Rulebook(val chapters: List<Chapter> = emptyList()) {
    @Serializable data class Chapter(val id: String, val title: String, val summary: String, val blocks: List<Block> = emptyList())
    @Serializable data class Block(
        val k: String,
        val text: String? = null,
        val items: List<String>? = null,
        val head: List<String>? = null,
        val rows: List<List<String>>? = null,
        val tone: String? = null,
    )
}
