package com.johntyler.irontide.ui.layout

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.calculateEndPadding
import androidx.compose.foundation.layout.calculateStartPadding
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.automirrored.filled.Undo
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.ChevronLeft
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.KeyboardArrowDown
import androidx.compose.material.icons.filled.LocalFireDepartment
import androidx.compose.material.icons.filled.Map
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material.icons.filled.Warning
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.johntyler.irontide.engine.FinishedWar
import com.johntyler.irontide.engine.GameStore
import com.johntyler.irontide.engine.GameVM
import com.johntyler.irontide.engine.PanelVM
import com.johntyler.irontide.engine.Rules
import com.johntyler.irontide.engine.FocusRequest
import com.johntyler.irontide.map.MapData
import com.johntyler.irontide.map.MapInsetsDp
import com.johntyler.irontide.map.MapView
import com.johntyler.irontide.ui.game.EndTurnButton
import com.johntyler.irontide.ui.game.GameDialog
import com.johntyler.irontide.ui.game.PanelContent
import com.johntyler.irontide.ui.theme.BrassButton
import com.johntyler.irontide.ui.theme.COIN_MARKER
import com.johntyler.irontide.ui.theme.CoinText
import com.johntyler.irontide.ui.theme.IronTheme
import com.johntyler.irontide.ui.theme.PieceIcon
import com.johntyler.irontide.ui.theme.PowerDot
import com.johntyler.irontide.ui.theme.Tokens
import kotlin.math.roundToInt

private val COVER_STRIP_HEIGHT = 56.dp

/**
 * Cover-screen layout for folded foldables (matching iOS CoverView / CoverStrip / CoverDecision).
 * Map phases keep the full map with one command strip at the bottom; research, purchase, and war end
 * take the full screen with a one-tap Map toggle; mid-move prompts float over the trailing edge.
 */
@Composable
internal fun CoverScreenLayout(
    store: GameStore,
    rules: Rules,
    game: GameVM,
    focus: FocusRequest?,
    preloadedMap: MapData?,
    homeLoc: String?,
    orderOwner: String?,
    sendFailed: Boolean,
    barCovered: Boolean,
    onRetryOutbox: () -> Unit,
    onOpenSheet: (GameSheet) -> Unit,
    onOpenFinalReport: (FinishedWar) -> Unit,
) {
    val h = game.header
    var peekMap by remember { mutableStateOf(false) }
    var showDetails by remember { mutableStateOf(false) }
    var menuOpen by remember { mutableStateOf(false) }

    LaunchedEffect(h.phase) { peekMap = false }

    val decisionPhase = h.winner != null || (h.human && (h.phase == "research" || h.phase == "purchase"))
    val building = game.panel.shop?.building == true
    val fullScreen = decisionPhase && !peekMap && !building
    val prompting = !fullScreen && (game.deciding || game.hasCombatChoices || !h.vpPending.isNullOrEmpty())
    val tray = game.moveTray
    val layoutDir = LocalLayoutDirection.current
    val safePad = WindowInsets.safeDrawing.asPaddingValues()

    BoxWithConstraints(modifier = Modifier.fillMaxSize().background(IronTheme.ink)) {
        val promptWidth = (maxWidth * 0.52f).coerceAtMost(360.dp)
        val covered = MapInsetsDp(
            left = safePad.calculateStartPadding(layoutDir).value,
            top = safePad.calculateTopPadding().value + 60f,
            right = safePad.calculateEndPadding(layoutDir).value + (if (prompting) promptWidth.value + 8f else 0f),
            bottom = safePad.calculateBottomPadding().value + COVER_STRIP_HEIGHT.value + 16f,
        )

        MapView(
            rules = rules,
            vm = game.map,
            covered = covered,
            focus = focus,
            home = homeLoc,
            orderOwner = orderOwner,
            onTap = { store.tap(it) },
            onOrder = { from, to -> store.send("kind" to "order", "from" to from, "to" to to) },
            preloadedMap = preloadedMap,
        )

        if (fullScreen) {
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .background(IronTheme.ink)
                    .safeDrawingPadding()
                    .padding(top = 58.dp, bottom = COVER_STRIP_HEIGHT + 16.dp, start = 8.dp, end = 8.dp),
            ) {
                CoverDecision(
                    store = store,
                    game = game,
                    onReport = { onOpenSheet(GameSheet.REPORT) },
                    onOpenFinalReport = onOpenFinalReport,
                )
            }
        }

        Column(
            modifier = Modifier
                .fillMaxSize()
                .safeDrawingPadding()
                .padding(8.dp),
            verticalArrangement = Arrangement.SpaceBetween,
        ) {
            if (!barCovered) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Box {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier
                                .defaultMinSize(minHeight = Tokens.minTarget.dp)
                                .clip(CircleShape)
                                .background(IronTheme.ink.copy(alpha = 0.92f))
                                .border(1.dp, IronTheme.line.copy(alpha = 0.6f), CircleShape)
                                .clickable { menuOpen = true }
                                .semantics {
                                    contentDescription = "${h.name}, ${h.phaseLabel}. War report, war diary, chat and settings"
                                }
                                .padding(horizontal = 12.dp, vertical = 6.dp),
                        ) {
                            PowerDot(h.active, size = 14.dp)
                            Column {
                                CoinText(
                                    "${h.name} · ${h.credits}$COIN_MARKER · ${h.phaseLabel}",
                                    fontSize = 13.sp,
                                    fontWeight = FontWeight.SemiBold,
                                    color = IronTheme.text,
                                    maxLines = 1,
                                    overflow = TextOverflow.Ellipsis,
                                )
                                Text(
                                    "R${h.round} · ★${h.axis}/${h.allies}",
                                    fontSize = 10.sp,
                                    color = IronTheme.dim,
                                    maxLines = 1,
                                )
                            }
                            if (game.online?.sending == true) {
                                CircularProgressIndicator(color = IronTheme.brass, strokeWidth = 2.dp, modifier = Modifier.size(12.dp))
                            }
                            if (game.chat.unread > 0) {
                                Box(Modifier.size(8.dp).clip(CircleShape).background(IronTheme.brass))
                            }
                            Icon(Icons.Default.KeyboardArrowDown, contentDescription = null, tint = IronTheme.dim, modifier = Modifier.size(16.dp))
                        }
                        DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                            DropdownMenuItem(text = { Text("War report") }, onClick = { menuOpen = false; onOpenSheet(GameSheet.REPORT) })
                            DropdownMenuItem(text = { Text("War diary") }, onClick = { menuOpen = false; onOpenSheet(GameSheet.DIARY) })
                            DropdownMenuItem(
                                text = { Text(if (game.chat.unread > 0) "Chat (${game.chat.unread} new)" else "Chat") },
                                onClick = { menuOpen = false; onOpenSheet(GameSheet.CHAT) },
                            )
                            DropdownMenuItem(text = { Text("Main menu") }, onClick = { menuOpen = false; store.goHome() })
                            DropdownMenuItem(text = { Text("Settings") }, onClick = { menuOpen = false; onOpenSheet(GameSheet.SETTINGS) })
                        }
                    }

                    if (sendFailed) {
                        BrassButton(onClick = onRetryOutbox, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                            Text("Retry", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                        }
                    }

                    Spacer(Modifier.weight(1f))

                    if (decisionPhase && !building) {
                        BrassButton(
                            onClick = { peekMap = !peekMap },
                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                        ) {
                            Icon(
                                if (fullScreen) Icons.Default.Map else Icons.Default.ChevronLeft,
                                contentDescription = null,
                                modifier = Modifier.size(16.dp),
                            )
                            Spacer(Modifier.width(4.dp))
                            Text(
                                if (fullScreen) "Map" else "Back to ${if (h.winner != null) "result" else h.phaseLabel.lowercase()}",
                                fontSize = 12.sp,
                                maxLines = 1,
                            )
                        }
                    }
                }
            } else {
                Spacer(Modifier.height(Tokens.minTarget.dp))
            }

            Column(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                if (!fullScreen) {
                    CoverMapExtras(
                        store = store,
                        game = game,
                        tray = tray,
                        building = building,
                        prompting = prompting,
                        onOpenDetails = { showDetails = true },
                        modifier = Modifier.padding(end = if (prompting) promptWidth + 8.dp else 0.dp),
                    )
                }
                CoverStrip(
                    store = store,
                    game = game,
                    onOrders = { showDetails = true },
                )
            }
        }

        if (prompting) {
            Box(
                modifier = Modifier
                    .align(Alignment.TopEnd)
                    .safeDrawingPadding()
                    .padding(top = 58.dp, end = 8.dp, bottom = COVER_STRIP_HEIGHT + 16.dp)
                    .width(promptWidth)
                    .heightIn(max = (maxHeight - COVER_STRIP_HEIGHT - 84.dp).coerceAtLeast(120.dp))
                    .clip(RoundedCornerShape(14.dp))
                    .background(IronTheme.ink2.copy(alpha = 0.94f))
                    .border(1.dp, IronTheme.line.copy(alpha = 0.6f), RoundedCornerShape(14.dp))
                    .verticalScroll(rememberScrollState())
                    .padding(10.dp),
            ) {
                PanelContent(
                    store = store,
                    game = game,
                    showsLocation = false,
                    onReport = { onOpenSheet(GameSheet.REPORT) },
                    onOpenFinalReport = onOpenFinalReport,
                )
            }
        }
    }

    if (showDetails) {
        GameDialog(
            badge = h.phaseLabel,
            title = game.panel.location?.name ?: "Orders",
            maxWidth = 520.dp,
            onClose = { showDetails = false },
        ) {
            PanelContent(
                store = store,
                game = game,
                onReport = { showDetails = false; onOpenSheet(GameSheet.REPORT) },
                onOpenFinalReport = { showDetails = false; onOpenFinalReport(it) },
            )
            BrassButton(onClick = { showDetails = false }, modifier = Modifier.align(Alignment.End)) {
                Text("Done")
            }
        }
    }
}

@Composable
private fun CoverMapExtras(
    store: GameStore,
    game: GameVM,
    tray: PanelVM.Location?,
    building: Boolean,
    prompting: Boolean,
    onOpenDetails: () -> Unit,
    modifier: Modifier = Modifier,
) {
    val h = game.header
    val hint = when {
        !h.human -> null
        building -> "Tap a territory to build the facility there"
        h.phase == "deploy" && game.panel.deploy?.selected != null ->
            game.panel.help.ifBlank { game.panel.deploy.hint }
        else -> game.panel.moveHint?.let { mh -> mh.steps.getOrNull(mh.step) ?: mh.title.takeIf { it.isNotBlank() } }
    }

    Column(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = modifier) {
        if (tray != null) {
            val here = game.ordersAt(tray.id).size
            CoverChip {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier
                        .defaultMinSize(minHeight = Tokens.minTarget.dp)
                        .clickable { onOpenDetails() },
                ) {
                    PowerDot(game.map.owners[tray.id] ?: "N", size = 9.dp)
                    Text(tray.name, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.text, maxLines = 1)
                    val prompt = when {
                        tray.picked > 0 -> "${tray.picked} picked · tap destination"
                        tray.canSelect -> "pick units below"
                        else -> ""
                    }
                    if (prompt.isNotEmpty()) {
                        Text(prompt, fontSize = 11.sp, color = IronTheme.brass, maxLines = 1, overflow = TextOverflow.Ellipsis)
                    }
                    if (here > 0) {
                        Text(if (here == 1) "· 1 order" else "· $here orders", fontSize = 11.sp, color = IronTheme.dim, maxLines = 1)
                    }
                    Icon(Icons.Default.ChevronRight, contentDescription = null, tint = IronTheme.dim, modifier = Modifier.size(16.dp))
                }
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier
                        .size(Tokens.minTarget.dp)
                        .clickable { store.tap(null) }
                        .semantics { contentDescription = "Close selection" },
                ) {
                    Icon(Icons.Default.Close, contentDescription = null, tint = IronTheme.dim, modifier = Modifier.size(16.dp))
                }
            }
        } else {
            if (!hint.isNullOrBlank()) {
                CoverChip {
                    Text(hint, fontSize = 11.5.sp, color = IronTheme.brass, maxLines = 2, modifier = Modifier.padding(vertical = 4.dp))
                }
            }
            val loc = game.panel.location
            if (loc != null && !prompting) {
                CoverChip {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier
                            .defaultMinSize(minHeight = Tokens.minTarget.dp)
                            .clickable { onOpenDetails() },
                    ) {
                        PowerDot(game.map.owners[loc.id] ?: "N", size = 9.dp)
                        Text(loc.name, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.text, maxLines = 1)
                        val sub = loc.power.firstOrNull() ?: loc.subtitle
                        Text(
                            sub,
                            fontSize = 11.sp,
                            color = if (loc.power.isNotEmpty()) IronTheme.brass else IronTheme.dim,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )
                        Icon(Icons.Default.ChevronRight, contentDescription = null, tint = IronTheme.dim, modifier = Modifier.size(16.dp))
                    }
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier
                            .size(Tokens.minTarget.dp)
                            .clickable { store.tap(null) }
                            .semantics { contentDescription = "Close selection" },
                    ) {
                        Icon(Icons.Default.Close, contentDescription = null, tint = IronTheme.dim, modifier = Modifier.size(16.dp))
                    }
                }
            }
        }
    }
}

@Composable
private fun CoverChip(content: @Composable () -> Unit) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
        modifier = Modifier
            .widthIn(max = 460.dp)
            .clip(CircleShape)
            .background(IronTheme.ink.copy(alpha = 0.92f))
            .border(1.dp, IronTheme.line.copy(alpha = 0.6f), CircleShape)
            .padding(start = 12.dp, end = 4.dp, top = 2.dp, bottom = 2.dp),
    ) {
        content()
    }
}

@Composable
private fun CoverStrip(
    store: GameStore,
    game: GameVM,
    onOrders: () -> Unit,
) {
    val h = game.header
    val busy = game.online?.advancing == true
    val chipPad = PaddingValues(horizontal = 8.dp, vertical = 4.dp)

    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier
            .fillMaxWidth()
            .height(COVER_STRIP_HEIGHT)
            .clip(RoundedCornerShape(14.dp))
            .background(IronTheme.ink2.copy(alpha = 0.95f))
            .border(1.dp, IronTheme.line.copy(alpha = 0.6f), RoundedCornerShape(14.dp))
            .padding(horizontal = 8.dp),
    ) {
        if (h.canUndo) {
            BrassButton(onClick = { store.send("kind" to "undo") }, contentPadding = PaddingValues(8.dp)) {
                Icon(Icons.AutoMirrored.Filled.Undo, contentDescription = "Undo", modifier = Modifier.size(18.dp))
            }
        }

        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            modifier = Modifier
                .weight(1f)
                .horizontalScroll(rememberScrollState()),
        ) {
            when {
                h.winner != null -> Text("The war is over", fontSize = 12.sp, color = IronTheme.dim)
                h.bot -> {
                    CircularProgressIndicator(color = IronTheme.brass, strokeWidth = 2.dp, modifier = Modifier.size(14.dp))
                    Text("${h.name} is moving…", fontSize = 12.sp, color = IronTheme.dim)
                }
                !h.human -> {
                    val wait = game.online?.waitingFor
                    val msg = if (wait != null) "Waiting for ${wait.player ?: "opponent"} (${wait.power})" else "${h.name} to move"
                    Text(msg, fontSize = 12.sp, color = IronTheme.dim, maxLines = 1)
                }
                h.phase == "deploy" -> {
                    val types = game.panel.deploy?.types.orEmpty()
                    if (types.isEmpty()) {
                        Text("Nothing in reserve", fontSize = 12.sp, color = IronTheme.dim)
                    } else {
                        for (t in types) {
                            BrassButton(
                                onClick = { store.send("kind" to "deployType", "unit" to t.unit) },
                                on = t.selected,
                                contentPadding = chipPad,
                            ) {
                                PieceIcon(owner = h.active, type = t.unit, size = 22.dp)
                                Spacer(Modifier.width(4.dp))
                                if (t.selected) {
                                    Text(t.label, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
                                    Spacer(Modifier.width(4.dp))
                                }
                                Text("×${t.count}", fontSize = 11.sp, fontWeight = FontWeight.Bold)
                            }
                        }
                    }
                }
                h.phase == "combat" -> {
                    val battles = game.panel.battles.orEmpty()
                    if (battles.isEmpty()) {
                        Text("No battles left", fontSize = 12.sp, color = IronTheme.dim)
                    } else {
                        for (b in battles) {
                            BrassButton(
                                onClick = { store.focusOn(b.loc); store.send("kind" to "openBattle", "loc" to b.loc) },
                                contentPadding = chipPad,
                            ) {
                                Icon(Icons.Default.LocalFireDepartment, contentDescription = null, modifier = Modifier.size(14.dp))
                                Spacer(Modifier.width(4.dp))
                                Text(b.name, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, maxLines = 1)
                                b.win?.let { w ->
                                    Spacer(Modifier.width(4.dp))
                                    Text("${(w * 100).roundToInt()}%", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = if (w > 0.5) IronTheme.good else IronTheme.bad)
                                }
                            }
                        }
                    }
                }
                h.phase in MOVE_PHASES -> {
                    val tray = game.moveTray
                    val movable = tray?.rows?.filter { it.movable }.orEmpty()
                    if (tray != null && movable.isNotEmpty()) {
                        for (row in movable) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                                if (row.selected > 0) {
                                    BrassButton(
                                        onClick = { store.send("kind" to "bump", "key" to row.key, "delta" to -1) },
                                        contentPadding = PaddingValues(6.dp),
                                    ) {
                                        Icon(Icons.Default.Remove, contentDescription = "Fewer ${row.label}", modifier = Modifier.size(16.dp))
                                    }
                                }
                                BrassButton(
                                    onClick = { store.send("kind" to "bump", "key" to row.key, "delta" to 1) },
                                    on = row.selected > 0,
                                    contentPadding = chipPad,
                                ) {
                                    PieceIcon(owner = row.owner, type = row.type, size = 22.dp)
                                    Spacer(Modifier.width(4.dp))
                                    Text("${row.selected}/${row.max}", fontSize = 11.sp, fontWeight = FontWeight.Bold)
                                }
                            }
                        }
                        val maxTotal = movable.sumOf { it.max }
                        if (tray.picked < maxTotal) {
                            BrassButton(onClick = { store.send("kind" to "selectAll") }, contentPadding = chipPad) {
                                Text("All", fontSize = 11.sp)
                            }
                        } else {
                            BrassButton(onClick = { store.send("kind" to "clearPick") }, contentPadding = chipPad) {
                                Text("Clear", fontSize = 11.sp)
                            }
                        }
                    } else {
                        val orders = game.panel.moves?.size ?: 0
                        BrassButton(onClick = onOrders, contentPadding = chipPad) {
                            Icon(Icons.AutoMirrored.Filled.List, contentDescription = null, modifier = Modifier.size(16.dp))
                            Spacer(Modifier.width(4.dp))
                            Text(if (orders == 0) "No orders" else if (orders == 1) "1 order" else "$orders orders", fontSize = 11.sp)
                        }
                        val unlanded = game.panel.unlanded.orEmpty()
                        if (unlanded.isNotEmpty()) {
                            val first = unlanded.first()
                            BrassButton(
                                onClick = { store.focusOn(first.loc); store.tap(first.loc) },
                                contentPadding = chipPad,
                            ) {
                                Icon(Icons.Default.Warning, contentDescription = null, tint = IronTheme.bad, modifier = Modifier.size(14.dp))
                                Spacer(Modifier.width(4.dp))
                                Text(
                                    if (unlanded.size == 1) "1 plane to land" else "${unlanded.size} planes to land",
                                    fontSize = 11.sp,
                                    color = IronTheme.bad,
                                )
                            }
                        }
                    }
                }
                h.phase == "purchase" -> {
                    game.panel.shop?.let { shop ->
                        Text("Bought ${shop.reserve} of ${shop.capacity} · room for ${shop.room} more", fontSize = 12.sp, color = IronTheme.dim, maxLines = 1)
                    }
                }
                h.phase == "research" -> {
                    Text("Choose research attempts or skip", fontSize = 12.sp, color = IronTheme.dim, maxLines = 1)
                }
            }
        }

        if (h.human && h.winner == null) {
            val busyMod = if (busy) Modifier.alpha(0.55f) else Modifier
            when (h.phase) {
                "deploy" -> EndTurnButton(
                    title = "End turn",
                    warning = null,
                    onConfirm = { if (!busy) store.send("kind" to "endPhase") },
                    modifier = busyMod.widthIn(min = 92.dp, max = 160.dp),
                )
                "combat" -> if (game.panel.battles.isNullOrEmpty()) {
                    BrassButton(
                        onClick = { if (!busy) store.send("kind" to "endPhase") },
                        prominent = true,
                        modifier = busyMod,
                    ) { Text("Continue", fontSize = 12.sp) }
                }
                "combat_move", "noncombat" -> {
                    val unlanded = game.panel.unlanded.orEmpty()
                    EndTurnButton(
                        title = if (h.phase == "combat_move") "Go to combat" else "Finish moves",
                        warning = if (unlanded.isEmpty()) null else "Lose ${unlanded.size} aircraft",
                        onConfirm = { if (!busy) store.send("kind" to "endPhase") },
                        modifier = busyMod.widthIn(min = 110.dp, max = 180.dp),
                    )
                }
                "purchase" -> BrassButton(
                    onClick = { if (!busy) store.send("kind" to "endPhase") },
                    prominent = true,
                    modifier = busyMod,
                ) { Text("Done buying", fontSize = 12.sp) }
            }
        }
    }
}

@Composable
private fun CoverDecision(
    store: GameStore,
    game: GameVM,
    onReport: () -> Unit,
    onOpenFinalReport: (FinishedWar) -> Unit,
) {
    val h = game.header
    val busy = game.online?.advancing == true
    when {
        h.winner != null -> {
            Column(modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
                PanelContent(store = store, game = game, showsLocation = false, onReport = onReport, onOpenFinalReport = onOpenFinalReport)
            }
        }
        h.phase == "research" -> {
            val items = game.panel.research.orEmpty()
            Column(verticalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxSize()) {
                Text("Research", fontFamily = FontFamily.Serif, fontSize = 18.sp, fontWeight = FontWeight.Bold, color = IronTheme.text)
                if (game.panel.help.isNotBlank()) {
                    Text(game.panel.help, fontSize = 12.sp, color = IronTheme.dim)
                }
                LazyVerticalGrid(
                    columns = GridCells.Adaptive(minSize = 140.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.weight(1f),
                ) {
                    items(items) { r ->
                        BrassButton(
                            onClick = { if (!busy) store.send("kind" to "research", "attempts" to r.n) },
                            prominent = r.n != 0,
                            enabled = r.enabled && !busy,
                            modifier = Modifier.fillMaxWidth().defaultMinSize(minHeight = 44.dp),
                        ) {
                            Text(r.title, fontSize = 13.sp, fontWeight = FontWeight.SemiBold)
                        }
                    }
                }
            }
        }
        game.panel.shop != null -> {
            val shop = game.panel.shop
            Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxSize()) {
                LazyVerticalGrid(
                    columns = GridCells.Adaptive(minSize = 136.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.weight(1f),
                ) {
                    items(shop.rows) { row ->
                        Column(
                            verticalArrangement = Arrangement.spacedBy(6.dp),
                            modifier = Modifier
                                .clip(RoundedCornerShape(10.dp))
                                .background(if (row.count > 0) IronTheme.brass.copy(alpha = 0.14f) else IronTheme.ink2)
                                .border(1.dp, if (row.count > 0) IronTheme.brass.copy(alpha = 0.7f) else IronTheme.line, RoundedCornerShape(10.dp))
                                .padding(8.dp),
                        ) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                                PieceIcon(owner = h.active, type = row.unit, size = 24.dp)
                                Column {
                                    Text(row.label, fontSize = 11.5.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                    CoinText("${row.cost}$COIN_MARKER · ${row.stats}", fontSize = 10.sp, color = IronTheme.dim, maxLines = 1)
                                }
                            }
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp), modifier = Modifier.fillMaxWidth()) {
                                BrassButton(
                                    onClick = { store.send("kind" to "unbuy", "unit" to row.unit) },
                                    enabled = row.count > 0,
                                    contentPadding = PaddingValues(4.dp),
                                    modifier = Modifier.size(Tokens.minTarget.dp),
                                ) { Icon(Icons.Default.Remove, contentDescription = "Fewer ${row.label}", modifier = Modifier.size(16.dp)) }
                                Text(
                                    "${row.count}",
                                    fontSize = 14.sp,
                                    fontWeight = FontWeight.Bold,
                                    color = if (row.count > 0) IronTheme.brass else IronTheme.dim,
                                    modifier = Modifier.weight(1f),
                                )
                                BrassButton(
                                    onClick = { store.send("kind" to "buy", "unit" to row.unit) },
                                    enabled = row.canBuy,
                                    contentPadding = PaddingValues(4.dp),
                                    modifier = Modifier.size(Tokens.minTarget.dp),
                                ) { Icon(Icons.Default.Add, contentDescription = "More ${row.label}", modifier = Modifier.size(16.dp)) }
                            }
                        }
                    }
                }
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.horizontalScroll(rememberScrollState()),
                ) {
                    for (f in shop.facilities.filter { it.damage > 0 }) {
                        BrassButton(
                            onClick = { store.send("kind" to "repair", "at" to f.id, "points" to f.repair) },
                            enabled = f.repair > 0,
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                        ) { CoinText("Repair ${f.name} · ${f.repair}$COIN_MARKER", fontSize = 11.sp) }
                    }
                    BrassButton(
                        onClick = { store.send("kind" to "toggleBuild") },
                        on = shop.building,
                        enabled = shop.canBuild,
                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                    ) { CoinText("Build facility · ${shop.buildCost}$COIN_MARKER", fontSize = 11.sp) }
                }
            }
        }
    }
}
