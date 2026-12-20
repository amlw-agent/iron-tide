package com.johntyler.irontide.ui.game

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.offset
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.List
import androidx.compose.material.icons.filled.Cancel
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Remove
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.johntyler.irontide.engine.GameStore
import com.johntyler.irontide.engine.PanelVM
import com.johntyler.irontide.ui.theme.BrassButton
import com.johntyler.irontide.ui.theme.IronTheme
import com.johntyler.irontide.ui.theme.PieceIcon
import com.johntyler.irontide.ui.theme.Tokens

private val COUNT_PREFIX_RE = Regex("^\\d+× ")

/** Compact unit picker and local orders tray shown when the side panel is collapsed. */
@Composable
fun MoveTray(
    store: GameStore,
    loc: PanelVM.Location,
    onOrders: () -> Unit,
    modifier: Modifier = Modifier,
    orders: List<PanelVM.Move> = emptyList(),
) {
    val movableRows = loc.rows.filter { it.movable }
    Column(
        verticalArrangement = Arrangement.spacedBy(4.dp),
        modifier = modifier
            .widthIn(max = 420.dp)
            .background(IronTheme.ink2.copy(alpha = 0.95f), RoundedCornerShape(14.dp))
            .border(1.dp, IronTheme.line, RoundedCornerShape(14.dp))
            .padding(8.dp),
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            Text(
                text = if (loc.picked > 0) "${loc.picked} picked · tap a destination" else loc.name,
                fontSize = 12.sp,
                fontWeight = FontWeight.SemiBold,
                color = IronTheme.text,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f),
            )
            if (movableRows.isNotEmpty()) {
                BrassButton(onClick = { store.send("kind" to "selectAll") }, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                    Text("All", fontSize = 12.sp)
                }
            }
            BrassButton(onClick = onOrders, contentPadding = PaddingValues(6.dp)) {
                Icon(Icons.AutoMirrored.Filled.List, contentDescription = "Orders", modifier = Modifier.size(16.dp))
            }
            BrassButton(onClick = { store.tap(null) }, contentPadding = PaddingValues(6.dp)) {
                Icon(Icons.Default.Close, contentDescription = "Close", modifier = Modifier.size(16.dp))
            }
        }

        if (orders.isNotEmpty() && loc.picked == 0) {
            val maxH = minOf(130, orders.size * 42 + 30).dp
            Column(
                verticalArrangement = Arrangement.spacedBy(2.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = maxH)
                    .verticalScroll(rememberScrollState()),
            ) {
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                    Text("Orders here", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.dim, modifier = Modifier.weight(1f))
                    if (orders.size > 1) {
                        BrassButton(
                            onClick = { store.send("kind" to "cancelOrder", "indices" to orders.map { it.index }) },
                            contentPadding = PaddingValues(horizontal = 8.dp, vertical = 3.dp),
                        ) {
                            Text("Cancel all ${orders.size}", fontSize = 11.sp)
                        }
                    }
                }
                for (m in orders) {
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        Column(modifier = Modifier.weight(1f)) {
                            Text(m.text, fontSize = 12.sp, color = IronTheme.text, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            if (m.sub.isNotBlank()) {
                                Text(m.sub, fontSize = 10.sp, color = IronTheme.dim, maxLines = 1, overflow = TextOverflow.Ellipsis)
                            }
                        }
                        Box(
                            contentAlignment = Alignment.Center,
                            modifier = Modifier
                                .size(Tokens.minTarget.dp)
                                .clickable { store.send("kind" to "cancelOrder", "index" to m.index) },
                        ) {
                            Icon(
                                Icons.Default.Cancel,
                                contentDescription = "Cancel ${m.text}, ${m.sub}",
                                tint = IronTheme.dim,
                                modifier = Modifier.size(20.dp),
                            )
                        }
                    }
                }
            }
        }

        if (movableRows.isNotEmpty()) {
            Row(
                horizontalArrangement = Arrangement.spacedBy(8.dp),
                modifier = Modifier
                    .horizontalScroll(rememberScrollState())
                    .padding(top = 6.dp, end = 8.dp),
            ) {
                for (row in movableRows) {
                    val unitName = row.label.replace(COUNT_PREFIX_RE, "")
                    val ad = row.stats.substringBefore("·").trim()
                    Box {
                        BrassButton(
                            onClick = { store.send("kind" to "bump", "key" to row.key, "delta" to 1) },
                            on = row.selected > 0,
                            contentPadding = PaddingValues(4.dp),
                            modifier = Modifier.size(width = 92.dp, height = 82.dp),
                        ) {
                            Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(1.dp)) {
                                PieceIcon(owner = row.owner, type = row.type, size = 26.dp)
                                Text(unitName, fontSize = 10.sp, fontWeight = FontWeight.SemiBold, maxLines = 1, overflow = TextOverflow.Ellipsis)
                                Text("A/D $ad", fontSize = 9.sp, color = IronTheme.dim)
                                Text("${row.selected}/${row.max}", fontSize = 12.sp, fontWeight = FontWeight.Bold)
                            }
                        }
                        if (row.selected > 0) {
                            Box(
                                contentAlignment = Alignment.Center,
                                modifier = Modifier
                                    .align(Alignment.TopEnd)
                                    .offset(x = 8.dp, y = (-8).dp)
                                    .size(Tokens.minTarget.dp)
                                    .clickable { store.send("kind" to "bump", "key" to row.key, "delta" to -1) },
                            ) {
                                Box(
                                    contentAlignment = Alignment.Center,
                                    modifier = Modifier
                                        .size(22.dp)
                                        .clip(CircleShape)
                                        .background(IronTheme.brass)
                                        .border(1.dp, IronTheme.ink, CircleShape),
                                ) {
                                    Icon(Icons.Default.Remove, contentDescription = "Fewer ${row.label}", tint = IronTheme.ink, modifier = Modifier.size(14.dp))
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
