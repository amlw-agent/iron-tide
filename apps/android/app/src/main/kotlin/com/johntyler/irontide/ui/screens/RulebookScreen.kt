package com.johntyler.irontide.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontStyle
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.johntyler.irontide.engine.Rulebook
import com.johntyler.irontide.ui.theme.BrassButton
import com.johntyler.irontide.ui.theme.IronTheme

private fun parseBold(s: String): AnnotatedString = buildAnnotatedString {
    val parts = s.split("**")
    parts.forEachIndexed { idx, part ->
        if (idx % 2 == 1) withStyle(SpanStyle(fontWeight = FontWeight.Bold)) { append(part) }
        else append(part)
    }
}

@Composable
fun RulebookScreen(rulebook: Rulebook, onDone: () -> Unit) {
    var selectedId by remember(rulebook) { mutableStateOf(rulebook.chapters.firstOrNull()?.id) }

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
            Text("Rulebook", fontFamily = FontFamily.Serif, fontSize = 20.sp, fontWeight = FontWeight.Bold, color = IronTheme.text)
            BrassButton(onClick = onDone) { Text("Done") }
        }

        BoxWithConstraints(
            modifier = Modifier
                .fillMaxSize()
                .windowInsetsPadding(WindowInsets.displayCutout.only(WindowInsetsSides.Horizontal))
                .windowInsetsPadding(WindowInsets.navigationBars.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom)),
        ) {
            val wide = maxWidth >= 600.dp
            val selected = rulebook.chapters.firstOrNull { it.id == selectedId }
            if (wide) {
                Row(modifier = Modifier.fillMaxSize()) {
                    Column(
                        verticalArrangement = Arrangement.spacedBy(4.dp),
                        modifier = Modifier
                            .width(240.dp)
                            .fillMaxHeight()
                            .background(IronTheme.ink)
                            .verticalScroll(rememberScrollState())
                            .padding(8.dp),
                    ) {
                        for (c in rulebook.chapters) {
                            val on = c.id == selectedId
                            Column(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .background(if (on) IronTheme.ink3 else IronTheme.ink, RoundedCornerShape(8.dp))
                                    .border(1.dp, if (on) IronTheme.brass else IronTheme.lineSoft, RoundedCornerShape(8.dp))
                                    .clickable { selectedId = c.id }
                                    .padding(10.dp),
                            ) {
                                Text(c.title, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = if (on) IronTheme.brass else IronTheme.text)
                                Text(c.summary, fontSize = 11.sp, color = IronTheme.dim, maxLines = 2)
                            }
                        }
                    }
                    if (selected != null) ChapterBody(selected, Modifier.weight(1f).fillMaxHeight())
                }
            } else if (selected == null) {
                Column(
                    verticalArrangement = Arrangement.spacedBy(6.dp),
                    modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(12.dp),
                ) {
                    for (c in rulebook.chapters) {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .background(IronTheme.ink3, RoundedCornerShape(10.dp))
                                .clickable { selectedId = c.id }
                                .padding(12.dp),
                        ) {
                            Text(c.title, fontSize = 14.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.text)
                            Text(c.summary, fontSize = 12.sp, color = IronTheme.dim)
                        }
                    }
                }
            } else {
                Column(modifier = Modifier.fillMaxSize()) {
                    BrassButton(onClick = { selectedId = null }, modifier = Modifier.padding(10.dp)) { Text("‹ Chapters") }
                    ChapterBody(selected, Modifier.weight(1f).fillMaxWidth())
                }
            }
        }
    }
}

@Composable
private fun ChapterBody(chapter: Rulebook.Chapter, modifier: Modifier = Modifier) {
    Column(
        verticalArrangement = Arrangement.spacedBy(10.dp),
        modifier = modifier.verticalScroll(rememberScrollState()).padding(16.dp),
    ) {
        Text(chapter.title, fontFamily = FontFamily.Serif, fontSize = 22.sp, fontWeight = FontWeight.Bold, color = IronTheme.text)
        Text(chapter.summary, fontSize = 13.sp, fontStyle = FontStyle.Italic, color = IronTheme.dim)
        for (b in chapter.blocks) {
            when (b.k) {
                "p" -> Text(parseBold(b.text ?: ""), fontSize = 14.sp, color = IronTheme.text)
                "h" -> Text(parseBold(b.text ?: ""), fontFamily = FontFamily.Serif, fontSize = 18.sp, fontWeight = FontWeight.Bold, color = IronTheme.brass, modifier = Modifier.padding(top = 8.dp))
                "list" -> Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    for (item in b.items.orEmpty()) Text(parseBold("• $item"), fontSize = 13.sp, color = IronTheme.text)
                }
                "note" -> {
                    val bg = (if (b.tone == "warn") IronTheme.bad else IronTheme.brass).copy(alpha = 0.16f)
                    Text(
                        parseBold(b.text ?: ""),
                        fontSize = 13.sp,
                        color = IronTheme.text,
                        modifier = Modifier.fillMaxWidth().background(bg, RoundedCornerShape(8.dp)).padding(10.dp),
                    )
                }
                "table" -> Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    for (row in b.rows.orEmpty()) {
                        Column(
                            verticalArrangement = Arrangement.spacedBy(2.dp),
                            modifier = Modifier.fillMaxWidth().background(IronTheme.ink3, RoundedCornerShape(8.dp)).padding(10.dp),
                        ) {
                            row.firstOrNull()?.let { Text(it, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.text) }
                            val head = b.head.orEmpty()
                            for (i in 1 until row.size) {
                                val line = if (i < head.size && row.size > 2) "**${head[i]}:** ${row[i]}" else row[i]
                                Text(parseBold(line), fontSize = 12.sp, color = IronTheme.dim)
                            }
                        }
                    }
                }
            }
        }
    }
}
