package com.johntyler.irontide.ui.screens

import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.WindowInsetsSides
import androidx.compose.foundation.layout.displayCutout
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBars
import androidx.compose.foundation.layout.only
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.johntyler.irontide.engine.GameStore
import com.johntyler.irontide.engine.OnlineVM
import com.johntyler.irontide.engine.Rules
import com.johntyler.irontide.engine.WarReportVM
import com.johntyler.irontide.ui.theme.BrassButton
import com.johntyler.irontide.ui.theme.IronCard
import com.johntyler.irontide.ui.theme.IronTheme
import com.johntyler.irontide.ui.theme.PowerDot
import java.util.Locale

private enum class TrendMetric(val label: String) {
    INCOME("Income"), REGIONS("Territories"), VALUE("Army value"), VP("VP"), LUCK("Luck")
}

private val UNIT_TYPES = listOf("infantry", "artillery", "tank", "aa_gun", "mobile_aa_gun", "fighter", "bomber", "submarine", "destroyer", "cruiser", "carrier", "battleship", "transport")
private val UNIT_SHORT = listOf("Inf", "Art", "Tank", "AA", "MAA", "Ftr", "Bmb", "Sub", "DD", "CA", "CV", "BB", "TR")

@Composable
fun WarReportScreen(
    store: GameStore,
    rules: Rules,
    report: WarReportVM,
    roster: List<OnlineVM.RosterEntry> = emptyList(),
    onDone: () -> Unit,
) {
    var metric by remember { mutableStateOf(TrendMetric.INCOME) }
    var openTech by remember { mutableStateOf<String?>(null) }
    val axisColor = IronTheme.teamColor("Axis")
    val alliesColor = IronTheme.teamColor("Allies")
    val teamEdge = IronTheme.teamEdge()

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
            Text("War report", fontFamily = FontFamily.Serif, fontSize = 20.sp, fontWeight = FontWeight.Bold, color = IronTheme.text)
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
            if (roster.isNotEmpty()) {
                IronCard {
                    Text("PLAYERS", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.dim)
                    for (r in roster) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            PowerDot(r.power, size = 10.dp)
                            Text(r.name, fontSize = 13.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.text, modifier = Modifier.weight(1f))
                            Text(
                                if (r.you) "${r.player} (you)" else r.player,
                                fontSize = 12.sp,
                                color = if (r.you) IronTheme.brass else if (r.cpu) IronTheme.dim else IronTheme.text,
                            )
                        }
                    }
                }
            }
            // Balance of power
            val ax = report.teams.firstOrNull { it.team == "Axis" }
            val al = report.teams.firstOrNull { it.team == "Allies" }
            IronCard {
                Text("THE BALANCE OF POWER", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.dim)
                Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                    Box(Modifier.size(11.dp).background(axisColor, RoundedCornerShape(3.dp)).border(1.dp, teamEdge, RoundedCornerShape(3.dp)))
                    Spacer(Modifier.width(6.dp))
                    Text("AXIS", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.dim)
                    Spacer(Modifier.weight(1f))
                    Text("ALLIES", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.dim)
                    Spacer(Modifier.width(6.dp))
                    Box(Modifier.size(11.dp).background(alliesColor, RoundedCornerShape(3.dp)).border(1.dp, teamEdge, RoundedCornerShape(3.dp)))
                }
                if (ax != null && al != null) {
                    DuelRow("Victory points (${ax.vpToWin} to win)", ax.vp, al.vp, axisColor, alliesColor, teamEdge)
                    DuelRow("Income / turn", ax.income, al.income, axisColor, alliesColor, teamEdge)
                    DuelRow("Territories", ax.regions, al.regions, axisColor, alliesColor, teamEdge)
                    DuelRow("Industrial facilities", ax.hubs, al.hubs, axisColor, alliesColor, teamEdge)
                    DuelRow("Army value", ax.value, al.value, axisColor, alliesColor, teamEdge)
                    DuelRow("Land units", ax.land, al.land, axisColor, alliesColor, teamEdge)
                    DuelRow("Air units", ax.air, al.air, axisColor, alliesColor, teamEdge)
                    DuelRow("Naval units", ax.sea, al.sea, axisColor, alliesColor, teamEdge)
                }
            }

            // Powers table
            IronCard {
                Text("POWERS", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.dim)
                Column(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                    Row {
                        Spacer(Modifier.width(110.dp))
                        for (h in listOf("Income", "Treasury", "Land", "VP", "Hubs", "Units", "Value")) {
                            TableCell(h, 58.dp, bold = true)
                        }
                    }
                    for (p in report.powers) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            PowerNameCell(p)
                            TableCell("${p.income}", 58.dp)
                            TableCell("${p.credits}", 58.dp)
                            TableCell("${p.regions}", 58.dp)
                            TableCell("${p.vp}", 58.dp)
                            TableCell("${p.hubs}", 58.dp)
                            TableCell("${p.units}", 58.dp)
                            TableCell("${p.value}", 58.dp)
                        }
                    }
                }
            }

            // National abilities & Lend-Lease
            if (report.abilities == true) {
                IronCard {
                    Text("NATIONAL ABILITIES", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.dim)
                    for (a in rules.abilities) {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Top) {
                            PowerDot(a.id, size = 10.dp, modifier = Modifier.padding(top = 4.dp))
                            Text(store.powerName(a.id), fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.text, modifier = Modifier.width(96.dp))
                            Text("${a.name}. ${a.text}", fontSize = 12.sp, color = IronTheme.text, modifier = Modifier.weight(1f))
                        }
                    }
                    report.lendLease?.let { ll ->
                        Text(
                            "Lend-Lease routes this round. US mobilisation +${ll.bonus}; this turn it would send ${ll.aid} (${ll.ukAid} to UK, ${ll.ruAid} to Russia).",
                            fontSize = 12.sp,
                            fontWeight = FontWeight.SemiBold,
                            color = IronTheme.text,
                        )
                        for (r in ll.routes) {
                            Text(
                                "${if (r.open) "Open" else "Cut"}: ${r.name} (${store.powerName(r.to)})${if (r.open) "" else ", ${r.why}"}",
                                fontSize = 11.sp,
                                color = IronTheme.dim,
                            )
                        }
                    }
                }
            }

            // Breakthroughs (tap to inspect)
            report.tech?.let { techList ->
                IronCard {
                    Text("BREAKTHROUGHS", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.dim)
                    Text("A breakthrough becomes known to other powers only once it is used.", fontSize = 11.sp, color = IronTheme.dim)
                    for (t in techList) {
                        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalAlignment = Alignment.Top) {
                            PowerDot(t.id, size = 10.dp, modifier = Modifier.padding(top = 4.dp))
                            Text(store.powerName(t.id), fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.text, modifier = Modifier.width(96.dp))
                            Column(verticalArrangement = Arrangement.spacedBy(4.dp), modifier = Modifier.weight(1f)) {
                                if (t.known.isEmpty() && t.secret.isEmpty()) {
                                    Text(if (t.mine) "No breakthroughs yet" else "Nothing revealed", fontSize = 12.sp, color = IronTheme.dim)
                                } else {
                                    for (item in t.known) TechChipRow(t.id, item, secret = false, openTech = openTech) { openTech = it }
                                    for (item in t.secret) TechChipRow(t.id, item, secret = true, openTech = openTech) { openTech = it }
                                }
                            }
                        }
                    }
                }
            }

            // Forces by type
            IronCard {
                Text("FORCES BY TYPE", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.dim)
                Column(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                    Row {
                        Spacer(Modifier.width(110.dp))
                        for (sh in UNIT_SHORT) TableCell(sh, 38.dp, bold = true)
                    }
                    for (p in report.powers) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            PowerNameCell(p)
                            for (t in UNIT_TYPES) {
                                val n = p.byType[t] ?: 0
                                TableCell(if (n == 0) "·" else "$n", 38.dp, dim = n == 0)
                            }
                        }
                    }
                }
            }

            // War profit
            val profit = report.profit.orEmpty()
            if (profit.any { it.battles > 0 || it.loot > 0 }) {
                fun s(n: Int) = if (n > 0) "+$n" else if (n < 0) "−${-n}" else "0"
                fun tone(n: Int) = if (n > 0) IronTheme.hit else if (n < 0) IronTheme.miss else IronTheme.dim
                IronCard {
                    Text("TOTAL WAR PROFIT", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.dim)
                    for (r in profit) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                            PowerDot(r.power, size = 9.dp)
                            Text(r.name, fontSize = 12.sp, color = IronTheme.text, modifier = Modifier.weight(1f))
                            Text("${r.battles} battles · ${s(r.net)} battle · ${s(r.loot)} seized", fontSize = 10.sp, color = IronTheme.dim)
                            Text(s(r.total), fontSize = 12.sp, fontWeight = FontWeight.Bold, color = tone(r.total), modifier = Modifier.width(42.dp), textAlign = TextAlign.End)
                        }
                    }
                }
            }

            // Luck of the dice
            if (report.luck.any { it.dice > 0 }) {
                IronCard {
                    Text("LUCK OF THE DICE", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.dim)
                    for (l in report.luck) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                            PowerDot(l.power, size = 9.dp)
                            Text(l.name, fontSize = 12.sp, color = IronTheme.text, modifier = Modifier.weight(1f))
                            Text(String.format(Locale.US, "%d dice · %d hits · %.1f exp", l.dice, l.hits, l.expected), fontSize = 10.sp, color = IronTheme.dim)
                            val tone = if (l.luck > 0.05) IronTheme.hit else if (l.luck < -0.05) IronTheme.miss else IronTheme.dim
                            Text(
                                if (l.dice == 0) "·" else String.format(Locale.US, "%s%.1f", if (l.luck > 0.05) "+" else "", l.luck),
                                fontSize = 12.sp,
                                fontWeight = FontWeight.Bold,
                                color = tone,
                                modifier = Modifier.width(42.dp),
                                textAlign = TextAlign.End,
                            )
                        }
                    }
                }
            }

            // Battle recaps
            report.recaps?.takeIf { it.cards.isNotEmpty() || it.regions.isNotEmpty() }?.let { rc ->
                IronCard {
                    Text("BATTLE RECAPS", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.dim)
                    for (c in rc.cards) {
                        Column(verticalArrangement = Arrangement.spacedBy(1.dp)) {
                            Text(c.title.uppercase(), fontSize = 10.sp, color = IronTheme.dim)
                            Text(c.place, fontSize = 14.sp, fontWeight = FontWeight.Bold, color = IronTheme.text)
                            val tone = when (c.tone) { "good" -> IronTheme.hit; "bad" -> IronTheme.miss; else -> IronTheme.text }
                            Text("Round ${c.round} · ${c.headline}", fontSize = 12.sp, color = tone)
                            Text(c.detail, fontSize = 11.sp, color = IronTheme.dim)
                        }
                    }
                    if (rc.regions.isNotEmpty()) {
                        Text("MOST CONTESTED TERRITORIES", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.dim, modifier = Modifier.padding(top = 6.dp))
                        for (r in rc.regions) {
                            Column {
                                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                    Text(r.place, fontSize = 12.sp, fontWeight = FontWeight.Bold, color = IronTheme.text)
                                    Text("${r.battles} battles", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = IronTheme.brass)
                                }
                                Text("${r.rounds} rounds · ${r.dice} dice · ${r.valueLost} value lost of ${r.unitsValue} · ${r.span}", fontSize = 11.sp, color = IronTheme.dim)
                                Text(r.attackers, fontSize = 11.sp, color = IronTheme.dim)
                            }
                        }
                    }
                }
            }

            // Trends line chart
            IronCard {
                Text("TRENDS", fontSize = 11.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.dim)
                Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                    for (m in TrendMetric.entries) {
                        BrassButton(onClick = { metric = m }, on = metric == m, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                            Text(m.label, fontSize = 11.sp)
                        }
                    }
                }
                if (report.history.isEmpty()) {
                    Text("The chart fills in as rounds are played.", fontSize = 12.sp, color = IronTheme.dim)
                } else {
                    TrendsChart(report.history, metric)
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                        for (p in report.powers) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                PowerDot(p.id, size = 8.dp)
                                Text(p.name, fontSize = 11.sp, color = IronTheme.dim)
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun DuelRow(label: String, a: Int, b: Int, axisColor: Color, alliesColor: Color, edge: Color) {
    val total = maxOf(1, a + b).toFloat()
    Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text("$a", fontSize = 13.sp, fontWeight = FontWeight.Bold, color = IronTheme.text)
            Text(label, fontSize = 11.sp, color = IronTheme.dim)
            Text("$b", fontSize = 13.sp, fontWeight = FontWeight.Bold, color = IronTheme.text)
        }
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .height(6.dp)
                .clip(CircleShape)
                .border(0.75.dp, edge, CircleShape),
        ) {
            if (a > 0) Box(Modifier.weight(a / total).fillMaxHeight().background(axisColor))
            if (b > 0) Box(Modifier.weight(b / total).fillMaxHeight().background(alliesColor))
        }
    }
}

@Composable
private fun TableCell(s: String, width: Dp, bold: Boolean = false, dim: Boolean = false) {
    Text(
        text = s,
        fontSize = 12.sp,
        fontWeight = if (bold) FontWeight.SemiBold else FontWeight.Normal,
        color = if (dim) IronTheme.dim.copy(alpha = 0.5f) else IronTheme.text,
        textAlign = TextAlign.End,
        modifier = Modifier.width(width),
    )
}

@Composable
private fun PowerNameCell(p: WarReportVM.Power) {
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.width(110.dp)) {
        PowerDot(p.id, size = 10.dp)
        Column {
            Text(p.name, fontSize = 12.sp, fontWeight = if (p.active) FontWeight.Bold else FontWeight.Normal, color = IronTheme.text, maxLines = 1)
            Text(if (p.capital) p.team else "${p.team} · capital lost", fontSize = 9.sp, color = if (p.capital) IronTheme.dim else IronTheme.bad)
        }
    }
}

@Composable
private fun TechChipRow(power: String, item: WarReportVM.Item, secret: Boolean, openTech: String?, onToggle: (String?) -> Unit) {
    val key = "$power/${item.id}"
    val open = openTech == key
    Column(modifier = Modifier.clickable { onToggle(if (open) null else key) }) {
        Text(
            "${item.name} · ${if (secret) "secret, not yet used" else "revealed"} ⓘ",
            fontSize = 12.sp,
            color = if (secret) IronTheme.brass else IronTheme.text,
        )
        if (open) {
            Text(item.text, fontSize = 11.sp, color = IronTheme.text)
            if (item.counter.isNotBlank()) Text(item.counter, fontSize = 11.sp, color = IronTheme.dim)
        }
    }
}

@Composable
private fun TrendsChart(history: List<WarReportVM.Point>, metric: TrendMetric) {
    fun valueOf(pt: WarReportVM.Point): Float = when (metric) {
        TrendMetric.INCOME -> pt.income.toFloat()
        TrendMetric.REGIONS -> pt.regions.toFloat()
        TrendMetric.VALUE -> pt.value.toFloat()
        TrendMetric.VP -> pt.vp.toFloat()
        TrendMetric.LUCK -> pt.luck.toFloat()
    }
    val minR = history.minOf { it.round }.toFloat()
    val maxR = maxOf(minR + 1f, history.maxOf { it.round }.toFloat())
    val minV = minOf(0f, history.minOf { valueOf(it) })
    val maxV = maxOf(minV + 1f, history.maxOf { valueOf(it) })
    val byPower = history.groupBy { it.power }
    val gridColor = IronTheme.line

    Canvas(modifier = Modifier.fillMaxWidth().height(170.dp).padding(vertical = 8.dp)) {
        for (i in 0..4) {
            val y = size.height * i / 4f
            drawLine(gridColor.copy(alpha = 0.5f), Offset(0f, y), Offset(size.width, y), strokeWidth = 1f)
        }
        for ((power, pts) in byPower) {
            val sorted = pts.sortedBy { it.round }
            if (sorted.size < 2) continue
            val path = Path()
            sorted.forEachIndexed { idx, pt ->
                val x = (pt.round - minR) / (maxR - minR) * size.width
                val y = size.height - (valueOf(pt) - minV) / (maxV - minV) * size.height
                if (idx == 0) path.moveTo(x, y) else path.lineTo(x, y)
            }
            drawPath(path, color = IronTheme.powerColor(power), style = Stroke(width = 3f))
        }
    }
}
