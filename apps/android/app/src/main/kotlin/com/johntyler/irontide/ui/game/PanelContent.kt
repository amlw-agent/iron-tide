package com.johntyler.irontide.ui.game

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Undo
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.johntyler.irontide.engine.FinishedWar
import com.johntyler.irontide.engine.GameStore
import com.johntyler.irontide.engine.GameVM
import com.johntyler.irontide.engine.PanelVM
import com.johntyler.irontide.ui.theme.BrassButton
import com.johntyler.irontide.ui.theme.COIN_MARKER
import com.johntyler.irontide.ui.theme.CoinText
import com.johntyler.irontide.ui.theme.IronCard
import com.johntyler.irontide.ui.theme.IronTheme
import com.johntyler.irontide.ui.theme.OddsBar
import com.johntyler.irontide.ui.theme.PieceIcon
import com.johntyler.irontide.ui.theme.PowerDot
import com.johntyler.irontide.ui.theme.Tokens
import java.util.Locale
import kotlin.math.roundToInt

/** Turn-phase command panel (research, purchase, moves, combat, deploy) and location details. */
@Composable
fun PanelContent(
    store: GameStore,
    game: GameVM,
    modifier: Modifier = Modifier,
    showsLocation: Boolean = true,
    onReport: (() -> Unit)? = null,
    onOpenFinalReport: ((FinishedWar) -> Unit)? = null,
) {
    val prefersLocationFirst = game.header.phase in com.johntyler.irontide.ui.layout.MOVE_PHASES && (game.panel.location?.canSelect == true)

    Column(verticalArrangement = Arrangement.spacedBy(10.dp), modifier = modifier.fillMaxWidth()) {
        val winner = game.header.winner
        if (winner != null) {
            WinnerCard(store, game, winner, onReport, onOpenFinalReport)
        } else {
            val pending = game.header.vpPending.orEmpty()
            if (pending.isNotEmpty()) {
                IronCard {
                    Text("Victory pending end of round", fontWeight = FontWeight.Bold, fontSize = 15.sp, color = IronTheme.text)
                    Text(
                        "${pending.joinToString(" and ")} hold ${game.header.vpTarget} victory points. The round finishes first; they win only if they still hold the threshold when it ends.",
                        fontSize = 12.sp,
                        color = IronTheme.dim,
                    )
                }
            }
            game.panel.plan?.let { PlanCard(store, it) }
            game.panel.boardAsk?.let { BoardAskCard(store, it) }
            val location = game.panel.location
            if (showsLocation && location != null && prefersLocationFirst) {
                LocationCard(store, game, location)
                PhaseCard(store, game)
            } else {
                PhaseCard(store, game)
                if (showsLocation && location != null) LocationCard(store, game, location)
            }
            if (showsLocation) {
                game.route?.let { route ->
                    IronCard { MoveRouteView(store = store, route = route, selected = game.map.selected) }
                }
            }
        }

        val luck = game.panel.luck.orEmpty()
        if (luck.isNotEmpty()) {
            IronCard {
                Text("LUCK OF THE WAR", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.dim)
                for (l in luck) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                        PowerDot(l.power, size = 8.dp)
                        Text(l.name, fontSize = 12.sp, color = IronTheme.text, modifier = Modifier.weight(1f))
                        Text(String.format(Locale.US, "%d hits / %.1f exp", l.hits, l.expected), fontSize = 10.sp, color = IronTheme.dim)
                        val tone = when {
                            l.luck > 0.05 -> IronTheme.hit
                            l.luck < -0.05 -> IronTheme.miss
                            else -> IronTheme.dim
                        }
                        Text(String.format(Locale.US, "%s%.1f", if (l.luck > 0.05) "+" else "", l.luck), fontSize = 12.sp, fontWeight = FontWeight.Bold, color = tone)
                    }
                }
            }
        }

        game.panel.report?.let { r ->
            IronCard {
                Text("LAST BATTLE · ${r.name}", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.dim)
                for (line in r.lines) Text(line, fontSize = 12.sp, color = IronTheme.dim)
            }
        }
    }
}

@Composable
private fun WinnerCard(
    store: GameStore,
    game: GameVM,
    winner: String,
    onReport: (() -> Unit)?,
    onOpenFinalReport: ((FinishedWar) -> Unit)?,
) {
    IronCard {
        Text(
            if (winner == "draw") "A draw" else "$winner win!",
            fontFamily = FontFamily.Serif,
            fontSize = 22.sp,
            fontWeight = FontWeight.Bold,
            color = IronTheme.brass,
        )
        if (!game.header.winReason.isNullOrBlank()) Text(game.header.winReason, fontSize = 13.sp, color = IronTheme.dim)
        val warId = game.header.warId
        val finished = if (warId != null) store.profile.war(warId) else null
        if (finished?.html != null && onOpenFinalReport != null) {
            BrassButton(onClick = { onOpenFinalReport(finished) }, modifier = Modifier.fillMaxWidth()) { Text("Final war report") }
        }
        if (onReport != null) {
            BrassButton(onClick = onReport, modifier = Modifier.fillMaxWidth()) { Text("War report") }
        }
        BrassButton(onClick = { store.send("kind" to "quit") }, prominent = true, modifier = Modifier.fillMaxWidth()) { Text("New game") }
    }
}

@Composable
private fun PhaseCard(store: GameStore, game: GameVM) {
    IronCard {
        if (game.header.bot || game.header.canUndo) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                if (game.header.bot) {
                    CircularProgressIndicator(modifier = Modifier.size(14.dp), strokeWidth = 2.dp, color = IronTheme.brass)
                    Text("${game.header.name} is moving…", fontSize = 12.sp, color = IronTheme.dim)
                }
                Spacer(Modifier.weight(1f))
                if (game.header.canUndo) {
                    BrassButton(onClick = { store.send("kind" to "undo") }, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                        Icon(Icons.AutoMirrored.Filled.Undo, contentDescription = "Undo", modifier = Modifier.size(15.dp))
                        Spacer(Modifier.width(4.dp))
                        Text("Undo", fontSize = 12.sp)
                    }
                }
            }
        }
        if (game.header.human) {
            if (game.panel.help.isNotBlank()) Text(game.panel.help, fontSize = 12.sp, color = IronTheme.dim)
            when (game.header.phase) {
                "research" -> ResearchControls(store, game.panel.research.orEmpty())
                "purchase" -> game.panel.shop?.let { PurchaseControls(store, game.header.active, it) }
                "combat" -> {
                    CombatControls(store, game)
                    PlannedOrders(store, game.panel.moves.orEmpty())
                }
                "deploy" -> {
                    game.panel.deploy?.let { DeployControls(store, game.header.active, it) }
                    PlannedOrders(store, game.panel.moves.orEmpty())
                }
                else -> {
                    MovePhaseControls(store, game)
                    PlannedOrders(store, game.panel.moves.orEmpty())
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun ResearchControls(store: GameStore, rows: List<PanelVM.Research>) {
    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        for (r in rows) {
            BrassButton(onClick = { store.send("kind" to "research", "attempts" to r.n) }, enabled = r.enabled) {
                Text(r.title, fontSize = 13.sp)
            }
        }
    }
}

@Composable
private fun PurchaseControls(store: GameStore, activePower: String, shop: PanelVM.Shop) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        BrassButton(onClick = { store.send("kind" to "endPhase") }, prominent = true, modifier = Modifier.fillMaxWidth()) {
            Text("Done buying")
        }
        Text("Bought ${shop.reserve} of ${shop.capacity} · ${shop.room} more can be deployed", fontSize = 11.sp, color = IronTheme.dim)
        for (row in shop.rows) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                PieceIcon(owner = activePower, type = row.unit, size = 24.dp)
                Column(modifier = Modifier.weight(1f)) {
                    Text(row.label, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = IronTheme.text)
                    CoinText("${row.cost}$COIN_MARKER · ${row.stats}", fontSize = 11.sp, color = IronTheme.dim)
                }
                UnitStepper(
                    count = row.count,
                    minusEnabled = row.count > 0,
                    plusEnabled = row.canBuy,
                    onMinus = { store.send("kind" to "unbuy", "unit" to row.unit) },
                    onPlus = { store.send("kind" to "buy", "unit" to row.unit) },
                )
            }
        }
        Text("Industrial facilities", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.dim, modifier = Modifier.padding(top = 6.dp))
        for (f in shop.facilities) {
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                Text(f.name, fontSize = 13.sp, color = IronTheme.text, modifier = Modifier.weight(1f).clickable { store.focusOn(f.id) })
                Text(f.capacity, fontSize = 12.sp, color = if (f.damage > 0) IronTheme.bad else IronTheme.dim)
                if (f.damage > 0) {
                    Spacer(Modifier.width(8.dp))
                    BrassButton(
                        onClick = { store.send("kind" to "repair", "at" to f.id, "points" to f.repair) },
                        enabled = f.repair >= 1,
                        contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                    ) {
                        CoinText("Repair ${f.repair}$COIN_MARKER", fontSize = 11.sp)
                    }
                }
            }
        }
        BrassButton(
            onClick = { store.send("kind" to "toggleBuild") },
            on = shop.building,
            enabled = shop.canBuild,
            modifier = Modifier.fillMaxWidth(),
        ) {
            if (shop.building) Text("Cancel, or tap a territory")
            else CoinText("Build a facility · ${shop.buildCost}$COIN_MARKER")
        }
    }
}

@Composable
private fun UnitStepper(count: Int, minusEnabled: Boolean, plusEnabled: Boolean, onMinus: () -> Unit, onPlus: () -> Unit) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
        BrassButton(onClick = onMinus, enabled = minusEnabled, contentPadding = PaddingValues(0.dp), modifier = Modifier.size(34.dp)) {
            Icon(Icons.Default.Remove, contentDescription = "Fewer", modifier = Modifier.size(16.dp))
        }
        Text("$count", fontSize = 13.sp, fontWeight = FontWeight.Bold, color = IronTheme.text, textAlign = TextAlign.Center, modifier = Modifier.width(24.dp), maxLines = 1)
        BrassButton(onClick = onPlus, enabled = plusEnabled, contentPadding = PaddingValues(0.dp), modifier = Modifier.size(34.dp)) {
            Icon(Icons.Default.Add, contentDescription = "More", modifier = Modifier.size(16.dp))
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun CombatControls(store: GameStore, game: GameVM) {
    val battles = game.panel.battles.orEmpty()
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (battles.isEmpty()) Text("No battles pending.", fontSize = 12.sp, color = IronTheme.dim)
        for (b in battles) {
            BrassButton(
                onClick = { store.focusOn(b.loc); store.send("kind" to "openBattle", "loc" to b.loc) },
                modifier = Modifier.fillMaxWidth(),
                contentPadding = PaddingValues(10.dp),
            ) {
                Column(modifier = Modifier.fillMaxWidth(), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                        Text(b.name, fontSize = 13.sp, fontWeight = FontWeight.Bold)
                        b.win?.let { w ->
                            Text("${(w * 100).roundToInt()}% win", fontSize = 12.sp, color = if (w > 0.5) IronTheme.good else IronTheme.bad)
                        }
                    }
                    Text("${b.attackers}  vs  ${b.defenders}", fontSize = 11.sp, color = IronTheme.dim)
                }
            }
        }
        for (c in game.panel.bombard.orEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("${c.ship} can shell only one landing. Choose which, before any battle is fought:", fontSize = 11.sp, color = IronTheme.dim)
                FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    for (o in c.options) {
                        BrassButton(onClick = { store.send("kind" to "bombardTarget", "shipId" to c.shipId, "loc" to o.loc) }, on = c.pick == o.loc) {
                            Text(o.name, fontSize = 12.sp)
                        }
                    }
                }
            }
        }
        for (r in game.panel.raidLog.orEmpty()) {
            Column {
                Text("Bombing raid on ${r.name}", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = IronTheme.text)
                Text(r.text, fontSize = 11.sp, color = if (r.lost) IronTheme.bad else IronTheme.dim)
            }
        }
        for (r in game.panel.raids.orEmpty()) {
            BrassButton(onClick = { store.send("kind" to "raid", "unitId" to r.unitId) }, modifier = Modifier.fillMaxWidth()) {
                Text("Bombing raid on the facility at ${r.name}", fontSize = 12.sp)
            }
        }
        BrassButton(
            onClick = { store.send("kind" to "endPhase") },
            prominent = true,
            enabled = battles.isEmpty(),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Text(if (battles.isEmpty()) "Continue" else "Resolve battles first")
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DeployControls(store: GameStore, activePower: String, d: PanelVM.Deploy) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        if (d.types.isEmpty()) Text("Nothing in reserve.", fontSize = 12.sp, color = IronTheme.dim)
        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            for (t in d.types) {
                BrassButton(
                    onClick = { store.send("kind" to "deployType", "unit" to t.unit) },
                    on = t.selected,
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                ) {
                    PieceIcon(owner = activePower, type = t.unit, size = 22.dp)
                    Spacer(Modifier.width(6.dp))
                    Column {
                        Text(t.label, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                        Text("×${t.count}", fontSize = 11.sp, color = if (t.selected) IronTheme.brass else IronTheme.dim)
                    }
                }
            }
        }
        val sel = d.selected
        if (sel != null) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .background(IronTheme.brass.copy(alpha = 0.14f), RoundedCornerShape(9.dp))
                    .border(1.dp, IronTheme.brass.copy(alpha = 0.6f), RoundedCornerShape(9.dp))
                    .padding(10.dp),
            ) {
                PieceIcon(owner = activePower, type = sel.unit, size = 22.dp)
                Column {
                    Text("Deploying ${sel.label}", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.text)
                    Text("${sel.count} left in reserve", fontSize = 11.sp, color = IronTheme.brass)
                }
            }
            for (o in d.options) {
                Column(
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .alpha(if (o.ok) 1f else 0.55f)
                        .background(IronTheme.ink2, RoundedCornerShape(10.dp))
                        .border(1.dp, IronTheme.line, RoundedCornerShape(10.dp))
                        .let { mod ->
                            if (!sel.ship && o.ok) mod.clickable { store.send("kind" to "deployAt", "hub" to o.hub) } else mod
                        }
                        .padding(10.dp),
                ) {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                        Text(o.name, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.text)
                        Text(if (o.ok) "${o.left}/${o.of} left" + if (!sel.ship) " · Place ›" else "" else (o.reason ?: "Full"), fontSize = 11.sp, color = if (o.ok) IronTheme.brass else IronTheme.dim)
                    }
                    if (o.seas.isNotEmpty()) {
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                            for (z in o.seas) {
                                BrassButton(
                                    onClick = { store.send("kind" to "deployAt", "hub" to o.hub, "sea" to z.id) },
                                    enabled = o.ok && z.ok,
                                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                                ) {
                                    Text((if (sel.ship) z.name else "Carrier in ${z.name}") + (z.reason?.let { " · $it" } ?: ""), fontSize = 11.sp)
                                }
                            }
                        }
                    }
                }
            }
        }
        EndTurnButton(title = "End turn", warning = null, onConfirm = { store.send("kind" to "endPhase") })
    }
}

@Composable
private fun MovePhaseControls(store: GameStore, game: GameVM) {
    val unlanded = game.panel.unlanded.orEmpty()
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        game.panel.moveHint?.let { hint ->
            Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                if (hint.title.isNotBlank()) {
                    Text(hint.title, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.text)
                }
                hint.steps.forEachIndexed { idx, stepText ->
                    val active = idx == hint.step
                    Text(
                        "${idx + 1}. $stepText",
                        fontSize = 11.5.sp,
                        fontWeight = if (active) FontWeight.SemiBold else FontWeight.Normal,
                        color = if (active) IronTheme.brass else IronTheme.dim,
                    )
                }
                if (hint.note.isNotBlank()) {
                    Text(hint.note, fontSize = 11.sp, color = IronTheme.dim)
                }
            }
        }
        EndTurnButton(
            title = if (game.header.phase == "combat_move") "Go to combat" else "Finish moves",
            warning = if (unlanded.isEmpty()) null else "Yes, lose ${unlanded.size} aircraft",
            onConfirm = { store.send("kind" to "endPhase") },
        )
        if (unlanded.isNotEmpty()) {
            Text("Aircraft still to land", fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.bad)
            Text("Sail a carrier with free deck space to the aircraft to catch them, or they are lost.", fontSize = 11.sp, color = IronTheme.dim)
            for (u in unlanded) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier.clickable { store.focusOn(u.loc); store.tap(u.loc) }.padding(vertical = 2.dp),
                ) {
                    Icon(Icons.Default.Warning, contentDescription = null, tint = IronTheme.bad, modifier = Modifier.size(14.dp))
                    Text(u.text, fontSize = 12.sp, color = IronTheme.text)
                }
            }
        }
    }
}

private data class OrderBlock(val id: String, val trip: String?, val assault: String?, val moves: List<PanelVM.Move>)

@Composable
private fun PlannedOrders(store: GameStore, moves: List<PanelVM.Move>) {
    if (moves.isEmpty()) return
    val blocks = remember(moves) {
        val out = mutableListOf<OrderBlock>()
        for (m in moves) {
            val last = out.lastOrNull()
            when {
                m.trip != null && last?.trip == m.trip -> out[out.lastIndex] = last.copy(moves = last.moves + m)
                m.assault != null && last?.assault == m.assault -> out[out.lastIndex] = last.copy(moves = last.moves + m)
                else -> out.add(OrderBlock("${m.index}", m.trip, m.assault, listOf(m)))
            }
        }
        out
    }
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text("Planned orders", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.dim)
        for (b in blocks) {
            when {
                b.trip != null -> {
                    Column(
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(IronTheme.brass.copy(alpha = 0.08f), RoundedCornerShape(8.dp))
                            .border(1.dp, IronTheme.brass.copy(alpha = 0.4f), RoundedCornerShape(8.dp))
                            .padding(6.dp),
                    ) {
                        Text(b.trip, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.brass)
                        Text("Cancelling a step cancels the steps after it", fontSize = 10.sp, color = IronTheme.dim)
                        for (m in b.moves) OrderRow(store, m)
                    }
                }
                b.assault != null -> {
                    Column(
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(Color(0x1AB3402F), RoundedCornerShape(8.dp))
                            .border(1.dp, Color(0x88B3402F), RoundedCornerShape(8.dp))
                            .padding(6.dp),
                    ) {
                        Text(b.assault, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = Color(0xFFE07A6B))
                        BrassButton(
                            onClick = { store.send("kind" to "cancelOrder", "indices" to b.moves.map { it.index }) },
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                        ) {
                            Text("Cancel all ${b.moves.size} attack orders", fontSize = 11.sp)
                        }
                        for (m in b.moves) OrderRow(store, m)
                    }
                }
                else -> for (m in b.moves) OrderRow(store, m)
            }
        }
    }
}

@Composable
private fun OrderRow(store: GameStore, m: PanelVM.Move) {
    Column(
        verticalArrangement = Arrangement.spacedBy(4.dp),
        modifier = Modifier
            .fillMaxWidth()
            .background(IronTheme.ink.copy(alpha = 0.5f), RoundedCornerShape(8.dp))
            .padding(horizontal = 8.dp, vertical = 5.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
            if (m.step > 0) {
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier.size(20.dp).clip(CircleShape).background(IronTheme.brass.copy(alpha = 0.35f)),
                ) {
                    Text("${m.step}", fontSize = 10.sp, fontWeight = FontWeight.Bold, color = IronTheme.text)
                }
            }
            Column(modifier = Modifier.weight(1f)) {
                Text(m.text, fontSize = 12.sp, color = IronTheme.text)
                if (m.sub.isNotBlank()) Text(m.sub, fontSize = 10.sp, color = IronTheme.dim)
            }
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .size(Tokens.minTarget.dp)
                    .clickable { store.send("kind" to "cancelOrder", "index" to m.index) },
            ) {
                Icon(
                    Icons.Default.Close,
                    contentDescription = "Cancel ${m.text}",
                    tint = IronTheme.dim,
                    modifier = Modifier.size(18.dp),
                )
            }
        }
        m.odds?.let { OddsBar(it.win, it.draw, it.lose) }
    }
}

@Composable
private fun BoardAskCard(store: GameStore, ask: PanelVM.BoardAsk) {
    Column(
        verticalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier
            .fillMaxWidth()
            .background(IronTheme.paper, RoundedCornerShape(12.dp))
            .padding(14.dp),
    ) {
        Text("Load onto which transport?", fontWeight = FontWeight.Bold, fontSize = 15.sp, color = IronTheme.paperInk)
        Text("${ask.cargo} into ${ask.name}", fontSize = 12.sp, color = IronTheme.paperInk)
        for (o in ask.options) {
            BrassButton(
                onClick = { store.send("kind" to "boardPick", "transportId" to o.id) },
                modifier = Modifier.fillMaxWidth(),
                contentPadding = PaddingValues(horizontal = 10.dp, vertical = 10.dp),
            ) {
                Text(o.text, fontSize = 12.sp, modifier = Modifier.fillMaxWidth())
            }
        }
        BrassButton(onClick = { store.send("kind" to "boardCancel") }) { Text("Cancel") }
    }
}

@Composable
private fun PlanCard(store: GameStore, plan: PanelVM.Plan) {
    Column(
        verticalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier
            .fillMaxWidth()
            .background(IronTheme.paper, RoundedCornerShape(12.dp))
            .padding(14.dp),
    ) {
        val r = plan.raid
        if (r != null) {
            Text("Bombers over ${plan.name}", fontWeight = FontWeight.Bold, fontSize = 15.sp, color = IronTheme.paperInk)
            if (r.canFight) {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    BrassButton(onClick = { store.send("kind" to "planMission", "raid" to true) }, on = r.on, modifier = Modifier.fillMaxWidth()) {
                        Text("Bombing raid on the facility", fontSize = 12.sp)
                    }
                    BrassButton(onClick = { store.send("kind" to "planMission", "raid" to false) }, on = !r.on, modifier = Modifier.fillMaxWidth()) {
                        Text("Attack the defenders", fontSize = 12.sp)
                    }
                }
            }
            if (r.on) {
                Text(
                    "Strategic bombing raid on the industrial facility (capacity ${r.capacity}/${r.max}${if (r.damage > 0) ", ${r.damage} damage already" else ""}).",
                    fontSize = 12.sp,
                    color = IronTheme.paperInk,
                )
                Text(
                    if (r.guns > 0) "Warning: ${r.guns} anti-air gun${if (r.guns > 1) "s defend" else " defends"} it. Each raider is shot down on a 1–4."
                    else "No anti-air guns there: the raid is safe from flak.",
                    fontSize = 11.sp,
                    color = IronTheme.paperInk.copy(alpha = 0.8f),
                )
                Text(plan.army, fontSize = 12.sp, color = IronTheme.paperInk)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    BrassButton(onClick = { store.send("kind" to "planConfirm") }, prominent = true, modifier = Modifier.weight(1f)) {
                        Text("Launch bombing raid")
                    }
                    BrassButton(onClick = { store.send("kind" to "planCancel") }) { Text("Cancel") }
                }
            }
        }
        if (r?.on != true) {
            Text("Attack ${plan.name}", fontWeight = FontWeight.Bold, fontSize = 15.sp, color = IronTheme.paperInk)
            if (plan.soloHint == true) {
                Text("Want to bomb the facility instead? Bombers raid only when sent on their own: send the bombers separately to choose a bombing raid.", fontSize = 11.sp, color = IronTheme.paperInk.copy(alpha = 0.8f))
            }
            if (plan.seaFirst == true) {
                Text("Enemy ships hold this sea zone. The sea battle is fought first; the troops land only if you win it, and the transports and everything aboard sink if you lose.", fontSize = 11.sp, color = IronTheme.paperInk.copy(alpha = 0.85f))
            }
            Text(plan.army, fontSize = 12.sp, color = IronTheme.paperInk)
            plan.odds?.let {
                Box(Modifier.fillMaxWidth().background(IronTheme.ink, RoundedCornerShape(8.dp)).padding(8.dp)) {
                    OddsBar(it.win, it.draw, it.lose)
                }
            }
            if (!plan.legal) Text("That attack isn't legal.", fontSize = 12.sp, color = IronTheme.bad)
            if (plan.order.size > 1) {
                Text("Losses are taken left to right. Tap a unit to move it earlier.", fontSize = 11.sp, color = IronTheme.paperInk.copy(alpha = 0.8f))
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                    for (o in plan.order) {
                        BrassButton(onClick = { store.send("kind" to "planOrder", "unit" to o.unit) }, contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp)) {
                            Text(o.label, fontSize = 11.sp)
                        }
                    }
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                Text("Keep one land unit alive (dies last)", fontSize = 12.sp, color = IronTheme.paperInk, modifier = Modifier.weight(1f))
                Switch(
                    checked = plan.keepLand,
                    onCheckedChange = { store.send("kind" to "keepLand", "on" to it) },
                    colors = SwitchDefaults.colors(
                        checkedTrackColor = IronTheme.good,
                        uncheckedThumbColor = IronTheme.paper,
                        uncheckedTrackColor = IronTheme.paperInk.copy(alpha = 0.28f),
                        uncheckedBorderColor = IronTheme.paperInk.copy(alpha = 0.45f),
                    ),
                )
            }
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                BrassButton(onClick = { store.send("kind" to "planConfirm") }, prominent = true, enabled = plan.legal, modifier = Modifier.weight(1f)) {
                    Text("Confirm attack")
                }
                BrassButton(onClick = { store.send("kind" to "planCancel") }) { Text("Cancel") }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun LocationCard(store: GameStore, game: GameVM, loc: PanelVM.Location) {
    IronCard {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
            PowerDot(game.map.owners[loc.id] ?: "N", size = 9.dp)
            Text(loc.name, fontWeight = FontWeight.Bold, fontSize = 15.sp, color = IronTheme.text, modifier = Modifier.weight(1f), maxLines = 1, overflow = TextOverflow.Ellipsis)
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .size(Tokens.minTarget.dp)
                    .clickable { store.tap(null) },
            ) {
                Icon(Icons.Default.Close, contentDescription = "Close", tint = IronTheme.dim, modifier = Modifier.size(18.dp))
            }
        }
        Text(loc.subtitle, fontSize = 11.sp, color = IronTheme.dim)
        for (b in loc.barriers) Text("⛰ $b", fontSize = 11.sp, color = IronTheme.dim)
        if (loc.rows.isEmpty()) Text("No units.", fontSize = 12.sp, color = IronTheme.dim)
        for (line in loc.power) {
            Text(line, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.brass)
        }
        for (row in loc.rows) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier.fillMaxWidth().alpha(if (row.mine) 1f else 0.75f),
            ) {
                PieceIcon(owner = row.owner, type = row.type, size = 24.dp)
                Column(modifier = Modifier.weight(1f)) {
                    Text(row.label, fontSize = 13.sp, fontWeight = FontWeight.Medium, color = IronTheme.text)
                    val sub = listOf(row.stats, row.detail).filter { it.isNotBlank() }.joinToString(" · ")
                    Text(sub, fontSize = 10.sp, color = IronTheme.dim)
                }
                if (row.movable) {
                    UnitStepper(
                        count = row.selected,
                        minusEnabled = row.selected > 0,
                        plusEnabled = row.selected < row.max,
                        onMinus = { store.send("kind" to "bump", "key" to row.key, "delta" to -1) },
                        onPlus = { store.send("kind" to "bump", "key" to row.key, "delta" to 1) },
                    )
                }
            }
        }
        if (loc.autoLoad.isNotEmpty()) {
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("Auto-load transport", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.brass)
                for (o in loc.autoLoad) {
                    BrassButton(
                        onClick = { store.send("kind" to "autoLoad", "transportId" to o.transportId, "option" to o.optionId) },
                        modifier = Modifier.fillMaxWidth(),
                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                    ) {
                        Column(modifier = Modifier.fillMaxWidth()) {
                            Text("Load ${o.text}", fontSize = 12.sp)
                            val fromTxt = if (o.shores > 1) "calls at ${o.shores} shores" else "from ${o.fromName}"
                            val costTxt = if (o.cost > 0) " · costs ${o.cost} movement" else ""
                            Text(fromTxt + costTxt, fontSize = 10.sp, color = IronTheme.dim)
                        }
                    }
                }
            }
        }
        if (loc.canSelect) {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                BrassButton(onClick = { store.send("kind" to "selectAll") }) { Text("Select all", fontSize = 12.sp) }
                BrassButton(onClick = { store.send("kind" to "clearPick") }, enabled = loc.picked > 0) { Text("Clear", fontSize = 12.sp) }
                if (loc.ukAvailable) {
                    BrassButton(onClick = { store.send("kind" to "ukMode") }, on = loc.ukOn) { Text("Imperial shipping", fontSize = 12.sp) }
                }
            }
        }
        if (loc.picked > 0) Text("${loc.picked} selected", fontSize = 11.sp, color = IronTheme.brass)
    }
}

@Composable
fun EndTurnButton(title: String, warning: String?, onConfirm: () -> Unit, modifier: Modifier = Modifier) {
    var asking by remember(title, warning) { mutableStateOf(false) }
    if (asking && warning != null) {
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = modifier.fillMaxWidth()) {
            BrassButton(onClick = { asking = false; onConfirm() }, modifier = Modifier.weight(1f)) {
                Text(warning, color = IronTheme.bad, fontSize = 12.sp)
            }
            BrassButton(onClick = { asking = false }) { Text("Go back", fontSize = 12.sp) }
        }
    } else {
        BrassButton(
            onClick = { if (warning == null) onConfirm() else asking = true },
            prominent = true,
            modifier = modifier.fillMaxWidth(),
        ) {
            Text(title, maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
    }
}
