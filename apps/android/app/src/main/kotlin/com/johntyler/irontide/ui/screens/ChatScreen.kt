package com.johntyler.irontide.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.rememberLazyListState
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.MoreVert
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.johntyler.irontide.engine.GameStore
import com.johntyler.irontide.engine.GameVM
import com.johntyler.irontide.online.BlockedEntry
import com.johntyler.irontide.ui.game.GameDialog
import com.johntyler.irontide.ui.theme.BrassButton
import com.johntyler.irontide.ui.theme.IronTheme
import com.johntyler.irontide.ui.theme.PowerDot
import com.johntyler.irontide.ui.theme.Tokens

@Composable
fun ChatScreen(
    store: GameStore,
    game: GameVM,
    blockedUsers: List<BlockedEntry> = emptyList(),
    onBlockPower: ((power: String, alias: String?) -> Unit)? = null,
    onUnblockUser: ((String) -> Unit)? = null,
    onReportMessage: ((Int) -> Unit)? = null,
    onDone: () -> Unit,
) {
    val chat = game.chat
    var channel by remember { mutableStateOf("all") }
    var text by remember { mutableStateOf("") }
    var speakerMenu by remember { mutableStateOf(false) }
    var safetyMenu by remember { mutableStateOf(false) }
    var showBlockedDialog by remember { mutableStateOf(false) }
    val listState = rememberLazyListState()
    val teamLabel = if (chat.team == "Allies") "Allies" else "Axis"

    val shown = remember(chat.messages, channel) {
        chat.messages.filter { it.channel == channel }
    }

    LaunchedEffect(chat.last) {
        if (chat.unread > 0) store.send("kind" to "chatSeen", "id" to chat.last)
    }
    LaunchedEffect(chat.sent) {
        text = ""
    }
    LaunchedEffect(shown.size) {
        if (shown.isNotEmpty()) listState.animateScrollToItem(shown.lastIndex)
    }

    fun send() {
        val trimmed = text.trim()
        if (chat.canSend && chat.asPower != null && trimmed.isNotEmpty()) {
            store.send("kind" to "chatSend", "channel" to channel, "text" to trimmed)
        }
    }

    Box(modifier = Modifier.fillMaxSize().background(IronTheme.ink2)) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .imePadding(),
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .background(IronTheme.ink)
                    .statusBarsPadding()
                    .windowInsetsPadding(WindowInsets.displayCutout.only(WindowInsetsSides.Horizontal))
                    .windowInsetsPadding(WindowInsets.navigationBars.only(WindowInsetsSides.Horizontal))
                    .padding(horizontal = 16.dp, vertical = 6.dp),
            ) {
                Text("Chat", fontFamily = FontFamily.Serif, fontSize = 18.sp, fontWeight = FontWeight.Bold, color = IronTheme.text)
                if (chat.speakers.size > 1) {
                    Box {
                        BrassButton(onClick = { speakerMenu = true }, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                            Text("As ${chat.asPower?.let { store.powerName(it) } ?: "…"}", fontSize = 11.sp)
                        }
                        DropdownMenu(expanded = speakerMenu, onDismissRequest = { speakerMenu = false }) {
                            for (sp in chat.speakers) {
                                DropdownMenuItem(text = { Text(sp.name) }, onClick = {
                                    speakerMenu = false
                                    store.send("kind" to "chatAs", "power" to sp.id)
                                })
                            }
                        }
                    }
                }
                Spacer(Modifier.weight(1f))
                BrassButton(onClick = { channel = "all" }, on = channel == "all", contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                    Text("World at war", fontSize = 11.sp)
                }
                BrassButton(onClick = { channel = "team" }, on = channel == "team", contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                    Text("$teamLabel only", fontSize = 11.sp)
                }
                if ((chat.players.isNotEmpty() || blockedUsers.isNotEmpty()) && (onBlockPower != null || onUnblockUser != null)) {
                    Box {
                        BrassButton(onClick = { safetyMenu = true }, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                            Text("Safety", fontSize = 11.sp)
                        }
                        DropdownMenu(expanded = safetyMenu, onDismissRequest = { safetyMenu = false }) {
                            for (p in chat.players) {
                                if (p.power.isNotBlank() && onBlockPower != null) {
                                    DropdownMenuItem(text = { Text("Block ${p.alias}") }, onClick = {
                                        safetyMenu = false
                                        onBlockPower.invoke(p.power, p.alias)
                                    })
                                }
                            }
                            if (blockedUsers.isNotEmpty() && onUnblockUser != null) {
                                DropdownMenuItem(text = { Text("Blocked players (${blockedUsers.size})") }, onClick = {
                                    safetyMenu = false
                                    showBlockedDialog = true
                                })
                            }
                        }
                    }
                }
                BrassButton(onClick = onDone, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) { Text("Done", fontSize = 12.sp) }
            }

            if (!chat.note.isNullOrBlank()) {
                Text(
                    chat.note,
                    fontSize = 11.sp,
                    color = IronTheme.brass,
                    modifier = Modifier.fillMaxWidth().background(IronTheme.ink3).padding(horizontal = 12.dp, vertical = 6.dp),
                )
            }

            LazyColumn(
                state = listState,
                verticalArrangement = Arrangement.spacedBy(10.dp),
                contentPadding = PaddingValues(14.dp),
                modifier = Modifier
                    .weight(1f)
                    .fillMaxWidth()
                    .windowInsetsPadding(WindowInsets.displayCutout.only(WindowInsetsSides.Horizontal))
                    .windowInsetsPadding(WindowInsets.navigationBars.only(WindowInsetsSides.Horizontal)),
            ) {
                if (shown.isEmpty()) {
                    item {
                        Text(
                            if (channel == "all") "Nothing said yet. Everyone at the table can read this channel."
                            else "Only the $teamLabel can read this channel.",
                            fontSize = 13.sp,
                            color = IronTheme.dim,
                        )
                    }
                }
                items(shown, key = { it.id }) { m ->
                    var msgMenu by remember { mutableStateOf(false) }
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.Top, modifier = Modifier.fillMaxWidth()) {
                        PowerDot(m.power, size = 10.dp, modifier = Modifier.padding(top = 5.dp))
                        Column(verticalArrangement = Arrangement.spacedBy(2.dp), modifier = Modifier.weight(1f)) {
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                Text(store.powerName(m.power), fontSize = 12.sp, fontWeight = FontWeight.Bold, color = IronTheme.text)
                                val speakerLabel = m.player?.takeIf { it.isNotBlank() } ?: m.author?.takeIf { it.isNotBlank() }
                                if (speakerLabel != null) Text(speakerLabel, fontSize = 11.sp, color = IronTheme.brass)
                                Text("Round ${m.round}", fontSize = 11.sp, color = IronTheme.dim)
                            }
                            Text(m.text, fontSize = 14.sp, color = if (m.own) IronTheme.text else Color(0xFFDDD2B8))
                        }
                        if (!m.own && m.author != null && (onReportMessage != null || onBlockPower != null)) {
                            Box(
                                contentAlignment = Alignment.Center,
                                modifier = Modifier
                                    .size(Tokens.minTarget.dp)
                                    .clickable { msgMenu = true },
                            ) {
                                Icon(
                                    Icons.Default.MoreVert,
                                    contentDescription = "Message options",
                                    tint = IronTheme.dim,
                                    modifier = Modifier.size(18.dp),
                                )
                                DropdownMenu(expanded = msgMenu, onDismissRequest = { msgMenu = false }) {
                                    if (onReportMessage != null) {
                                        DropdownMenuItem(text = { Text("Report message") }, onClick = {
                                            msgMenu = false
                                            onReportMessage.invoke(m.id)
                                        })
                                    }
                                    if (onBlockPower != null) {
                                        DropdownMenuItem(text = { Text("Block ${m.author}") }, onClick = {
                                            msgMenu = false
                                            onBlockPower.invoke(m.power, m.author)
                                        })
                                    }
                                }
                            }
                        }
                    }
                }
            }

            Column(
                verticalArrangement = Arrangement.spacedBy(4.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .background(IronTheme.ink)
                    .windowInsetsPadding(WindowInsets.displayCutout.only(WindowInsetsSides.Horizontal))
                    .windowInsetsPadding(WindowInsets.navigationBars.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom))
                    .padding(horizontal = 16.dp, vertical = 6.dp),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    OutlinedTextField(
                        value = text,
                        onValueChange = { if (it.length <= chat.max) text = it },
                        enabled = chat.canSend && chat.asPower != null,
                        placeholder = { Text(if (channel == "all") "Message the world…" else "Message the $teamLabel…", fontSize = 13.sp, color = IronTheme.dim) },
                        singleLine = true,
                        keyboardOptions = KeyboardOptions(imeAction = ImeAction.Send),
                        keyboardActions = KeyboardActions(onSend = { send() }),
                        colors = OutlinedTextFieldDefaults.colors(
                            focusedBorderColor = IronTheme.brass,
                            unfocusedBorderColor = IronTheme.line,
                            focusedTextColor = IronTheme.text,
                            unfocusedTextColor = IronTheme.text,
                        ),
                        modifier = Modifier.weight(1f),
                    )
                    BrassButton(
                        onClick = { send() },
                        prominent = true,
                        enabled = chat.canSend && chat.asPower != null && text.trim().isNotEmpty(),
                    ) { Text("Send") }
                }
                if (!chat.error.isNullOrBlank()) Text(chat.error, fontSize = 11.sp, color = IronTheme.bad)
                if (chat.speakers.size > 1) {
                    Text(
                        if (game.online != null) "You command multiple powers: pick who is speaking. Alliance messages stay hidden from the other side."
                        else "Hotseat: pick who is speaking. Alliance messages stay hidden from the other side.",
                        fontSize = 10.sp,
                        color = IronTheme.dim,
                    )
                }
            }
        }

        if (showBlockedDialog) {
            GameDialog(title = "Blocked players", onClose = { showBlockedDialog = false }) {
                if (blockedUsers.isEmpty()) {
                    Text("No blocked players.", fontSize = 12.sp, color = IronTheme.dim)
                } else {
                    for (entry in blockedUsers) {
                        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                            Text(entry.alias, fontSize = 13.sp, color = IronTheme.text, modifier = Modifier.weight(1f))
                            BrassButton(onClick = { onUnblockUser?.invoke(entry.id) }, contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp)) {
                                Text("Unblock", fontSize = 11.sp)
                            }
                        }
                    }
                }
                BrassButton(onClick = { showBlockedDialog = false }, modifier = Modifier.fillMaxWidth()) { Text("Done") }
            }
        }
    }
}
