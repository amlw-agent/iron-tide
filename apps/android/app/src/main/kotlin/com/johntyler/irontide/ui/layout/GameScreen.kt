package com.johntyler.irontide.ui.layout

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.gestures.detectVerticalDragGestures
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.asPaddingValues
import androidx.compose.foundation.layout.calculateEndPadding
import androidx.compose.foundation.layout.calculateStartPadding
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Chat
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.automirrored.filled.Undo
import androidx.compose.material.icons.filled.BarChart
import androidx.compose.material.icons.filled.Book
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Menu
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.automirrored.filled.ViewSidebar
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.onSizeChanged
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.johntyler.irontide.engine.FinishedWar
import com.johntyler.irontide.engine.FocusRequest
import com.johntyler.irontide.engine.GameStore
import com.johntyler.irontide.engine.GameVM
import com.johntyler.irontide.engine.Header
import com.johntyler.irontide.engine.OnlineVM
import com.johntyler.irontide.engine.Rules
import com.johntyler.irontide.map.MapData
import com.johntyler.irontide.map.MapInsetsDp
import com.johntyler.irontide.map.MapView
import com.johntyler.irontide.ui.game.AdvanceDialog
import com.johntyler.irontide.ui.game.EndTurnButton
import com.johntyler.irontide.ui.game.MoveTray
import com.johntyler.irontide.ui.game.PanelContent
import com.johntyler.irontide.ui.game.ResearchDialog
import com.johntyler.irontide.ui.theme.BrassButton
import com.johntyler.irontide.ui.theme.COIN_MARKER
import com.johntyler.irontide.ui.theme.CoinText
import com.johntyler.irontide.ui.theme.IronTheme
import com.johntyler.irontide.ui.theme.PowerDot
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

enum class GameSheet { DIARY, REPORT, CHAT, SETTINGS }
private enum class DrawerState { PEEK, HALF, FULL }
internal val MOVE_PHASES = setOf("combat_move", "noncombat")

/** Adaptive gameplay layout driven by window size and foldable hinge posture. */
@Composable
fun GameScreen(
    store: GameStore,
    rules: Rules,
    game: GameVM,
    focus: FocusRequest?,
    foldPosture: FoldPosture,
    activeSheet: GameSheet?,
    onOpenSheet: (GameSheet) -> Unit,
    onOpenFinalReport: (FinishedWar) -> Unit,
    preloadedMap: MapData? = null,
) {
    var panelHidden by remember { mutableStateOf(false) }
    var drawer by remember { mutableStateOf(DrawerState.PEEK) }
    var beforePlan by remember { mutableStateOf<Pair<DrawerState, Boolean>?>(null) }
    var endReportShown by remember(game.header.warId) { mutableStateOf(false) }

    LaunchedEffect(game.panel.location?.id) {
        if (game.panel.location?.id != null && drawer == DrawerState.PEEK && game.moveTray == null) {
            drawer = DrawerState.HALF
        }
    }
    LaunchedEffect(game.map.targets.isEmpty()) {
        if (game.map.targets.isNotEmpty() && drawer != DrawerState.PEEK && ((game.panel.location?.picked ?: 0) > 0 || game.header.phase == "deploy")) {
            drawer = DrawerState.PEEK
        }
    }
    LaunchedEffect(game.header.phase) {
        if (game.header.human && game.header.phase !in MOVE_PHASES) {
            panelHidden = false
            if (drawer == DrawerState.PEEK) drawer = DrawerState.HALF
        }
    }
    LaunchedEffect(game.deciding) {
        if (game.deciding) {
            beforePlan = drawer to panelHidden
            drawer = DrawerState.HALF
            panelHidden = false
        } else {
            beforePlan?.let { (prevDrawer, prevHidden) ->
                drawer = prevDrawer
                panelHidden = prevHidden
                beforePlan = null
            }
        }
    }
    LaunchedEffect(game.header.winner) {
        if (game.header.winner != null && activeSheet == null && !endReportShown) {
            endReportShown = true
            onOpenSheet(GameSheet.REPORT)
        }
    }

    val homeLoc = remember(game.header.active, game.header.human, game.map.facilities, game.map.owners) {
        if (!game.header.human) null
        else game.map.facilities.filter { game.map.owners[it.id] == game.header.active }.maxByOrNull { it.max }?.id
    }
    val orderOwner = if (game.header.human && game.header.phase in MOVE_PHASES) game.header.active else null

    BoxWithConstraints(modifier = Modifier.fillMaxSize().background(IronTheme.ink)) {
        val screenH = maxHeight
        val isCompactCover = foldPosture == FoldPosture.Flat && maxWidth < 560.dp && screenH < 420.dp

        if (isCompactCover) {
            CoverLayout(
                store = store,
                rules = rules,
                game = game,
                focus = focus,
                preloadedMap = preloadedMap,
                homeLoc = homeLoc,
                orderOwner = orderOwner,
                onOpenSheet = onOpenSheet,
                onOpenFinalReport = onOpenFinalReport,
            )
        } else {
            val book = foldPosture as? FoldPosture.Book
            val table = foldPosture as? FoldPosture.Tabletop
            val wide = table == null && (book != null || maxWidth >= 660.dp)
            val short = maxHeight < 500.dp
            val compact = maxWidth < 700.dp
            val density = LocalDensity.current
            val layoutDir = LocalLayoutDirection.current
            val safePad = WindowInsets.safeDrawing.asPaddingValues()
            val safeStart = safePad.calculateStartPadding(layoutDir).coerceAtLeast(10.dp)
            val safeEnd = safePad.calculateEndPadding(layoutDir).coerceAtLeast(10.dp)
            val safeBottom = safePad.calculateBottomPadding().coerceAtLeast(10.dp)
            var measuredBarH by remember { mutableFloatStateOf(if (short) 56f else 86f) }
            val barH = measuredBarH
            val panelWidthDp = when {
                book != null -> (maxWidth - book.hingeRightDp).coerceAtLeast(260.dp)
                else -> ((maxWidth * 0.32f).coerceIn(if (maxWidth >= 800.dp) 330.dp else 290.dp, 360.dp) + safeEnd)
            }
            val peekH = (maxHeight.value * 0.28f).coerceAtMost(180f)
            val drawerH = when {
                table != null -> (maxHeight - table.hingeBottomDp).value.coerceAtLeast(120f)
                drawer == DrawerState.PEEK -> peekH
                drawer == DrawerState.HALF -> maxHeight.value * 0.5f
                else -> (maxHeight.value - barH).coerceAtLeast(160f)
            }
            var dragDelta by remember { mutableFloatStateOf(0f) }

            val closedMoving = game.header.human && game.header.phase in MOVE_PHASES &&
                !game.deciding && (if (wide) panelHidden else drawer == DrawerState.PEEK && table == null)
            val tray = if (if (wide) panelHidden else drawer == DrawerState.PEEK && table == null) game.moveTray else null

            val covered = MapInsetsDp(
                left = safeStart.value,
                top = barH,
                right = if (wide && !panelHidden) panelWidthDp.value else safeEnd.value,
                bottom = (if (wide) safeBottom.value else if (table != null) drawerH else peekH) + (if (tray != null) 128f else 0f),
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

            TopBar(
                store = store,
                game = game,
                compact = compact,
                short = short,
                wide = wide,
                panelHidden = panelHidden,
                onTogglePanel = { panelHidden = !panelHidden },
                onOpenSheet = onOpenSheet,
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .onSizeChanged { measuredBarH = with(density) { it.height.toDp().value } },
            )

            val bottomPad = (if (wide) safeBottom.value + 4f else (if (table != null) drawerH else peekH) + 8f).dp
            if (tray != null) {
                MoveTray(
                    store = store,
                    loc = tray,
                    orders = game.ordersAt(tray.id),
                    onOrders = { if (wide) panelHidden = false else drawer = DrawerState.HALF },
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .padding(start = safeStart + 4.dp, end = safeEnd + 186.dp, bottom = bottomPad),
                )
            }
            if (closedMoving) {
                val unlanded = game.panel.unlanded.orEmpty()
                EndTurnButton(
                    title = if (game.header.phase == "combat_move") "Go to combat" else "Finish moves",
                    warning = if (unlanded.isEmpty()) null else "Lose ${unlanded.size} aircraft",
                    onConfirm = { store.send("kind" to "endPhase") },
                    modifier = Modifier
                        .align(Alignment.BottomEnd)
                        .padding(end = safeEnd + 4.dp, bottom = bottomPad)
                        .width(176.dp),
                )
            }

            if (wide) {
                if (!panelHidden) {
                    Column(
                        modifier = Modifier
                            .align(Alignment.CenterEnd)
                            .padding(top = barH.dp)
                            .width(panelWidthDp)
                            .fillMaxHeight()
                            .background(IronTheme.ink2.copy(alpha = 0.985f))
                            .border(1.dp, IronTheme.line.copy(alpha = 0.55f))
                            .verticalScroll(rememberScrollState())
                            .padding(start = 12.dp, top = 12.dp, end = safeEnd + 6.dp, bottom = safeBottom + 12.dp),
                    ) {
                        PanelContent(
                            store = store,
                            game = game,
                            onReport = { onOpenSheet(GameSheet.REPORT) },
                            onOpenFinalReport = onOpenFinalReport,
                        )
                    }
                }
            } else {
                val currentHeight = (drawerH - dragDelta).coerceIn(84f, (maxHeight.value - barH).coerceAtLeast(120f))
                Column(
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .fillMaxWidth()
                        .height(currentHeight.dp)
                        .clip(RoundedCornerShape(topStart = 18.dp, topEnd = 18.dp))
                        .background(IronTheme.ink2.copy(alpha = 0.97f))
                        .border(1.dp, IronTheme.line.copy(alpha = 0.5f), RoundedCornerShape(topStart = 18.dp, topEnd = 18.dp)),
                ) {
                    if (table == null) {
                        Box(
                            contentAlignment = Alignment.Center,
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(26.dp)
                                .clickable {
                                    drawer = when (drawer) {
                                        DrawerState.PEEK -> DrawerState.HALF
                                        DrawerState.HALF -> DrawerState.FULL
                                        DrawerState.FULL -> DrawerState.PEEK
                                    }
                                }
                                .pointerInput(screenH, drawer, drawerH, barH) {
                                    detectVerticalDragGestures(
                                        onDragEnd = {
                                            val finalH = drawerH - dragDelta
                                            val options = listOf(
                                                DrawerState.PEEK to peekH,
                                                DrawerState.HALF to screenH.value * 0.5f,
                                                DrawerState.FULL to (screenH.value - barH),
                                            )
                                            drawer = options.minBy { kotlin.math.abs(it.second - finalH) }.first
                                            dragDelta = 0f
                                        },
                                        onDragCancel = { dragDelta = 0f },
                                    ) { _, delta -> dragDelta += delta / density.density }
                                },
                        ) {
                            Box(Modifier.size(width = 40.dp, height = 5.dp).clip(CircleShape).background(IronTheme.dim.copy(alpha = 0.6f)))
                        }
                    }
                    Column(
                        modifier = Modifier
                            .fillMaxSize()
                            .verticalScroll(rememberScrollState())
                            .padding(start = safeStart + 4.dp, end = safeEnd + 4.dp, top = 6.dp, bottom = safeBottom + 8.dp),
                    ) {
                        PanelContent(
                            store = store,
                            game = game,
                            onReport = { onOpenSheet(GameSheet.REPORT) },
                            onOpenFinalReport = onOpenFinalReport,
                        )
                    }
                }
            }
        }

        // Themed modal dialogs (research dice & idle-phase confirmation)
        game.panel.researchResult?.let { r ->
            ResearchDialog(r) { store.send("kind" to "closeResearch") }
        }
        game.panel.advanceAsk?.let { ask ->
            AdvanceDialog(
                ask = ask,
                onConfirm = { store.send("kind" to "advanceConfirm") },
                onCancel = { store.send("kind" to "advanceCancel") },
            )
        }
    }
}

@Composable
private fun CoverLayout(
    store: GameStore,
    rules: Rules,
    game: GameVM,
    focus: FocusRequest?,
    preloadedMap: MapData?,
    homeLoc: String?,
    orderOwner: String?,
    onOpenSheet: (GameSheet) -> Unit,
    onOpenFinalReport: (FinishedWar) -> Unit,
) {
    var cardChoice by remember(game.header.phase) { mutableStateOf<Boolean?>(null) }
    var menuOpen by remember { mutableStateOf(false) }
    val moving = game.header.human && game.header.phase in MOVE_PHASES
    val cardOpen = game.deciding || game.header.winner != null || (cardChoice ?: !moving)
    val tray = game.moveTray

    BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
        val cardWidth = (maxWidth * 0.48f).coerceAtMost(290.dp)
        MapView(
            rules = rules,
            vm = game.map,
            covered = MapInsetsDp(top = 52f, right = if (cardOpen) cardWidth.value else 0f),
            focus = focus,
            home = homeLoc,
            orderOwner = orderOwner,
            onTap = { store.tap(it) },
            onOrder = { from, to -> store.send("kind" to "order", "from" to from, "to" to to) },
            preloadedMap = preloadedMap,
        )

        Column(
            modifier = Modifier
                .fillMaxSize()
                .safeDrawingPadding()
                .padding(8.dp)
                .padding(end = if (cardOpen) cardWidth else 0.dp),
            verticalArrangement = Arrangement.SpaceBetween,
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                Box {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier
                            .clip(CircleShape)
                            .background(IronTheme.ink.copy(alpha = 0.92f))
                            .clickable { menuOpen = true }
                            .padding(horizontal = 10.dp, vertical = 6.dp),
                    ) {
                        PowerDot(game.header.active, size = 16.dp)
                        Column {
                            CoinText("${game.header.name} · ${game.header.credits}$COIN_MARKER", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.text, maxLines = 1)
                            Text("${game.header.phaseLabel} · R${game.header.round} · ★${game.header.axis}/${game.header.allies}", fontSize = 10.sp, color = IronTheme.dim, maxLines = 1)
                        }
                    }
                    DropdownMenu(expanded = menuOpen, onDismissRequest = { menuOpen = false }) {
                        DropdownMenuItem(text = { Text("War report") }, onClick = { menuOpen = false; onOpenSheet(GameSheet.REPORT) })
                        DropdownMenuItem(text = { Text("War diary") }, onClick = { menuOpen = false; onOpenSheet(GameSheet.DIARY) })
                        DropdownMenuItem(text = { Text(if (game.chat.unread > 0) "Chat (${game.chat.unread} new)" else "Chat") }, onClick = { menuOpen = false; onOpenSheet(GameSheet.CHAT) })
                        DropdownMenuItem(text = { Text("Main menu") }, onClick = { menuOpen = false; store.goHome() })
                        DropdownMenuItem(text = { Text("Settings") }, onClick = { menuOpen = false; onOpenSheet(GameSheet.SETTINGS) })
                    }
                }
                Spacer(Modifier.weight(1f))
                if (game.header.canUndo && !cardOpen) {
                    BrassButton(onClick = { store.send("kind" to "undo") }, contentPadding = PaddingValues(6.dp)) {
                        Icon(Icons.AutoMirrored.Filled.Undo, contentDescription = "Undo", modifier = Modifier.size(16.dp))
                    }
                }
                BrassButton(onClick = { cardChoice = !cardOpen }, contentPadding = PaddingValues(6.dp)) {
                    Icon(if (cardOpen) Icons.Default.ChevronRight else Icons.AutoMirrored.Filled.List, contentDescription = "Orders", modifier = Modifier.size(16.dp))
                }
            }

            Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                if (tray != null) MoveTray(store = store, loc = tray, orders = game.ordersAt(tray.id), onOrders = { cardChoice = true })
                Spacer(Modifier.weight(1f))
                if (moving && !cardOpen) {
                    val unlanded = game.panel.unlanded.orEmpty()
                    EndTurnButton(
                        title = if (game.header.phase == "combat_move") "Go to combat" else "Finish moves",
                        warning = if (unlanded.isEmpty()) null else "Lose ${unlanded.size} aircraft",
                        onConfirm = { store.send("kind" to "endPhase") },
                        modifier = Modifier.width(156.dp),
                    )
                }
            }
        }

        if (cardOpen) {
            Column(
                modifier = Modifier
                    .align(Alignment.CenterEnd)
                    .width(cardWidth)
                    .fillMaxHeight()
                    .background(IronTheme.ink2.copy(alpha = 0.97f))
                    .verticalScroll(rememberScrollState())
                    .padding(8.dp),
            ) {
                PanelContent(store = store, game = game, showsLocation = !moving, onReport = { onOpenSheet(GameSheet.REPORT) }, onOpenFinalReport = onOpenFinalReport)
            }
        }
    }
}

@Composable
private fun TopBar(
    store: GameStore,
    game: GameVM,
    compact: Boolean,
    short: Boolean,
    wide: Boolean,
    panelHidden: Boolean,
    onTogglePanel: () -> Unit,
    onOpenSheet: (GameSheet) -> Unit,
    modifier: Modifier = Modifier,
) {
    val h = game.header
    var recordsMenu by remember { mutableStateOf(false) }

    Column(
        verticalArrangement = Arrangement.spacedBy(4.dp),
        modifier = modifier
            .fillMaxWidth()
            .background(IronTheme.ink.copy(alpha = 0.98f))
            .statusBarsPadding()
            .windowInsetsPadding(WindowInsets.displayCutout.only(WindowInsetsSides.Horizontal))
            .windowInsetsPadding(WindowInsets.navigationBars.only(WindowInsetsSides.Horizontal))
            .padding(horizontal = 14.dp, vertical = 6.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(if (compact) 6.dp else 8.dp), modifier = Modifier.fillMaxWidth()) {
            PowerDot(h.active, size = 20.dp, modifier = Modifier.border(1.5.dp, IronTheme.text.copy(alpha = 0.4f), CircleShape))
            Column {
                Text(h.name, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.text, maxLines = 1)
                Text("${if (compact) "R" else "Round "}${h.round}/${h.turnLimit} · ${h.season}", fontSize = 10.sp, color = IronTheme.dim, maxLines = 1)
            }
            Spacer(Modifier.weight(1f))
            if (short) {
                PhaseStrip(h, labelled = false)
                Spacer(Modifier.weight(1f))
            }
            Column(horizontalAlignment = Alignment.End) {
                CoinText("${h.credits}$COIN_MARKER  +${h.income}", fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.text, maxLines = 1)
                Text(
                    if (compact || short) "★ Axis ${h.axis} Allies ${h.allies}/${h.vpTarget}" else "★ Axis ${h.axis} · Allies ${h.allies} of ${h.vpTarget}",
                    fontSize = 10.sp,
                    color = IronTheme.dim,
                    maxLines = 1,
                )
            }
            if (compact || short) {
                Box {
                    BrassButton(onClick = { recordsMenu = true }, contentPadding = PaddingValues(6.dp)) {
                        Icon(Icons.Default.Menu, contentDescription = "War records", modifier = Modifier.size(16.dp))
                    }
                    DropdownMenu(expanded = recordsMenu, onDismissRequest = { recordsMenu = false }) {
                        DropdownMenuItem(text = { Text("War report") }, onClick = { recordsMenu = false; onOpenSheet(GameSheet.REPORT) })
                        DropdownMenuItem(text = { Text("War diary") }, onClick = { recordsMenu = false; onOpenSheet(GameSheet.DIARY) })
                    }
                }
            } else {
                BrassButton(onClick = { onOpenSheet(GameSheet.REPORT) }, contentPadding = PaddingValues(6.dp)) {
                    Icon(Icons.Default.BarChart, contentDescription = "War report", modifier = Modifier.size(16.dp))
                }
                BrassButton(onClick = { onOpenSheet(GameSheet.DIARY) }, contentPadding = PaddingValues(6.dp)) {
                    Icon(Icons.Default.Book, contentDescription = "War diary", modifier = Modifier.size(16.dp))
                }
            }
            Box {
                BrassButton(onClick = { onOpenSheet(GameSheet.CHAT) }, contentPadding = PaddingValues(6.dp)) {
                    Icon(Icons.AutoMirrored.Filled.Chat, contentDescription = "Chat", modifier = Modifier.size(16.dp))
                }
                if (game.chat.unread > 0) {
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier
                            .align(Alignment.TopEnd)
                            .clip(CircleShape)
                            .background(IronTheme.brass)
                            .padding(horizontal = 4.dp, vertical = 1.dp),
                    ) {
                        Text("${minOf(game.chat.unread, 99)}", fontSize = 9.sp, fontWeight = FontWeight.Bold, color = Color(0xFF1B140A))
                    }
                }
            }
            BrassButton(onClick = { store.goHome() }, contentPadding = PaddingValues(6.dp)) {
                Icon(Icons.Default.Home, contentDescription = "Main menu", modifier = Modifier.size(16.dp))
            }
            BrassButton(onClick = { onOpenSheet(GameSheet.SETTINGS) }, contentPadding = PaddingValues(6.dp)) {
                Icon(Icons.Default.Settings, contentDescription = "Settings", modifier = Modifier.size(16.dp))
            }
            if (wide) {
                BrassButton(onClick = onTogglePanel, on = !panelHidden, contentPadding = PaddingValues(6.dp)) {
                    Icon(Icons.AutoMirrored.Filled.ViewSidebar, contentDescription = if (panelHidden) "Show panel" else "Hide panel", modifier = Modifier.size(16.dp))
                }
            }
        }
        if (!short) PhaseStrip(h, labelled = !compact)
        game.online?.let { OnlineBanner(it) }
    }
}

@Composable
private fun PhaseStrip(h: Header, labelled: Boolean) {
    Row(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalAlignment = Alignment.CenterVertically) {
        for (p in h.phases) {
            val on = p.id == h.phase
            if (!labelled && !on) {
                Box(Modifier.width(18.dp).height(5.dp).clip(CircleShape).background(IronTheme.line))
            } else {
                Text(
                    text = p.label,
                    fontSize = 11.sp,
                    fontWeight = if (on) FontWeight.Bold else FontWeight.Normal,
                    color = if (on) Color(0xFF231806) else IronTheme.dim,
                    modifier = Modifier
                        .clip(CircleShape)
                        .background(if (on) IronTheme.brass else Color.Transparent)
                        .padding(horizontal = 8.dp, vertical = 2.dp),
                )
            }
        }
    }
}

@Composable
private fun OnlineBanner(online: OnlineVM) {
    val deadlineTxt = remember(online.deadline) {
        online.deadline?.let {
            SimpleDateFormat("EEE HH:mm", Locale.getDefault()).format(Date(it.toLong()))
        }
    }
    val text = when {
        online.waitingFor != null -> "Waiting for ${online.waitingFor.player ?: "an opponent"} (${online.waitingFor.power})" + (deadlineTxt?.let { " · limit $it" } ?: "")
        online.holdsTurn -> "Your turn" + (deadlineTxt?.let { " · play by $it" } ?: "")
        else -> "Online game finished."
    }
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier
            .fillMaxWidth()
            .background(IronTheme.ink3, RoundedCornerShape(8.dp))
            .border(1.dp, IronTheme.line.copy(alpha = 0.6f), RoundedCornerShape(8.dp))
            .padding(horizontal = 10.dp, vertical = 4.dp),
    ) {
        Text(text, fontSize = 11.sp, color = IronTheme.text, modifier = Modifier.weight(1f))
        if (online.sending) {
            Text("Syncing…", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = IronTheme.brass)
        }
    }
}
