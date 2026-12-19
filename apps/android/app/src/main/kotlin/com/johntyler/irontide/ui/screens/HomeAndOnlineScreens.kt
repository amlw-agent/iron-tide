package com.johntyler.irontide.ui.screens

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.content.Intent
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusDirection
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardCapitalization
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.johntyler.irontide.BuildConfig
import com.johntyler.irontide.R
import com.johntyler.irontide.engine.AppUiState
import com.johntyler.irontide.engine.FinishedWar
import com.johntyler.irontide.engine.GameStore
import com.johntyler.irontide.engine.Rules
import com.johntyler.irontide.online.OnlineRow
import com.johntyler.irontide.online.OnlineService
import com.johntyler.irontide.online.ServerGameDetail
import com.johntyler.irontide.ui.game.ConfirmDialog
import com.johntyler.irontide.ui.game.GameDialog
import com.johntyler.irontide.ui.theme.BrassButton
import com.johntyler.irontide.ui.theme.IronCard
import com.johntyler.irontide.ui.theme.IronTheme

@Composable
fun HomeScreen(
    store: GameStore,
    ui: AppUiState,
    online: OnlineService,
    onOpenSoloSetup: () -> Unit,
    onOpenOnlineLobby: () -> Unit,
    onOpenAbout: () -> Unit,
    onOpenReport: (FinishedWar) -> Unit,
) {
    val context = LocalContext.current
    val onlineState by online.state.collectAsStateWithLifecycle()
    var leavingRow by remember { mutableStateOf<OnlineRow?>(null) }
    var showAccountDialog by remember { mutableStateOf(false) }
    var showFriendsDialog by remember { mutableStateOf(false) }
    var showJoinDialog by remember { mutableStateOf(false) }

    fun shareInvite(code: String) {
        val cm = context.getSystemService(Context.CLIPBOARD_SERVICE) as? ClipboardManager
        cm?.setPrimaryClip(ClipData.newPlainText("Iron Tide invite", code))
        store.showToast("Invite code $code copied")
        runCatching {
            val send = Intent(Intent.ACTION_SEND).apply {
                type = "text/plain"
                putExtra(Intent.EXTRA_TEXT, "Join my Iron Tide game! Code: $code (or open irontide://join/$code)")
            }
            context.startActivity(Intent.createChooser(send, "Share invite code"))
        }
    }

    val mine = onlineState.rows.filter { it.yourTurn }
    val waiting = onlineState.rows.filter { !it.yourTurn && !it.finished }
    val incomingFriends = onlineState.friends.incoming.size

    BoxWithConstraints(
        modifier = Modifier
            .fillMaxSize()
            .background(IronTheme.ink),
    ) {
        val wide = maxWidth >= 560.dp && maxWidth > maxHeight
        val compactPad = if (wide) PaddingValues(horizontal = 12.dp, vertical = 9.dp) else PaddingValues(12.dp)
        val homeBtnPad = if (wide) PaddingValues(horizontal = 12.dp, vertical = 4.dp) else PaddingValues(horizontal = 12.dp, vertical = 6.dp)
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            modifier = Modifier
                .fillMaxSize()
                .safeDrawingPadding()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = if (wide) 16.dp else 20.dp, vertical = if (wide) 8.dp else 12.dp),
        ) {
            Column(
                verticalArrangement = Arrangement.spacedBy(if (wide) 10.dp else 12.dp),
                modifier = Modifier.widthIn(max = if (wide) 1000.dp else 560.dp).fillMaxWidth(),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                    Text(
                        "IRON TIDE",
                        fontFamily = FontFamily.Serif,
                        fontSize = if (wide) 22.sp else 26.sp,
                        fontWeight = FontWeight.Bold,
                        letterSpacing = 5.sp,
                        color = IronTheme.text,
                    )
                    Box(Modifier.width(36.dp).height(2.dp).background(IronTheme.brass))
                    Spacer(Modifier.weight(1f))
                    if (onlineState.loading) CircularProgressIndicator(modifier = Modifier.size(16.dp), strokeWidth = 2.dp, color = IronTheme.brass)
                    if (onlineState.user != null) {
                        BrassButton(onClick = { showFriendsDialog = true }, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                            Text(if (incomingFriends > 0) "Friends ($incomingFriends)" else "Friends", fontSize = 11.sp)
                        }
                    }
                    BrassButton(onClick = { showAccountDialog = true }, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                        Text(onlineState.user?.let { "@${it.handle.ifBlank { it.name }}" } ?: "Online sign in", fontSize = 11.sp)
                    }
                    BrassButton(onClick = onOpenAbout, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                        Text("About / AI use", fontSize = 11.sp)
                    }
                }

                val gamesCol: @Composable (Modifier) -> Unit = { mod ->
                    Column(verticalArrangement = Arrangement.spacedBy(if (wide) 8.dp else 10.dp), modifier = mod) {
                        if (onlineState.invites.isNotEmpty()) {
                            SectionHeading("GAME INVITES (${onlineState.invites.size})", IronTheme.brass)
                            for (inv in onlineState.invites) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .background(IronTheme.ink2, RoundedCornerShape(12.dp))
                                        .border(1.dp, IronTheme.brass, RoundedCornerShape(12.dp))
                                        .padding(horizontal = 12.dp, vertical = 8.dp),
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(inv.name, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.text)
                                        Text(
                                            "From ${inv.from.name ?: inv.from.handle ?: "friend"}${if (inv.groupLabel.isNotBlank()) " · ${inv.groupLabel}" else ""}",
                                            fontSize = 11.sp,
                                            color = IronTheme.dim,
                                        )
                                    }
                                    BrassButton(onClick = { online.acceptInvite(inv.id) }, prominent = true, contentPadding = homeBtnPad) {
                                        Text("Accept", fontSize = 11.5.sp)
                                    }
                                    BrassButton(onClick = { online.declineInvite(inv.id) }, contentPadding = homeBtnPad) {
                                        Text("Decline", fontSize = 11.5.sp)
                                    }
                                }
                            }
                        }

                        SectionHeading(if (mine.isEmpty()) "YOUR MOVE" else "YOUR MOVE (${mine.size})", IronTheme.brass)
                        if (mine.isEmpty()) {
                            IronCard(contentPadding = compactPad, spacing = if (wide) 6.dp else 8.dp) {
                                if (wide) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                                        modifier = Modifier.fillMaxWidth(),
                                    ) {
                                        Column(verticalArrangement = Arrangement.spacedBy(2.dp), modifier = Modifier.weight(1f)) {
                                            Text("Nothing is waiting for you.", fontFamily = FontFamily.Serif, fontSize = 15.sp, fontWeight = FontWeight.Bold, color = IronTheme.text)
                                            Text(
                                                if (onlineState.user == null) "Sign in to play online through the Iron Tide server."
                                                else "All caught up. Start a game or join by invite code.",
                                                fontSize = 11.5.sp,
                                                color = IronTheme.dim,
                                            )
                                        }
                                        if (onlineState.user == null) {
                                            BrassButton(onClick = { showAccountDialog = true }, contentPadding = homeBtnPad) { Text("Sign in", fontSize = 12.sp) }
                                        } else {
                                            BrassButton(onClick = { online.refresh() }, contentPadding = homeBtnPad) { Text("Refresh", fontSize = 12.sp) }
                                        }
                                    }
                                } else {
                                    Text("Nothing is waiting for you.", fontFamily = FontFamily.Serif, fontSize = 16.sp, fontWeight = FontWeight.Bold, color = IronTheme.text)
                                    Text(
                                        if (onlineState.user == null) "Sign in to play online on the Iron Tide server."
                                        else "You are all caught up. Start a new game or join with an invite code.",
                                        fontSize = 12.sp,
                                        color = IronTheme.dim,
                                    )
                                    if (onlineState.user == null) {
                                        BrassButton(onClick = { showAccountDialog = true }) { Text("Sign in to play online") }
                                    } else {
                                        BrassButton(onClick = { online.refresh() }) { Text("Refresh online games") }
                                    }
                                }
                            }
                        } else {
                            for (row in mine) {
                                Column(
                                    verticalArrangement = Arrangement.spacedBy(if (wide) 6.dp else 8.dp),
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .background(IronTheme.ink2, RoundedCornerShape(14.dp))
                                        .border(2.dp, IronTheme.brass, RoundedCornerShape(14.dp))
                                        .padding(if (wide) 11.dp else 14.dp),
                                ) {
                                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                                        Column(verticalArrangement = Arrangement.spacedBy(2.dp), modifier = Modifier.weight(1f)) {
                                            Text(row.title, fontFamily = FontFamily.Serif, fontSize = if (wide) 17.sp else 20.sp, fontWeight = FontWeight.Bold, color = IronTheme.text)
                                            Text(row.status, fontSize = 11.5.sp, color = IronTheme.dim)
                                        }
                                        if (wide) {
                                            BrassButton(onClick = { online.openGame(row.id) }, prominent = true, contentPadding = homeBtnPad) {
                                                Text("Play turn", fontSize = 12.sp)
                                            }
                                            Text(
                                                "Leave",
                                                fontSize = 11.sp,
                                                color = IronTheme.dim,
                                                modifier = Modifier.clickable { leavingRow = row },
                                            )
                                        }
                                    }
                                    if (!wide) {
                                        BrassButton(onClick = { online.openGame(row.id) }, prominent = true, modifier = Modifier.fillMaxWidth()) {
                                            Text("Play your turn")
                                        }
                                        Text(
                                            "Leave game",
                                            fontSize = 11.sp,
                                            color = IronTheme.dim,
                                            modifier = Modifier.clickable { leavingRow = row },
                                        )
                                    }
                                }
                            }
                        }

                        if (ui.soloSaved) {
                            val h = ui.game?.takeIf { it.online == null }?.header
                            Row(
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(12.dp),
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .background(IronTheme.ink3, RoundedCornerShape(12.dp))
                                    .border(1.dp, IronTheme.line.copy(alpha = 0.6f), RoundedCornerShape(12.dp))
                                    .clickable { store.resumeSolo() }
                                    .padding(horizontal = 12.dp, vertical = if (wide) 9.dp else 12.dp),
                            ) {
                                Column(verticalArrangement = Arrangement.spacedBy(2.dp), modifier = Modifier.weight(1f)) {
                                    Text("Solo game in progress", fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.text)
                                    if (h != null) Text("Round ${h.round} · ${h.name}", fontSize = 11.5.sp, color = IronTheme.dim)
                                }
                                BrassButton(onClick = { store.resumeSolo() }, contentPadding = homeBtnPad) {
                                    Text("Resume", fontSize = 12.sp, color = IronTheme.brass)
                                }
                            }
                        }

                        if (waiting.isNotEmpty()) {
                            SectionHeading("WAITING FOR OTHERS", IronTheme.dim)
                            for (row in waiting) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    modifier = Modifier
                                        .fillMaxWidth()
                                        .background(IronTheme.ink3, RoundedCornerShape(12.dp))
                                        .border(1.dp, IronTheme.line.copy(alpha = 0.6f), RoundedCornerShape(12.dp))
                                        .clickable { online.openGame(row.id) }
                                        .padding(horizontal = 12.dp, vertical = if (wide) 8.dp else 12.dp),
                                ) {
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(row.title, fontSize = 13.5.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.text)
                                        Text(row.status, fontSize = 11.sp, color = IronTheme.dim)
                                    }
                                    Text(
                                        if (row.isLobby) "Lobby" else "Watch",
                                        fontSize = 12.sp,
                                        fontWeight = FontWeight.SemiBold,
                                        color = IronTheme.brass,
                                    )
                                    Spacer(Modifier.width(12.dp))
                                    Text("Leave", fontSize = 11.sp, color = IronTheme.dim, modifier = Modifier.clickable { leavingRow = row })
                                }
                            }
                        }

                        if (wide) {
                            ProfileCard(store = store, rules = ui.rules, onOpenReport = onOpenReport, compact = true)
                        }
                    }
                }

                val startCol: @Composable (Modifier) -> Unit = { mod ->
                    Column(verticalArrangement = Arrangement.spacedBy(if (wide) 8.dp else 10.dp), modifier = mod) {
                        SectionHeading("START A GAME", IronTheme.dim)
                        IronCard(contentPadding = compactPad, spacing = if (wide) 6.dp else 8.dp) {
                            BrassButton(
                                onClick = {
                                    if (onlineState.user == null) showAccountDialog = true
                                    else online.findGame(2)
                                },
                                contentPadding = homeBtnPad,
                                modifier = Modifier.fillMaxWidth(),
                            ) { Text("Find a game", fontSize = if (wide) 12.5.sp else 14.sp) }
                            BrassButton(
                                onClick = {
                                    if (onlineState.user == null) showAccountDialog = true
                                    else onOpenOnlineLobby()
                                },
                                contentPadding = homeBtnPad,
                                modifier = Modifier.fillMaxWidth(),
                            ) { Text("New online game", fontSize = if (wide) 12.5.sp else 14.sp) }
                            BrassButton(
                                onClick = {
                                    if (onlineState.user == null) showAccountDialog = true
                                    else showJoinDialog = true
                                },
                                contentPadding = homeBtnPad,
                                modifier = Modifier.fillMaxWidth(),
                            ) { Text("Join with invite code", fontSize = if (wide) 12.5.sp else 14.sp) }
                            BrassButton(
                                onClick = onOpenSoloSetup,
                                prominent = true,
                                contentPadding = homeBtnPad,
                                modifier = Modifier.fillMaxWidth(),
                            ) {
                                Text("New solo or hotseat game", fontSize = if (wide) 12.5.sp else 14.sp)
                            }
                            Text(
                                "Play online across Android, iPhone, iPad, and the web.",
                                fontSize = 10.5.sp,
                                color = IronTheme.dim,
                            )
                        }
                        if (!wide) {
                            ProfileCard(store = store, rules = ui.rules, onOpenReport = onOpenReport)
                        }
                    }
                }

                if (wide) {
                    Row(horizontalArrangement = Arrangement.spacedBy(16.dp), modifier = Modifier.fillMaxWidth()) {
                        gamesCol(Modifier.weight(1f))
                        startCol(Modifier.width(310.dp))
                    }
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
                        gamesCol(Modifier.fillMaxWidth())
                        startCol(Modifier.fillMaxWidth())
                    }
                }
            }
        }

        leavingRow?.let { row ->
            ConfirmDialog(
                title = if (row.isLobby) "Leave this lobby?" else "Leave this game?",
                message = if (row.isLobby) "If you host this lobby it will be cancelled; otherwise your seat opens for someone else."
                else "Your powers will be handed to a bot so other players can finish the war.",
                confirm = if (row.isLobby) "Leave lobby" else "Leave game",
                onConfirm = { leavingRow = null; online.leaveGame(row.id) },
                onCancel = { leavingRow = null },
            )
        }

        onlineState.openLobby?.let { lobby ->
            LobbyWaitingDialog(
                store = store,
                lobby = lobby,
                myUserId = onlineState.user?.id,
                onShareCode = { shareInvite(it) },
                onInviteHandle = { handle -> online.inviteFriendToGame(lobby.id, handle) },
                onStartNow = { online.startLobbyNow(lobby.id) },
                onLeave = { online.leaveGame(lobby.id) },
                onClose = { online.closeLobbyModal() },
            )
        }

        if (showAccountDialog) {
            OnlineAccountDialog(online = online, onClose = { showAccountDialog = false })
        }

        if (showFriendsDialog) {
            FriendsDialog(online = online, onClose = { showFriendsDialog = false })
        }

        if (showJoinDialog) {
            JoinCodeDialog(
                onJoin = { code ->
                    showJoinDialog = false
                    online.joinByCode(code)
                },
                onClose = { showJoinDialog = false },
            )
        }
    }
}

@Composable
private fun SectionHeading(text: String, color: androidx.compose.ui.graphics.Color) {
    Text(text, fontFamily = FontFamily.Serif, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 2.sp, color = color)
}

@Composable
fun OnlineLobbyScreen(
    store: GameStore,
    rules: Rules,
    online: OnlineService,
    onDone: () -> Unit,
) {
    val onlineState by online.state.collectAsStateWithLifecycle()
    var name by remember { mutableStateOf("") }
    var players by remember { mutableIntStateOf(2) }
    var side by remember { mutableIntStateOf(0) }
    var hours by remember { mutableDoubleStateOf(24.0) }
    val toggles = remember { mutableStateMapOf<String, Boolean>().apply { putAll(DEFAULT_TOGGLES) } }
    val invited = remember { mutableStateMapOf<String, Boolean>() }
    val sides = rules.onlineSplits["$players"].orEmpty()

    Column(modifier = Modifier.fillMaxSize().background(IronTheme.ink2)) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
            modifier = Modifier
                .fillMaxWidth()
                .background(IronTheme.ink)
                .statusBarsPadding()
                .windowInsetsPadding(WindowInsets.displayCutout.only(WindowInsetsSides.Horizontal))
                .windowInsetsPadding(WindowInsets.navigationBars.only(WindowInsetsSides.Horizontal))
                .padding(horizontal = 16.dp, vertical = 10.dp),
        ) {
            Text("New online game", fontFamily = FontFamily.Serif, fontSize = 20.sp, fontWeight = FontWeight.Bold, color = IronTheme.text)
            BrassButton(onClick = onDone) { Text("Cancel") }
        }
        Column(
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier
                .fillMaxSize()
                .windowInsetsPadding(WindowInsets.displayCutout.only(WindowInsetsSides.Horizontal))
                .windowInsetsPadding(WindowInsets.navigationBars.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom))
                .verticalScroll(rememberScrollState())
                .padding(14.dp),
        ) {
            IronCard {
                Text("WAR NAME", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.dim)
                OutlinedTextField(
                    value = name,
                    onValueChange = { if (it.length <= 60) name = it },
                    placeholder = { Text("War ($players players)", fontSize = 13.sp, color = IronTheme.dim) },
                    singleLine = true,
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = IronTheme.brass,
                        unfocusedBorderColor = IronTheme.line,
                        focusedTextColor = IronTheme.text,
                        unfocusedTextColor = IronTheme.text,
                    ),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            IronCard {
                Text("PLAYERS", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.dim)
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    for (n in 2..5) {
                        BrassButton(onClick = { players = n; side = 0 }, on = players == n) { Text("$n P") }
                    }
                }
                Text("You play:", fontSize = 12.sp, color = IronTheme.dim)
                for (idx in sides.indices) {
                    val label = sides[idx].joinToString(" and ") { store.powerName(it) }
                    BrassButton(onClick = { side = idx }, on = side == idx, modifier = Modifier.fillMaxWidth()) {
                        Text(label, fontSize = 12.sp)
                    }
                }
            }
            if (onlineState.friends.friends.isNotEmpty()) {
                IronCard {
                    Text("INVITE FRIENDS", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.dim)
                    for (f in onlineState.friends.friends) {
                        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                            Column(modifier = Modifier.weight(1f)) {
                                Text(f.name, fontSize = 13.sp, color = IronTheme.text)
                                Text("@${f.handle}", fontSize = 11.sp, color = IronTheme.dim)
                            }
                            Switch(
                                checked = invited[f.id] == true,
                                onCheckedChange = { invited[f.id] = it },
                                colors = SwitchDefaults.colors(checkedTrackColor = IronTheme.brass),
                            )
                        }
                    }
                }
            }
            IronCard {
                Text("TURN TIME LIMIT", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.dim)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                    for (h in listOf(12.0, 24.0, 48.0, 72.0, 168.0)) {
                        BrassButton(onClick = { hours = h }, on = hours == h, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                            Text(if (h == 168.0) "7d" else "${h.toInt()}h", fontSize = 12.sp)
                        }
                    }
                }
            }
            IronCard {
                Text("RULES", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.dim)
                for (o in rules.options) {
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                        Text(o.label, fontSize = 13.sp, color = IronTheme.text, modifier = Modifier.weight(1f))
                        Switch(
                            checked = toggles[o.key] ?: true,
                            onCheckedChange = { toggles[o.key] = it },
                            colors = SwitchDefaults.colors(checkedTrackColor = IronTheme.brass),
                        )
                    }
                }
            }
            BrassButton(
                onClick = {
                    val friendIds = invited.filterValues { it }.keys.take(players - 1)
                    online.createLobby(name, players, side, hours, toggles.toMap(), friendIds) { onDone() }
                },
                prominent = true,
                modifier = Modifier.fillMaxWidth(),
            ) { Text("Create lobby & get invite code") }
            BrassButton(
                onClick = {
                    online.findGame(players)
                    onDone()
                },
                modifier = Modifier.fillMaxWidth(),
            ) { Text("Find a public $players-player game") }
        }
    }
}

@Composable
private fun LobbyWaitingDialog(
    store: GameStore,
    lobby: ServerGameDetail,
    myUserId: String?,
    onShareCode: (String) -> Unit,
    onInviteHandle: (String) -> Unit,
    onStartNow: () -> Unit,
    onLeave: () -> Unit,
    onClose: () -> Unit,
) {
    var inviteHandle by remember { mutableStateOf("") }
    val isHost = myUserId != null && lobby.hostId == myUserId
    val groups = lobby.config.groups ?: listOf(lobby.seats.map { it.power })

    GameDialog(
        badge = "Pre-game lobby",
        title = lobby.name,
        maxWidth = 540.dp,
        onClose = onClose,
    ) {
        if (!lobby.inviteCode.isNullOrBlank()) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .background(IronTheme.ink3, RoundedCornerShape(10.dp))
                    .border(1.dp, IronTheme.brass.copy(alpha = 0.5f), RoundedCornerShape(10.dp))
                    .padding(horizontal = 12.dp, vertical = 8.dp),
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("INVITE CODE", fontSize = 10.sp, letterSpacing = 1.5.sp, color = IronTheme.dim)
                    Text(lobby.inviteCode, fontFamily = FontFamily.Monospace, fontSize = 17.sp, fontWeight = FontWeight.Bold, color = IronTheme.brass)
                }
                BrassButton(onClick = { onShareCode(lobby.inviteCode) }, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                    Text("Share", fontSize = 12.sp)
                }
            }
        }

        Column(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
            Text("SIDES", fontSize = 10.sp, letterSpacing = 1.5.sp, color = IronTheme.dim)
            groups.forEachIndexed { idx, powers ->
                val seat = lobby.seats.firstOrNull { it.power in powers }
                val label = powers.joinToString(" & ") { store.powerName(it) }
                val occupant = when (seat?.kind) {
                    "human" -> (seat.userName ?: "Player") + if (seat.userId == myUserId) " (you)" else ""
                    "bot" -> "CPU"
                    else -> "Open seat"
                }
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(IronTheme.ink3, RoundedCornerShape(8.dp))
                        .padding(horizontal = 10.dp, vertical = 7.dp),
                ) {
                    Text("${idx + 1}. $label", fontSize = 12.5.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.text, modifier = Modifier.weight(1f))
                    Text(
                        occupant,
                        fontSize = 12.sp,
                        color = if (seat?.userId == myUserId) IronTheme.brass else if (seat?.kind == "human") IronTheme.good else IronTheme.dim,
                    )
                }
            }
        }

        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            OutlinedTextField(
                value = inviteHandle,
                onValueChange = { inviteHandle = it },
                label = { Text("Invite friend @handle", fontSize = 11.sp) },
                singleLine = true,
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = IronTheme.brass,
                    unfocusedBorderColor = IronTheme.line,
                    focusedTextColor = IronTheme.text,
                    unfocusedTextColor = IronTheme.text,
                ),
                modifier = Modifier.weight(1f),
            )
            BrassButton(
                onClick = {
                    val h = inviteHandle.trim().removePrefix("@")
                    if (h.isNotEmpty()) {
                        onInviteHandle(h)
                        inviteHandle = ""
                    }
                },
                enabled = inviteHandle.trim().removePrefix("@").length >= 3,
            ) { Text("Invite", fontSize = 12.sp) }
        }

        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            if (isHost) {
                BrassButton(onClick = onStartNow, prominent = true, modifier = Modifier.weight(1f)) {
                    Text("Start now (CPU fills open)", fontSize = 12.sp)
                }
            }
            BrassButton(onClick = onLeave) { Text("Leave", fontSize = 12.sp) }
            BrassButton(onClick = onClose) { Text("Close", fontSize = 12.sp) }
        }
    }
}

@Composable
private fun FriendsDialog(online: OnlineService, onClose: () -> Unit) {
    val st by online.state.collectAsStateWithLifecycle()
    var handle by remember { mutableStateOf("") }

    GameDialog(
        badge = "Social",
        title = "Friends",
        maxWidth = 520.dp,
        onClose = onClose,
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            OutlinedTextField(
                value = handle,
                onValueChange = { handle = it },
                label = { Text("Add friend by @handle", fontSize = 11.sp) },
                singleLine = true,
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = IronTheme.brass,
                    unfocusedBorderColor = IronTheme.line,
                    focusedTextColor = IronTheme.text,
                    unfocusedTextColor = IronTheme.text,
                ),
                modifier = Modifier.weight(1f),
            )
            BrassButton(
                onClick = {
                    val h = handle.trim().removePrefix("@")
                    if (h.isNotEmpty()) {
                        online.addFriend(h)
                        handle = ""
                    }
                },
                prominent = true,
                enabled = handle.trim().removePrefix("@").length >= 3,
            ) { Text("Add") }
        }

        if (st.friends.incoming.isNotEmpty()) {
            Text("INCOMING REQUESTS", fontSize = 10.sp, letterSpacing = 1.5.sp, color = IronTheme.brass)
            for (u in st.friends.incoming) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    Text("${u.name} (@${u.handle})", fontSize = 13.sp, color = IronTheme.text, modifier = Modifier.weight(1f))
                    BrassButton(onClick = { online.acceptFriend(u.id) }, prominent = true, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                        Text("Accept", fontSize = 11.sp)
                    }
                    BrassButton(onClick = { online.removeFriend(u.id) }, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                        Text("Ignore", fontSize = 11.sp)
                    }
                }
            }
        }

        if (st.friends.friends.isEmpty()) {
            Text("No friends added yet. Share your @handle (${st.user?.handle?.let { "@$it" } ?: "—"}) or add someone above.", fontSize = 12.sp, color = IronTheme.dim)
        } else {
            Text("FRIENDS (${st.friends.friends.size})", fontSize = 10.sp, letterSpacing = 1.5.sp, color = IronTheme.dim)
            for (u in st.friends.friends) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    Box(Modifier.size(8.dp).clip(CircleShape).background(if (u.online) IronTheme.good else IronTheme.dim))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(u.name, fontSize = 13.sp, color = IronTheme.text)
                        Text("@${u.handle}${if (u.online) " · online" else ""}", fontSize = 11.sp, color = IronTheme.dim)
                    }
                    BrassButton(onClick = { online.removeFriend(u.id) }, contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp)) {
                        Text("Remove", fontSize = 11.sp)
                    }
                }
            }
        }

        BrassButton(onClick = onClose, modifier = Modifier.align(Alignment.End)) { Text("Done") }
    }
}

@Composable
private fun OnlineAccountDialog(online: OnlineService, onClose: () -> Unit) {
    val context = LocalContext.current
    val st by online.state.collectAsStateWithLifecycle()
    val focusManager = LocalFocusManager.current
    var serverUrl by remember { mutableStateOf(st.serverUrl) }
    var showServerPicker by remember { mutableStateOf(st.serverUrl != BuildConfig.PROD_SERVER_URL) }
    var email by remember { mutableStateOf(st.emailSentTo ?: "") }
    var code by remember { mutableStateOf("") }
    var editName by remember(st.user?.name) { mutableStateOf(st.user?.name ?: "") }
    var editHandle by remember(st.user?.handle) { mutableStateOf(st.user?.handle ?: "") }
    var editNotify by remember(st.user?.notify) { mutableStateOf(st.user?.notify ?: true) }
    var editAnalytics by remember(st.user?.share_analytics) { mutableStateOf(st.user?.share_analytics ?: true) }
    var editPushTeam by remember(st.user?.push_team_chat) { mutableStateOf(st.user?.push_team_chat ?: true) }
    var editPushGlobal by remember(st.user?.push_global_chat) { mutableStateOf(st.user?.push_global_chat ?: false) }
    var confirmingDelete by remember { mutableStateOf(false) }
    var deleteHandleInput by remember { mutableStateOf("") }

    LaunchedEffect(Unit) {
        online.loadAuthConfig()
    }

    val fieldColors = OutlinedTextFieldDefaults.colors(
        focusedBorderColor = IronTheme.brass,
        unfocusedBorderColor = IronTheme.line,
        focusedTextColor = IronTheme.text,
        unfocusedTextColor = IronTheme.text,
    )

    fun submitEmail() {
        focusManager.clearFocus()
        online.setServerUrl(serverUrl)
        val sentTo = st.emailSentTo
        if (sentTo == null) {
            online.startEmailSignIn(email)
        } else {
            online.verifyEmailCode(sentTo, code, onClose)
        }
    }

    GameDialog(
        badge = "Online account",
        title = st.user?.let { "${it.name} (@${it.handle})" } ?: "Sign in to Iron Tide",
        maxWidth = 540.dp,
        onClose = onClose,
    ) {
        val signedInUser = st.user
        if (signedInUser != null) {
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                OutlinedTextField(
                    value = editName,
                    onValueChange = { if (it.length <= 40) editName = it },
                    label = { Text("Display name", fontSize = 11.sp) },
                    singleLine = true,
                    colors = fieldColors,
                    modifier = Modifier.weight(1f),
                )
                OutlinedTextField(
                    value = editHandle,
                    onValueChange = { if (it.length <= 20) editHandle = it.lowercase() },
                    label = { Text("@handle", fontSize = 11.sp) },
                    singleLine = true,
                    colors = fieldColors,
                    modifier = Modifier.weight(1f),
                )
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.fillMaxWidth()) {
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                    Text("Turn emails", fontSize = 12.sp, color = IronTheme.text, modifier = Modifier.weight(1f))
                    Switch(checked = editNotify, onCheckedChange = { editNotify = it }, colors = SwitchDefaults.colors(checkedTrackColor = IronTheme.brass))
                }
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                    Text("Share analytics", fontSize = 12.sp, color = IronTheme.text, modifier = Modifier.weight(1f))
                    Switch(checked = editAnalytics, onCheckedChange = { editAnalytics = it }, colors = SwitchDefaults.colors(checkedTrackColor = IronTheme.brass))
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.fillMaxWidth()) {
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                    Text("Team chat alerts", fontSize = 12.sp, color = IronTheme.text, modifier = Modifier.weight(1f))
                    Switch(checked = editPushTeam, onCheckedChange = { editPushTeam = it }, colors = SwitchDefaults.colors(checkedTrackColor = IronTheme.brass))
                }
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.weight(1f)) {
                    Text("Global chat alerts", fontSize = 12.sp, color = IronTheme.text, modifier = Modifier.weight(1f))
                    Switch(checked = editPushGlobal, onCheckedChange = { editPushGlobal = it }, colors = SwitchDefaults.colors(checkedTrackColor = IronTheme.brass))
                }
            }
            if (BuildConfig.DEBUG) {
                if (showServerPicker) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                        OutlinedTextField(
                            value = serverUrl,
                            onValueChange = { serverUrl = it },
                            label = { Text("Server URL", fontSize = 11.sp) },
                            singleLine = true,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, autoCorrectEnabled = false, imeAction = ImeAction.Done),
                            colors = fieldColors,
                            modifier = Modifier.weight(1f),
                        )
                        BrassButton(
                            onClick = { online.setServerUrl(serverUrl); onClose() },
                            enabled = serverUrl.trim().trimEnd('/') != st.serverUrl,
                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                        ) { Text("Switch", fontSize = 11.sp) }
                    }
                } else {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                        Text("Server: ${serverUrl.removePrefix("https://").removePrefix("http://")}", fontSize = 11.sp, color = IronTheme.dim, modifier = Modifier.weight(1f))
                        Text("Change", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.brass, modifier = Modifier.clickable { showServerPicker = true })
                    }
                }
            }
            if (confirmingDelete) {
                val expectedHandle = signedInUser.handle.lowercase()
                val matches = deleteHandleInput.trim().removePrefix("@").lowercase() == expectedHandle && expectedHandle.isNotEmpty()
                Column(
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier
                        .fillMaxWidth()
                        .background(IronTheme.ink3, RoundedCornerShape(10.dp))
                        .border(1.dp, IronTheme.bad.copy(alpha = 0.7f), RoundedCornerShape(10.dp))
                        .padding(12.dp),
                ) {
                    Text(
                        "Delete your account permanently?",
                        fontSize = 13.sp,
                        fontWeight = FontWeight.SemiBold,
                        color = IronTheme.bad,
                    )
                    Text(
                        "Removes your email, profile, sessions, push tokens, friends, blocks, and war record immediately. Running games continue with CPU control. Type @$expectedHandle to confirm.",
                        fontSize = 11.sp,
                        color = IronTheme.dim,
                    )
                    OutlinedTextField(
                        value = deleteHandleInput,
                        onValueChange = { if (it.length <= 24) deleteHandleInput = it },
                        label = { Text("Type @$expectedHandle", fontSize = 11.sp) },
                        singleLine = true,
                        colors = fieldColors,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                        BrassButton(
                            onClick = { confirmingDelete = false; deleteHandleInput = "" },
                            modifier = Modifier.weight(1f),
                        ) { Text("Cancel") }
                        BrassButton(
                            onClick = { online.deleteAccount(onDeleted = onClose) },
                            enabled = !st.loading && matches,
                            modifier = Modifier.weight(1f),
                        ) { Text("Delete permanently", color = if (matches) IronTheme.bad else IronTheme.dim) }
                    }
                }
            } else {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    BrassButton(
                        onClick = {
                            online.updateProfile(
                                name = editName.trim().ifEmpty { null },
                                handle = editHandle.trim().removePrefix("@").ifEmpty { null },
                                notify = editNotify,
                                shareAnalytics = editAnalytics,
                                pushTeamChat = editPushTeam,
                                pushGlobalChat = editPushGlobal,
                                onSaved = onClose,
                            )
                        },
                        prominent = true,
                        modifier = Modifier.weight(1f),
                    ) { Text("Save profile") }
                    BrassButton(onClick = { online.signOut(); onClose() }) { Text("Sign out") }
                    BrassButton(
                        onClick = { confirmingDelete = true; deleteHandleInput = "" },
                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                    ) { Text("Delete", fontSize = 12.sp, color = IronTheme.bad) }
                }
            }
        } else {
            // Dark-theme Sign in with Google button (Google branding guidelines)
            if (st.authConfig.google != null) {
                GoogleSignInButton(
                    enabled = !st.loading,
                    onClick = {
                        focusManager.clearFocus()
                        if (BuildConfig.DEBUG) online.setServerUrl(serverUrl)
                        online.startGoogleSignIn(context, onClose)
                    },
                    modifier = Modifier.fillMaxWidth(),
                )

                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    Box(Modifier.weight(1f).height(1.dp).background(IronTheme.line.copy(alpha = 0.5f)))
                    Text("or sign in with an emailed code", fontSize = 11.sp, color = IronTheme.dim)
                    Box(Modifier.weight(1f).height(1.dp).background(IronTheme.line.copy(alpha = 0.5f)))
                }
            }

            if (st.emailSentTo == null) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    OutlinedTextField(
                        value = email,
                        onValueChange = { email = it },
                        label = { Text("Email", fontSize = 11.sp) },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(
                            keyboardType = KeyboardType.Email,
                            autoCorrectEnabled = false,
                            imeAction = ImeAction.Go,
                        ),
                        keyboardActions = KeyboardActions(onGo = { if (email.contains("@")) submitEmail() }),
                        colors = fieldColors,
                        modifier = Modifier.weight(1f),
                    )
                    BrassButton(
                        onClick = { submitEmail() },
                        enabled = !st.loading && email.contains("@"),
                    ) { Text("Send code", fontSize = 12.sp) }
                }
            } else {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    OutlinedTextField(
                        value = code,
                        onValueChange = { if (it.length <= 8) code = it },
                        label = { Text("6-digit code for ${st.emailSentTo}", fontSize = 11.sp) },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number, autoCorrectEnabled = false, imeAction = ImeAction.Go),
                        keyboardActions = KeyboardActions(onGo = { if (code.trim().length >= 6) submitEmail() }),
                        colors = fieldColors,
                        modifier = Modifier.weight(1f),
                    )
                    BrassButton(
                        onClick = { submitEmail() },
                        prominent = true,
                        enabled = !st.loading && code.trim().length >= 6,
                    ) { Text("Verify", fontSize = 12.sp) }
                    BrassButton(onClick = { code = ""; online.resetEmailStep() }) { Text("Back", fontSize = 11.sp) }
                }
            }

            st.statusNote?.takeIf { it.isNotBlank() }?.let { note ->
                Text(note, fontSize = 11.sp, color = IronTheme.brass)
            }

            if (BuildConfig.DEBUG) {
                if (showServerPicker) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                        OutlinedTextField(
                            value = serverUrl,
                            onValueChange = { serverUrl = it },
                            label = { Text("Server URL", fontSize = 11.sp) },
                            singleLine = true,
                            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Uri, autoCorrectEnabled = false, imeAction = ImeAction.Done),
                            colors = fieldColors,
                            modifier = Modifier.weight(1f),
                        )
                        BrassButton(
                            onClick = { serverUrl = BuildConfig.PROD_SERVER_URL; online.setServerUrl(serverUrl) },
                            on = serverUrl == BuildConfig.PROD_SERVER_URL,
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                        ) { Text("Prod", fontSize = 10.5.sp) }
                        BrassButton(
                            onClick = { serverUrl = BuildConfig.STAGING_SERVER_URL; online.setServerUrl(serverUrl) },
                            on = serverUrl == BuildConfig.STAGING_SERVER_URL,
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                        ) { Text("Staging", fontSize = 10.5.sp) }
                        BrassButton(
                            onClick = { serverUrl = "http://127.0.0.1:3001"; online.setServerUrl(serverUrl) },
                            on = serverUrl == "http://127.0.0.1:3001",
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                        ) { Text("Local", fontSize = 10.5.sp) }
                    }
                } else {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                        Text(
                            "Server: ${serverUrl.removePrefix("https://").removePrefix("http://")}",
                            fontSize = 11.sp,
                            color = IronTheme.dim,
                            modifier = Modifier.weight(1f),
                        )
                        Text(
                            "Change",
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = IronTheme.brass,
                            modifier = Modifier.clickable { showServerPicker = true },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun GoogleSignInButton(
    onClick: () -> Unit,
    enabled: Boolean,
    modifier: Modifier = Modifier,
) {
    Button(
        onClick = onClick,
        enabled = enabled,
        shape = RoundedCornerShape(20.dp),
        border = BorderStroke(1.dp, Color(0xFF8E918F)),
        colors = ButtonDefaults.buttonColors(
            containerColor = Color(0xFF131314),
            contentColor = Color(0xFFE3E3E3),
            disabledContainerColor = Color(0xFF131314).copy(alpha = 0.5f),
            disabledContentColor = Color(0xFFE3E3E3).copy(alpha = 0.5f),
        ),
        contentPadding = PaddingValues(horizontal = 16.dp, vertical = 10.dp),
        modifier = modifier.defaultMinSize(minHeight = 40.dp),
    ) {
        Image(
            painter = painterResource(R.drawable.ic_google_g),
            contentDescription = null,
            modifier = Modifier.size(18.dp),
        )
        Spacer(Modifier.width(12.dp))
        Text(
            "Sign in with Google",
            fontFamily = FontFamily.SansSerif,
            fontWeight = FontWeight.Medium,
            fontSize = 14.sp,
        )
    }
}

@Composable
private fun JoinCodeDialog(onJoin: (String) -> Unit, onClose: () -> Unit) {
    var code by remember { mutableStateOf("") }
    val focusManager = LocalFocusManager.current

    fun submit() {
        val clean = code.trim()
        if (clean.length >= 4) {
            focusManager.clearFocus()
            onJoin(clean)
        }
    }

    GameDialog(
        badge = "Online invite",
        title = "Join with invite code",
        maxWidth = 460.dp,
        onClose = onClose,
    ) {
        OutlinedTextField(
            value = code,
            onValueChange = { code = it },
            label = { Text("Invite code", fontSize = 11.sp) },
            singleLine = true,
            keyboardOptions = KeyboardOptions(
                capitalization = KeyboardCapitalization.None,
                autoCorrectEnabled = false,
                imeAction = ImeAction.Go,
            ),
            keyboardActions = KeyboardActions(onGo = { submit() }),
            colors = OutlinedTextFieldDefaults.colors(
                focusedBorderColor = IronTheme.brass,
                unfocusedBorderColor = IronTheme.line,
                focusedTextColor = IronTheme.text,
                unfocusedTextColor = IronTheme.text,
            ),
            modifier = Modifier.fillMaxWidth(),
        )
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            BrassButton(onClick = { submit() }, prominent = true, enabled = code.trim().length >= 4, modifier = Modifier.weight(1f)) { Text("Join game") }
            BrassButton(onClick = onClose) { Text("Cancel") }
        }
    }
}
