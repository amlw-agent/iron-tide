package com.johntyler.irontide.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Info
import androidx.compose.material3.Icon
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.johntyler.irontide.engine.GameStore
import com.johntyler.irontide.engine.Rules
import com.johntyler.irontide.ui.theme.BrassButton
import com.johntyler.irontide.ui.theme.IronCard
import com.johntyler.irontide.ui.theme.IronTheme
import com.johntyler.irontide.ui.theme.PowerDot
import com.johntyler.irontide.ui.theme.Tokens

val DEFAULT_TOGGLES: Map<String, Boolean> = mapOf(
    "research" to true,
    "power_abilities" to true,
    "loot" to true,
    "neutral_penalty" to true,
    "panama_canal" to true,
    "suez_canal" to true,
    "impassable_borders" to true,
    "arctic_winter" to true,
)

@Composable
fun SetupScreen(
    store: GameStore,
    rules: Rules,
    onClose: () -> Unit,
) {
    val controllers = remember { mutableStateMapOf<String, String>() }
    val toggles = remember { mutableStateMapOf<String, Boolean>().apply { putAll(DEFAULT_TOGGLES) } }
    var infoOpen by remember { mutableStateOf<String?>(null) }

    BoxWithConstraints(
        modifier = Modifier
            .fillMaxSize()
            .background(IronTheme.ink)
            .safeDrawingPadding(),
    ) {
        val wide = maxWidth >= 560.dp && maxWidth > maxHeight
        Column(
            modifier = Modifier
                .fillMaxSize()
                .verticalScroll(rememberScrollState())
                .padding(if (wide) 16.dp else 20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Box(modifier = Modifier.widthIn(max = if (wide) 1000.dp else 560.dp).fillMaxWidth()) {
                val leftCol: @Composable (Modifier) -> Unit = { mod ->
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp), modifier = mod) {
                        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                            Text("IRON TIDE", fontFamily = FontFamily.Serif, fontSize = 28.sp, fontWeight = FontWeight.Bold, letterSpacing = 4.sp, color = IronTheme.text)
                            BrassButton(onClick = onClose) { Text("Cancel") }
                        }
                        Box(Modifier.width(56.dp).height(2.dp).background(IronTheme.brass))
                        Text("Five powers. One world. Hold the victory points to win.", fontFamily = FontFamily.Serif, fontStyle = FontStyle.Italic, fontSize = 16.sp, color = IronTheme.dim)
                        if (rules.capitalRule.title.isNotBlank()) {
                            Column {
                                Text(rules.capitalRule.title.uppercase(), fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.dim)
                                Text(rules.capitalRule.text, fontSize = 11.sp, color = IronTheme.dim)
                            }
                        }
                        IronCard {
                            for (p in rules.powers) {
                                val role = controllers[p.id] ?: "human"
                                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                                    PowerDot(p.id, size = 12.dp)
                                    Column(modifier = Modifier.weight(1f)) {
                                        Text(p.name, fontSize = 14.sp, fontWeight = FontWeight.Medium, color = IronTheme.text)
                                        Text(p.team, fontSize = 11.sp, color = IronTheme.dim)
                                        if (toggles["power_abilities"] != false) {
                                            rules.abilities.firstOrNull { it.id == p.id }?.let { ab ->
                                                Text("${ab.name}. ${ab.text}", fontSize = 11.sp, color = IronTheme.dim)
                                            }
                                        }
                                    }
                                    Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                        BrassButton(
                                            onClick = { controllers[p.id] = "human" },
                                            on = role == "human",
                                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                                        ) { Text("Human", fontSize = 11.sp) }
                                        BrassButton(
                                            onClick = { controllers[p.id] = "bot" },
                                            on = role == "bot",
                                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                                        ) { Text("Bot", fontSize = 11.sp) }
                                    }
                                }
                            }
                        }
                    }
                }

                val rightCol: @Composable (Modifier) -> Unit = { mod ->
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp), modifier = mod) {
                        BrassButton(
                            onClick = {
                                val all = rules.powers.associate { it.id to (controllers[it.id] ?: "human") }
                                store.newGame(all, toggles.toMap())
                                onClose()
                            },
                            prominent = true,
                            modifier = Modifier.fillMaxWidth(),
                        ) { Text("Start game") }
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                            BrassButton(onClick = { controllers.clear() }, modifier = Modifier.weight(1f)) {
                                Text("Hotseat (all human)", fontSize = 12.sp)
                            }
                            BrassButton(
                                onClick = {
                                    controllers.clear()
                                    for (p in rules.powers) if (p.id != "G") controllers[p.id] = "bot"
                                },
                                modifier = Modifier.weight(1f),
                            ) { Text("Solo as Germany", fontSize = 12.sp) }
                        }
                        IronCard {
                            for (o in rules.options) {
                                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                                    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                                        Text(o.label, fontSize = 13.sp, color = IronTheme.text, modifier = Modifier.weight(1f))
                                        Box(
                                            contentAlignment = Alignment.Center,
                                            modifier = Modifier
                                                .size(Tokens.minTarget.dp)
                                                .clickable { infoOpen = if (infoOpen == o.key) null else o.key },
                                        ) {
                                            Icon(
                                                Icons.Default.Info,
                                                contentDescription = "About ${o.label}",
                                                tint = IronTheme.brass,
                                                modifier = Modifier.size(18.dp),
                                            )
                                        }
                                        Spacer(Modifier.width(8.dp))
                                        Switch(
                                            checked = toggles[o.key] ?: true,
                                            onCheckedChange = { toggles[o.key] = it },
                                            colors = SwitchDefaults.colors(checkedTrackColor = IronTheme.brass),
                                        )
                                    }
                                    if (infoOpen == o.key) Text(o.text, fontSize = 11.sp, color = IronTheme.dim)
                                }
                            }
                        }
                        Text("Coastlines and borders: Natural Earth (public domain). Textures: Poly Haven (CC0).", fontSize = 10.sp, color = IronTheme.dim)
                    }
                }

                if (wide) {
                    Row(horizontalArrangement = Arrangement.spacedBy(16.dp), modifier = Modifier.fillMaxWidth()) {
                        leftCol(Modifier.weight(1f))
                        rightCol(Modifier.weight(1f))
                    }
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(16.dp), modifier = Modifier.fillMaxWidth()) {
                        leftCol(Modifier.fillMaxWidth())
                        rightCol(Modifier.fillMaxWidth())
                    }
                }
            }
        }
    }
}
