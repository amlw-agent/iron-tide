package com.johntyler.irontide.ui.screens

import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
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
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.johntyler.irontide.engine.GameStore
import com.johntyler.irontide.engine.GameVM
import com.johntyler.irontide.engine.Rulebook
import com.johntyler.irontide.engine.Rules
import com.johntyler.irontide.ui.game.ConfirmDialog
import com.johntyler.irontide.ui.theme.BrassButton
import com.johntyler.irontide.ui.theme.IronCard
import com.johntyler.irontide.ui.theme.IronTheme
import com.johntyler.irontide.ui.theme.PowerDot

@Composable
fun SettingsScreen(
    store: GameStore,
    rules: Rules,
    rulebook: Rulebook,
    game: GameVM,
    animatedDice: Boolean,
    onLeaveOnline: () -> Unit,
    onDone: () -> Unit,
) {
    var confirmingAbandon by remember { mutableStateOf(false) }
    var showRulebook by remember { mutableStateOf(false) }

    if (showRulebook) {
        RulebookScreen(rulebook = rulebook, onDone = { showRulebook = false })
        return
    }

    Box(modifier = Modifier.fillMaxSize().background(IronTheme.ink2)) {
        Column(modifier = Modifier.fillMaxSize()) {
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
                Text("Settings", fontFamily = FontFamily.Serif, fontSize = 20.sp, fontWeight = FontWeight.Bold, color = IronTheme.text)
                BrassButton(onClick = onDone) { Text("Done") }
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
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        BrassButton(onClick = { onDone(); store.goHome() }, modifier = Modifier.weight(1f)) { Text("Home") }
                        BrassButton(onClick = { showRulebook = true }, modifier = Modifier.weight(1f)) { Text("Rulebook") }
                    }
                }
                if (game.online == null) {
                    IronCard {
                        Text("PLAYERS", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.dim)
                        for (p in rules.powers) {
                            val role = game.controllers[p.id] ?: "human"
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                                PowerDot(p.id, size = 10.dp)
                                Text(p.name, fontSize = 14.sp, color = IronTheme.text, modifier = Modifier.weight(1f))
                                BrassButton(
                                    onClick = { store.send("kind" to "setController", "power" to p.id, "controller" to "human") },
                                    on = role == "human",
                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                                ) { Text("Human", fontSize = 11.sp) }
                                BrassButton(
                                    onClick = { store.send("kind" to "setController", "power" to p.id, "controller" to "bot") },
                                    on = role == "bot",
                                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                                ) { Text("Bot", fontSize = 11.sp) }
                            }
                        }
                    }
                }
                IronCard {
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                        Text("Play battle scenes", fontSize = 14.sp, color = IronTheme.text, modifier = Modifier.weight(1f))
                        Switch(
                            checked = game.header.watch3d,
                            onCheckedChange = { store.send("kind" to "setWatch3d", "on" to it) },
                            colors = SwitchDefaults.colors(checkedTrackColor = IronTheme.brass),
                        )
                    }
                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                        Text("Animated dice (2D board)", fontSize = 14.sp, color = IronTheme.text, modifier = Modifier.weight(1f))
                        Switch(
                            checked = animatedDice,
                            onCheckedChange = { store.setAnimatedDice(it) },
                            colors = SwitchDefaults.colors(checkedTrackColor = IronTheme.brass),
                        )
                    }
                }
                IronCard {
                    if (game.online != null) {
                        BrassButton(onClick = { onDone(); onLeaveOnline(); store.send("kind" to "quit") }, modifier = Modifier.fillMaxWidth()) {
                            Text("Back to online games")
                        }
                        Text("Your match stays on the Iron Tide server and can be reopened anytime from Home.", fontSize = 11.sp, color = IronTheme.dim)
                    } else {
                        BrassButton(onClick = { confirmingAbandon = true }, modifier = Modifier.fillMaxWidth()) {
                            Text("New game…", color = IronTheme.bad)
                        }
                    }
                }
            }
        }

        if (confirmingAbandon) {
            ConfirmDialog(
                title = "Abandon this game and start a new one?",
                message = null,
                confirm = "Abandon game",
                onConfirm = { confirmingAbandon = false; onDone(); store.send("kind" to "quit") },
                onCancel = { confirmingAbandon = false },
            )
        }
    }
}

@Composable
fun AboutScreen(onClose: () -> Unit) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = Modifier
            .fillMaxSize()
            .background(IronTheme.ink)
            .safeDrawingPadding()
            .verticalScroll(rememberScrollState())
            .padding(24.dp),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(14.dp), modifier = Modifier.widthIn(max = 560.dp).fillMaxWidth()) {
            Text("About this game and AI use", fontFamily = FontFamily.Serif, fontSize = 22.sp, fontWeight = FontWeight.Bold, color = IronTheme.text)
            Text(
                "I built Iron Tide with Claude, an AI assistant made by Anthropic. I am a hobbyist war strategy gamer, and I have played video and board strategy games for more than 20 years, including Axis & Allies, Stellaris, the Total War series, Age of Empires II and IV, and countless tabletop games.",
                fontSize = 14.sp,
                color = IronTheme.text,
            )
            Text(
                "I used AI because I am one person making this in my spare time. I have put real thought and care into the mechanics and the balance, and I believe long-time players of tabletop grand strategy games will find it compelling.",
                fontSize = 14.sp,
                color = IronTheme.text,
            )
            Text("Feedback is welcome. Email me at support@irontide1942.com.", fontSize = 14.sp, color = IronTheme.brass)
            Text(
                "The games named above are my influences. Iron Tide is an original game and is not affiliated with them.",
                fontSize = 12.sp,
                color = IronTheme.dim,
            )
            Spacer(Modifier.padding(top = 4.dp))
            BrassButton(onClick = onClose, prominent = true) { Text("Close") }
        }
    }
}
