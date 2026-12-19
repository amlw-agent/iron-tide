package com.johntyler.irontide.ui.theme

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.text.InlineTextContent
import androidx.compose.foundation.text.appendInlineContent
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.remember
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathFillType
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.text.Placeholder
import androidx.compose.ui.text.PlaceholderVerticalAlign
import androidx.compose.ui.text.TextStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp

const val COIN_MARKER = "[COIN]"

/** Currency cog-coin vector drawn from `Tokens.currencyPolys`; use `CoinText` with `COIN_MARKER` instead of `'¢'`. */
@Composable
fun CoinIcon(
    modifier: Modifier = Modifier,
    size: Dp = 13.dp,
    tint: Color = LocalContentColor.current,
) {
    val sizePx = with(LocalDensity.current) { size.toPx() }
    val path = remember(sizePx) {
        val k = sizePx / Tokens.currencyBox
        Path().apply {
            fillType = PathFillType.EvenOdd
            for (poly in Tokens.currencyPolys) {
                if (poly.isEmpty()) continue
                moveTo(poly[0].first * k, poly[0].second * k)
                for (i in 1 until poly.size) lineTo(poly[i].first * k, poly[i].second * k)
                close()
            }
        }
    }
    Canvas(modifier = modifier.size(size)) {
        drawPath(path, color = tint)
    }
}

/** Renders text replacing every `[COIN]` marker with the inline cog-coin vector glyph. */
@Composable
fun CoinText(
    text: String,
    modifier: Modifier = Modifier,
    color: Color = Color.Unspecified,
    fontSize: TextUnit = TextUnit.Unspecified,
    fontWeight: FontWeight? = null,
    style: TextStyle = TextStyle.Default,
    maxLines: Int = Int.MAX_VALUE,
    overflow: TextOverflow = TextOverflow.Clip,
) {
    val annotated = remember(text) {
        val parts = text.split(COIN_MARKER)
        buildAnnotatedString {
            parts.forEachIndexed { i, part ->
                append(part)
                if (i < parts.lastIndex) appendInlineContent("coin", " credits")
            }
        }
    }
    val glyphSp = if (fontSize != TextUnit.Unspecified) fontSize else if (style.fontSize != TextUnit.Unspecified) style.fontSize else 14.sp
    val inlineMap = remember(glyphSp, color) {
        mapOf(
            "coin" to InlineTextContent(
                Placeholder(width = glyphSp, height = glyphSp, placeholderVerticalAlign = PlaceholderVerticalAlign.TextCenter),
            ) {
                CoinIcon(size = (glyphSp.value * 0.95f).dp, tint = if (color != Color.Unspecified) color else LocalContentColor.current)
            },
        )
    }
    Text(
        text = annotated,
        inlineContent = inlineMap,
        modifier = modifier,
        color = color,
        fontSize = fontSize,
        fontWeight = fontWeight,
        style = style,
        maxLines = maxLines,
        overflow = overflow,
    )
}
