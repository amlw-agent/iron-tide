package com.johntyler.irontide.ui.game

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawing
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import com.johntyler.irontide.engine.PanelVM
import com.johntyler.irontide.ui.theme.BrassButton
import com.johntyler.irontide.ui.theme.COIN_MARKER
import com.johntyler.irontide.ui.theme.CoinText
import com.johntyler.irontide.ui.theme.IronTheme
import com.johntyler.irontide.ui.theme.Tokens

/** Scrollable themed modal dialog with display-cutout and keyboard insets. */
@Composable
fun GameDialog(
    title: String,
    onClose: () -> Unit,
    badge: String? = null,
    badgeColor: Color = IronTheme.brass,
    edgeColor: Color = IronTheme.line,
    maxWidth: Dp = 480.dp,
    content: @Composable ColumnScope.() -> Unit,
) {
    Dialog(
        onDismissRequest = onClose,
        properties = DialogProperties(
            usePlatformDefaultWidth = false,
            decorFitsSystemWindows = false,
        ),
    ) {
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(Color.Black.copy(alpha = 0.64f))
                .clickable(
                    indication = null,
                    interactionSource = remember { MutableInteractionSource() },
                    onClick = onClose,
                )
                .windowInsetsPadding(WindowInsets.safeDrawing.only(WindowInsetsSides.Top + WindowInsetsSides.Horizontal))
                .imePadding()
                .padding(horizontal = 16.dp, vertical = 10.dp),
            contentAlignment = Alignment.Center,
        ) {
            Column(
                verticalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier
                    .widthIn(max = maxWidth)
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(16.dp))
                    .background(IronTheme.ink2)
                    .border(1.dp, edgeColor, RoundedCornerShape(16.dp))
                    .clickable(
                        indication = null,
                        interactionSource = remember { MutableInteractionSource() },
                        onClick = {},
                    )
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 18.dp, vertical = 16.dp),
            ) {
                Row(
                    verticalAlignment = Alignment.Top,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(2.dp), modifier = Modifier.weight(1f)) {
                        if (badge != null) {
                            Text(
                                text = badge.uppercase(),
                                fontFamily = FontFamily.Serif,
                                fontSize = 11.sp,
                                fontWeight = FontWeight.SemiBold,
                                letterSpacing = 2.sp,
                                color = badgeColor,
                            )
                        }
                        Text(
                            text = title,
                            fontFamily = FontFamily.Serif,
                            fontSize = 20.sp,
                            fontWeight = FontWeight.Bold,
                            color = IronTheme.text,
                        )
                    }
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier
                            .size(Tokens.minTarget.dp)
                            .clip(RoundedCornerShape(8.dp))
                            .clickable(onClick = onClose),
                    ) {
                        Icon(Icons.Default.Close, contentDescription = "Close", tint = IronTheme.dim, modifier = Modifier.size(18.dp))
                    }
                }
                content()
            }
        }
    }
}

@Composable
fun ResearchDialog(r: PanelVM.ResearchResult, onClose: () -> Unit) {
    val wins = r.attempts.filter { it.hit }
    val title = when (wins.size) {
        0 -> "${r.name}'s research comes up empty"
        1 -> "${r.name} makes a breakthrough"
        else -> "${wins.size} breakthroughs for ${r.name}"
    }
    GameDialog(
        badge = if (wins.isEmpty()) "No breakthrough" else "Breakthrough",
        badgeColor = if (wins.isEmpty()) Color(0xFFE07A72) else Color(0xFF6FCF8A),
        edgeColor = if (wins.isEmpty()) Color(0x66B3261E) else Color(0x666FCF8A),
        title = title,
        onClose = onClose,
    ) {
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            for (a in r.attempts) {
                val tone = if (a.hit) IronTheme.hit else IronTheme.miss
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.Center,
                    modifier = Modifier
                        .width(64.dp)
                        .height(56.dp)
                        .background(IronTheme.ink3, RoundedCornerShape(10.dp))
                        .border(1.dp, tone, RoundedCornerShape(10.dp)),
                ) {
                    Text("${a.roll}", fontFamily = FontFamily.Serif, fontSize = 22.sp, fontWeight = FontWeight.Bold, color = tone)
                    Text(if (a.hit) "Success" else "Failed", fontSize = 10.sp, color = tone)
                }
            }
        }
        CoinText(
            text = "Each attempt succeeds on a roll of 2 or less. Rolled ${r.attempts.joinToString(", ") { "${it.roll}" }}. Spent ${r.cost}$COIN_MARKER.",
            fontSize = 13.sp,
            color = IronTheme.dim,
        )
        for (a in wins) {
            if (a.name != null) {
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(9.dp))
                        .background(IronTheme.ink3),
                ) {
                    Box(Modifier.width(3.dp).height(54.dp).background(IronTheme.brass))
                    Column(Modifier.padding(10.dp), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                        Text(a.name, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.text)
                        if (a.text != null) Text(a.text, fontSize = 12.sp, color = IronTheme.dim)
                    }
                }
            }
        }
        if (wins.isEmpty()) {
            Text("Misses carry nothing forward; each attempt is rolled fresh next turn.", fontSize = 12.sp, color = IronTheme.dim)
        }
        BrassButton(onClick = onClose, prominent = true, modifier = Modifier.fillMaxWidth()) {
            Text("Continue to purchase")
        }
    }
}

@Composable
fun AdvanceDialog(ask: PanelVM.AdvanceAsk, onConfirm: () -> Unit, onCancel: () -> Unit) {
    GameDialog(title = ask.title, onClose = onCancel) {
        Text(ask.body, fontSize = 13.sp, color = IronTheme.dim)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            BrassButton(onClick = onCancel, modifier = Modifier.weight(1f)) { Text("Stay here") }
            BrassButton(onClick = onConfirm, prominent = true, modifier = Modifier.weight(1f)) { Text(ask.confirm) }
        }
    }
}

@Composable
fun ConfirmDialog(title: String, message: String?, confirm: String, onConfirm: () -> Unit, onCancel: () -> Unit) {
    GameDialog(title = title, onClose = onCancel) {
        if (!message.isNullOrBlank()) {
            Text(message, fontSize = 13.sp, color = IronTheme.dim)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            BrassButton(onClick = onCancel, modifier = Modifier.weight(1f)) { Text("Cancel") }
            BrassButton(onClick = onConfirm, prominent = true, modifier = Modifier.weight(1f)) { Text(confirm) }
        }
    }
}
