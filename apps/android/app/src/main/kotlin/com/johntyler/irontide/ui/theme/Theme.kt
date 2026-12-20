package com.johntyler.irontide.ui.theme

import android.graphics.BitmapFactory
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.util.concurrent.ConcurrentHashMap
import kotlin.math.roundToInt

fun parseHexColor(hex: String, alpha: Float = 1f): Color {
    val clean = hex.removePrefix("#")
    val v = clean.toLongOrNull(16) ?: 0x999999L
    val r = ((v shr 16) and 0xFF) / 255f
    val g = ((v shr 8) and 0xFF) / 255f
    val b = (v and 0xFF) / 255f
    return Color(r, g, b, alpha)
}

/** Active power id in the current turn; prominent BrassButtons fill with this power's colour. */
val LocalActivePower = compositionLocalOf<String?> { null }

object IronTheme {
    val ink = parseHexColor(Tokens.ink)
    val ink2 = parseHexColor(Tokens.ink2)
    val ink3 = parseHexColor(Tokens.ink3)
    val line = parseHexColor(Tokens.line)
    val lineSoft = parseHexColor(Tokens.lineSoft)
    val text = parseHexColor(Tokens.text)
    val dim = parseHexColor(Tokens.dim)
    val faint = parseHexColor(Tokens.faint)
    val brass = parseHexColor(Tokens.brass)
    val brass2 = parseHexColor(Tokens.brass2)
    val paper = parseHexColor(Tokens.paper)
    val paperInk = parseHexColor(Tokens.paperInk)
    val good = parseHexColor(Tokens.good)
    val bad = parseHexColor(Tokens.bad)
    val hit = Color(0xFF2F9E4F)
    val miss = Color(0xFFB23A35)

    private val powerColorCache = Tokens.powers.mapValues { parseHexColor(it.value) }
    private val powerInkCache = Tokens.powerInks.mapValues { parseHexColor(it.value) }
    private val teamColorCache = Tokens.teams.mapValues { parseHexColor(it.value) }
    private val neutralColor = powerColorCache["N"] ?: Color(0xFF9A8F6C)
    private val defaultInk = powerInkCache.values.firstOrNull() ?: parseHexColor(Tokens.ink)
    val arrowCasing = parseHexColor(Tokens.arrowCasing)
    private val defaultTeamEdge = teamColorCache["edge"] ?: Color(0xFF9B9279)

    fun powerColor(id: String): Color = powerColorCache[id] ?: neutralColor
    fun powerInk(id: String): Color = powerInkCache[id] ?: defaultInk
    fun teamColor(team: String): Color = teamColorCache[team] ?: brass
    fun teamEdge(): Color = defaultTeamEdge
}

private val IronDarkColorScheme = darkColorScheme(
    primary = IronTheme.brass,
    onPrimary = IronTheme.powerInk("N"),
    background = IronTheme.ink,
    onBackground = IronTheme.text,
    surface = IronTheme.ink2,
    onSurface = IronTheme.text,
    surfaceVariant = IronTheme.ink3,
    onSurfaceVariant = IronTheme.dim,
    outline = IronTheme.line,
    error = IronTheme.bad,
)

@Composable
fun IronTideTheme(activePower: String? = null, content: @Composable () -> Unit) {
    CompositionLocalProvider(LocalActivePower provides activePower) {
        MaterialTheme(
            colorScheme = IronDarkColorScheme,
            content = content,
        )
    }
}

@Composable
fun BrassButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    prominent: Boolean = false,
    on: Boolean = false,
    enabled: Boolean = true,
    contentPadding: PaddingValues = PaddingValues(horizontal = 12.dp, vertical = 6.dp),
    content: @Composable RowScope.() -> Unit,
) {
    val power = LocalActivePower.current
    val fill = when {
        prominent -> power?.let { IronTheme.powerColor(it) } ?: IronTheme.brass
        on -> Color(0xFF3A2E18)
        else -> IronTheme.ink3
    }
    val ink = when {
        prominent -> power?.let { IronTheme.powerInk(it) } ?: IronTheme.powerInk("N")
        else -> IronTheme.text
    }
    val borderColor = when {
        prominent -> fill
        on -> IronTheme.brass
        else -> IronTheme.line
    }
    Button(
        onClick = onClick,
        enabled = enabled,
        modifier = modifier.defaultMinSize(minWidth = Tokens.minTarget.dp, minHeight = Tokens.minTarget.dp),
        shape = RoundedCornerShape(9.dp),
        border = BorderStroke(1.dp, if (enabled) borderColor else borderColor.copy(alpha = 0.4f)),
        colors = ButtonDefaults.buttonColors(
            containerColor = fill,
            contentColor = ink,
            disabledContainerColor = fill.copy(alpha = 0.38f),
            disabledContentColor = ink.copy(alpha = 0.55f),
        ),
        contentPadding = contentPadding,
        content = content,
    )
}

@Composable
fun IronCard(
    modifier: Modifier = Modifier,
    contentPadding: PaddingValues = PaddingValues(12.dp),
    spacing: androidx.compose.ui.unit.Dp = 8.dp,
    content: @Composable ColumnScope.() -> Unit,
) {
    Column(
        verticalArrangement = Arrangement.spacedBy(spacing),
        modifier = modifier
            .fillMaxWidth()
            .background(IronTheme.ink3, RoundedCornerShape(12.dp))
            .border(1.dp, IronTheme.line.copy(alpha = 0.6f), RoundedCornerShape(12.dp))
            .padding(contentPadding),
        content = content,
    )
}

@Composable
fun PowerDot(power: String, modifier: Modifier = Modifier, size: Dp = 10.dp) {
    Box(
        modifier = modifier
            .size(size)
            .clip(CircleShape)
            .background(IronTheme.powerColor(power)),
    )
}

private val pieceImageCache = ConcurrentHashMap<String, ImageBitmap>()

@Composable
fun PieceIcon(owner: String, type: String, modifier: Modifier = Modifier, size: Dp = 24.dp) {
    val ctx = LocalContext.current
    val key = "${owner}_${if (type == "mobile_aa_gun") "aa_gun" else type}.png"
    val bitmap = remember(key) {
        pieceImageCache.getOrPut(key) {
            runCatching {
                ctx.assets.open("generated/pieces/$key").use { BitmapFactory.decodeStream(it) }?.asImageBitmap()
            }.getOrNull() ?: ImageBitmap(1, 1)
        }
    }
    Image(
        bitmap = bitmap,
        contentDescription = null,
        contentScale = ContentScale.Fit,
        modifier = modifier.size(width = size * 1.35f, height = size),
    )
}

@Composable
fun OddsBar(win: Double, draw: Double, lose: Double, modifier: Modifier = Modifier) {
    val w = win.toFloat().coerceAtLeast(0f)
    val d = draw.toFloat().coerceAtLeast(0f)
    val l = lose.toFloat().coerceAtLeast(0f)
    val total = (w + d + l).coerceAtLeast(0.0001f)
    Column(verticalArrangement = Arrangement.spacedBy(4.dp), modifier = modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(8.dp)
                .clip(CircleShape)
                .background(IronTheme.ink),
        ) {
            if (w > 0f) Box(Modifier.weight(w / total).fillMaxHeight().background(IronTheme.good))
            if (d > 0f) Box(Modifier.weight(d / total).fillMaxHeight().background(IronTheme.dim))
            if (l > 0f) Box(Modifier.weight(l / total).fillMaxHeight().background(IronTheme.bad))
        }
        Text(
            text = "Attacker wins ${(win * 100).roundToInt()}% · draw ${(draw * 100).roundToInt()}% · defender holds ${(lose * 100).roundToInt()}%",
            color = IronTheme.dim,
            fontSize = 11.sp,
            fontWeight = FontWeight.Normal,
        )
    }
}
