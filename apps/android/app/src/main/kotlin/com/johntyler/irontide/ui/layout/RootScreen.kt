package com.johntyler.irontide.ui.layout

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.johntyler.irontide.battle.BattleBoardOverlay
import com.johntyler.irontide.battle.BattleCinematicScreen
import com.johntyler.irontide.engine.FinishedWar
import com.johntyler.irontide.engine.GameStore
import com.johntyler.irontide.online.OnlineService
import com.johntyler.irontide.ui.game.ConfirmDialog
import com.johntyler.irontide.ui.screens.AboutScreen
import com.johntyler.irontide.ui.screens.ChatScreen
import com.johntyler.irontide.ui.screens.SuspendedAccountDialog
import com.johntyler.irontide.ui.screens.DiaryScreen
import com.johntyler.irontide.ui.screens.HomeScreen
import com.johntyler.irontide.ui.screens.OnlineLobbyScreen
import com.johntyler.irontide.ui.screens.ReportDocumentScreen
import com.johntyler.irontide.ui.screens.SettingsScreen
import com.johntyler.irontide.ui.screens.SetupScreen
import com.johntyler.irontide.ui.screens.WarReportScreen
import com.johntyler.irontide.ui.theme.BrassButton
import com.johntyler.irontide.ui.theme.IronTheme
import com.johntyler.irontide.ui.theme.IronTideTheme
import kotlinx.coroutines.delay

private enum class HomeModal { SOLO_SETUP, ONLINE_LOBBY, ABOUT }

@Composable
fun RootScreen(
    store: GameStore,
    online: OnlineService,
) {
    val ui by store.state.collectAsStateWithLifecycle()
    val onlineState by online.state.collectAsStateWithLifecycle()
    val foldPosture = rememberFoldPosture()

    var gameSheet by remember { mutableStateOf<GameSheet?>(null) }
    var homeModal by remember { mutableStateOf<HomeModal?>(null) }
    var openReport by remember { mutableStateOf<FinishedWar?>(null) }

    // Pause bots while any sheet or report viewer is open
    LaunchedEffect(gameSheet, openReport) {
        store.paused = gameSheet != null || openReport != null
    }

    // Dismiss stale modals when switching active online games or opening a lobby (e.g. from a push notification)
    LaunchedEffect(ui.game?.online?.gameId, onlineState.openLobby?.id) {
        gameSheet = null
        homeModal = null
        openReport = null
    }

    // Clear the crash-recovery flag after 5 seconds of active gameplay.
    LaunchedEffect(ui.game != null && !ui.atHome) {
        if (ui.game != null && !ui.atHome) {
            delay(5000)
            store.launchSettled()
        }
    }

    // System back button navigation hierarchy (dismisses topmost overlay before leaving a game)
    val canHandleBack = openReport != null || homeModal != null || gameSheet != null ||
        ui.replay != null || (ui.game != null && !ui.atHome)
    BackHandler(enabled = canHandleBack) {
        when {
            openReport != null -> openReport = null
            homeModal != null -> homeModal = null
            gameSheet != null -> gameSheet = null
            ui.replay != null -> store.send("kind" to "replayDone")
            ui.game?.battle != null -> store.send("kind" to "closeBattle")
            ui.game?.panel?.advanceAsk != null -> store.send("kind" to "advanceCancel")
            ui.game?.panel?.researchResult != null -> store.send("kind" to "closeResearch")
            ui.game?.panel?.boardAsk != null -> store.send("kind" to "boardCancel")
            ui.game?.panel?.plan != null -> store.send("kind" to "planCancel")
            ui.game != null && !ui.atHome -> store.goHome()
        }
    }

    IronTideTheme(activePower = ui.game?.header?.active) {
        BoxWithConstraints(modifier = Modifier.fillMaxSize().background(IronTheme.ink)) {
            val rootWidth = maxWidth
            val rootError = ui.error
            val currentGame = ui.game
            when {
                rootError != null -> {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                        modifier = Modifier.align(Alignment.Center).padding(24.dp),
                    ) {
                        Text("IRON TIDE", fontFamily = FontFamily.Serif, fontSize = 26.sp, fontWeight = FontWeight.Bold, color = IronTheme.brass)
                        Text(rootError, fontSize = 14.sp, color = IronTheme.bad, textAlign = TextAlign.Center)
                    }
                }
                ui.recovering -> RecoveryScreen(store)
                !ui.ready -> {
                    Column(
                        horizontalAlignment = Alignment.CenterHorizontally,
                        verticalArrangement = Arrangement.spacedBy(14.dp),
                        modifier = Modifier.align(Alignment.Center),
                    ) {
                        Text("IRON TIDE", fontFamily = FontFamily.Serif, fontSize = 30.sp, fontWeight = FontWeight.Bold, letterSpacing = 5.sp, color = IronTheme.text)
                        Box(Modifier.width(56.dp).height(2.dp).background(IronTheme.brass))
                        CircularProgressIndicator(color = IronTheme.brass)
                    }
                }
                currentGame != null && !ui.atHome -> {
                    val covered = gameSheet != null || openReport != null || ui.replay != null ||
                        currentGame.battle != null || onlineState.suspendedMethod != null || onlineState.confirmJoinCode != null
                    GameScreen(
                        store = store,
                        rules = ui.rules,
                        game = currentGame,
                        focus = ui.focus,
                        foldPosture = foldPosture,
                        activeSheet = gameSheet,
                        onOpenSheet = { gameSheet = it },
                        onOpenFinalReport = { openReport = it },
                        preloadedMap = ui.mapData,
                        sendFailed = onlineState.sendFailed,
                        barCovered = covered,
                        onRetryOutbox = { online.retryOutbox() },
                    )
                    if (currentGame.battle != null && ui.replay == null) {
                        BattleBoardOverlay(store = store, battle = currentGame.battle, foldPosture = foldPosture)
                    }
                }
                else -> {
                    HomeScreen(
                        store = store,
                        ui = ui,
                        online = online,
                        onOpenSoloSetup = { homeModal = HomeModal.SOLO_SETUP },
                        onOpenOnlineLobby = { homeModal = HomeModal.ONLINE_LOBBY },
                        onOpenAbout = { homeModal = HomeModal.ABOUT },
                        onOpenReport = { openReport = it },
                    )
                }
            }

            // Full-screen 2D isometric battle replay
            ui.replay?.let { replay ->
                BattleCinematicScreen(
                    store = store,
                    item = replay,
                    animatedDice = ui.animatedDice,
                    foldPosture = foldPosture,
                    onDone = { store.send("kind" to "replayDone") },
                )
            }

            // Game modal sheets
            val activeGame = ui.game
            val sheet = gameSheet
            if (activeGame != null && sheet != null) {
                when (sheet) {
                    GameSheet.DIARY -> DiaryScreen(store = store, diary = activeGame.diary, onDone = { gameSheet = null })
                    GameSheet.REPORT -> WarReportScreen(
                        store = store,
                        rules = ui.rules,
                        report = activeGame.report,
                        roster = activeGame.online?.roster.orEmpty(),
                        onDone = { gameSheet = null },
                    )
                    GameSheet.CHAT -> ChatScreen(
                        store = store,
                        game = activeGame,
                        blockedUsers = onlineState.blockedUsers,
                        onBlockPower = { power, alias -> online.blockPower(power, alias) },
                        onUnblockUser = { online.unblockUser(it) },
                        onReportMessage = { online.reportMessage(it) },
                        onDone = { gameSheet = null },
                    )
                    GameSheet.SETTINGS -> SettingsScreen(
                        store = store,
                        rules = ui.rules,
                        rulebook = ui.rulebook,
                        game = activeGame,
                        animatedDice = ui.animatedDice,
                        onLeaveOnline = { online.closeActiveGame() },
                        onDone = { gameSheet = null },
                    )
                }
            }

            // Home modal screens
            when (homeModal) {
                HomeModal.SOLO_SETUP -> SetupScreen(store = store, rules = ui.rules, onClose = { homeModal = null })
                HomeModal.ONLINE_LOBBY -> OnlineLobbyScreen(store = store, rules = ui.rules, online = online, onDone = { homeModal = null })
                HomeModal.ABOUT -> AboutScreen(onClose = { homeModal = null })
                null -> Unit
            }

            // HTML war report viewer
            openReport?.let { war ->
                ReportDocumentScreen(
                    title = "${store.powerName(war.power)} war report",
                    html = war.html.orEmpty(),
                    onDone = { openReport = null },
                )
            }

            // Suspended-account notice & Play-compliant self-deletion flow
            onlineState.suspendedMethod?.let { method ->
                SuspendedAccountDialog(
                    method = method,
                    online = online,
                    onDone = { online.dismissSuspended() },
                )
            }

            // Confirmation before joining an invite deep link (irontide://join/<code>)
            onlineState.confirmJoinCode?.let { code ->
                ConfirmDialog(
                    title = "Join online game?",
                    message = "Join the game for invite code $code?",
                    confirm = "Join game",
                    onConfirm = { online.confirmJoinPrompt() },
                    onCancel = { online.dismissJoinPrompt() },
                )
            }

            // Toast overlay (kept clear of book fold hinge: stay on the left page)
            ui.toast?.let { msg ->
                val bookEndPad = if (foldPosture is FoldPosture.Book) {
                    (rootWidth - foldPosture.hingeLeftDp + 16.dp).coerceAtLeast(24.dp)
                } else 24.dp
                Box(
                    modifier = Modifier
                        .align(Alignment.TopCenter)
                        .safeDrawingPadding()
                        .padding(
                            top = 74.dp,
                            start = 24.dp,
                            end = bookEndPad,
                        ),
                ) {
                    Text(
                        text = msg,
                        fontSize = 13.sp,
                        color = IronTheme.text,
                        modifier = Modifier
                            .background(IronTheme.ink3, RoundedCornerShape(10.dp))
                            .border(1.dp, IronTheme.brass, RoundedCornerShape(10.dp))
                            .padding(horizontal = 14.dp, vertical = 9.dp),
                    )
                }
            }
        }
    }
}

@Composable
private fun RecoveryScreen(store: GameStore) {
    Box(modifier = Modifier.fillMaxSize().background(IronTheme.ink).safeDrawingPadding(), contentAlignment = Alignment.Center) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier.widthIn(max = 420.dp).padding(24.dp),
        ) {
            Text("Iron Tide closed unexpectedly", fontFamily = FontFamily.Serif, fontSize = 22.sp, fontWeight = FontWeight.Bold, color = IronTheme.text)
            Text(
                "Your game is still saved. Resume it with any open battle closed, or set it aside and start a new one.",
                fontSize = 13.sp,
                color = IronTheme.dim,
                textAlign = TextAlign.Center,
            )
            BrassButton(onClick = { store.resumeSavedGame() }, prominent = true, modifier = Modifier.fillMaxWidth()) {
                Text("Resume my game")
            }
            BrassButton(onClick = { store.setSaveAside() }, modifier = Modifier.fillMaxWidth()) {
                Text("Start a new game")
            }
        }
    }
}
