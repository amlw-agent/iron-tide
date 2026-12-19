package com.johntyler.irontide.battle

import androidx.compose.foundation.background
import androidx.compose.foundation.border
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
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Close
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.johntyler.irontide.engine.BattleVM
import com.johntyler.irontide.engine.GameStore
import com.johntyler.irontide.ui.layout.FoldPosture
import com.johntyler.irontide.ui.theme.BrassButton
import com.johntyler.irontide.ui.theme.COIN_MARKER
import com.johntyler.irontide.ui.theme.CoinText
import com.johntyler.irontide.ui.theme.IronTheme
import com.johntyler.irontide.ui.theme.OddsBar
import com.johntyler.irontide.ui.theme.PieceIcon
import com.johntyler.irontide.ui.theme.PowerDot
import java.util.Locale

/** Pre-battle and round-by-round tactical battle board overlay. */
@Composable
fun BattleBoardOverlay(
    store: GameStore,
    battle: BattleVM,
    foldPosture: FoldPosture,
) {
    BoxWithConstraints(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.58f))
            .safeDrawingPadding()
            .padding(
                start = if (foldPosture is FoldPosture.Book) foldPosture.hingeRightDp else 14.dp,
                top = if (foldPosture is FoldPosture.Tabletop) foldPosture.hingeBottomDp else 10.dp,
                end = 14.dp,
                bottom = 10.dp,
            ),
        contentAlignment = Alignment.Center,
    ) {
        val wide = maxWidth >= 560.dp && foldPosture == FoldPosture.Flat
        Column(
            modifier = Modifier
                .widthIn(max = if (wide) 820.dp else 620.dp)
                .fillMaxWidth()
                .clip(RoundedCornerShape(16.dp))
                .background(IronTheme.ink2)
                .border(1.dp, IronTheme.line, RoundedCornerShape(16.dp)),
        ) {
            Column(
                verticalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier
                    .weight(1f, fill = false)
                    .verticalScroll(rememberScrollState())
                    .padding(16.dp),
            ) {
                Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                    Column {
                        Text("Battle for ${battle.name}", fontFamily = FontFamily.Serif, fontSize = 19.sp, fontWeight = FontWeight.Bold, color = IronTheme.text)
                        val kind = (if (battle.amphib) "Amphibious assault · " else "") +
                            (if (battle.sea) "Naval battle" else "Land battle") +
                            (if (battle.round > 0) " · after round ${battle.round}" else "")
                        Text(kind, fontSize = 11.sp, color = IronTheme.dim)
                    }
                    BrassButton(onClick = { store.send("kind" to "closeBattle") }, contentPadding = PaddingValues(8.dp)) {
                        Icon(Icons.Default.Close, contentDescription = "Close", modifier = Modifier.size(18.dp))
                    }
                }

                val result = battle.result
                if (result != null) {
                    OutcomeBanner(store, battle, result)
                } else if (battle.odds != null) {
                    OddsBar(battle.odds.win, battle.odds.draw, battle.odds.lose)
                }

                if (wide) {
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
                        SideBoardCard(store, battle, attacker = true, modifier = Modifier.weight(1f))
                        SideBoardCard(store, battle, attacker = false, modifier = Modifier.weight(1f))
                    }
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        SideBoardCard(store, battle, attacker = true, modifier = Modifier.fillMaxWidth())
                        SideBoardCard(store, battle, attacker = false, modifier = Modifier.fillMaxWidth())
                    }
                }

                Text(
                    "Each row is one unit. It hits on its number or lower (d10): green is a hit, red a miss, fallen units are struck through.",
                    fontSize = 11.sp,
                    color = IronTheme.dim,
                )

                val pre = battle.last?.pre.orEmpty()
                if (pre.isNotEmpty()) {
                    Column(
                        verticalArrangement = Arrangement.spacedBy(6.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .background(IronTheme.ink.copy(alpha = 0.55f), RoundedCornerShape(12.dp))
                            .border(1.dp, IronTheme.line, RoundedCornerShape(12.dp))
                            .padding(12.dp),
                    ) {
                        Text("Before the main fight", fontFamily = FontFamily.Serif, fontWeight = FontWeight.Bold, fontSize = 14.sp, color = IronTheme.text)
                        for (e in pre) {
                            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                                Column {
                                    Text(e.label, fontSize = 12.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.text)
                                    val hits = e.dice.count { it.hit }
                                    Text("${if (e.attacker) "Attacker" else "Defender"} fired ${e.dice.size} · $hits hit${if (hits == 1) "" else "s"}", fontSize = 11.sp, color = IronTheme.dim)
                                }
                                Text(
                                    if (e.lost == "none") "no losses" else "${if (e.attacker) "defender" else "attacker"} lost ${e.lost}",
                                    fontSize = 11.sp,
                                    color = if (e.lost == "none") IronTheme.dim else IronTheme.miss,
                                )
                            }
                        }
                    }
                }

                if (result != null && battle.loss.battle != null) {
                    CostOfBattleTable(store, battle, battle.loss.battle)
                }
            }

            BattleControls(store, battle)
        }
    }
}

@Composable
private fun OutcomeBanner(store: GameStore, battle: BattleVM, result: String) {
    val tone = when (result) {
        "Victory" -> IronTheme.hit
        "Attack repelled" -> IronTheme.miss
        "Retreat" -> IronTheme.brass
        else -> IronTheme.dim
    }
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(tone.copy(alpha = 0.16f), RoundedCornerShape(12.dp))
            .border(1.dp, tone.copy(alpha = 0.7f), RoundedCornerShape(12.dp))
            .padding(12.dp),
    ) {
        Text(result, fontFamily = FontFamily.Serif, fontSize = 20.sp, fontWeight = FontWeight.Bold, color = tone)
        Text(
            "${battle.round} round${if (battle.round == 1) "" else "s"} · ${store.powerName(battle.attacker)} against ${store.powerName(battle.defender)}",
            fontSize = 12.sp,
            color = IronTheme.dim,
        )
    }
}

@Composable
private fun SideBoardCard(store: GameStore, battle: BattleVM, attacker: Boolean, modifier: Modifier = Modifier) {
    val owner = if (attacker) battle.attacker else battle.defender
    val rows = if (attacker) battle.rows.att else battle.rows.def
    val hits = if (attacker) battle.hits.att else battle.hits.def
    val whole = battle.result != null || !battle.loss.multi
    val totalLoss = if (attacker) battle.loss.battle?.att else battle.loss.battle?.def
    val roundLoss = if (attacker) battle.loss.round?.att else battle.loss.round?.def
    val loss = if (whole) (totalLoss ?: roundLoss) else roundLoss
    val luck = if (whole) (if (attacker) battle.luck.battle?.att else battle.luck.battle?.def) else (if (attacker) battle.luck.round?.att else battle.luck.round?.def)

    Column(
        verticalArrangement = Arrangement.spacedBy(6.dp),
        modifier = modifier
            .background(IronTheme.ink.copy(alpha = 0.55f), RoundedCornerShape(12.dp))
            .border(1.dp, IronTheme.line, RoundedCornerShape(12.dp))
            .padding(10.dp),
    ) {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                PowerDot(owner, size = 11.dp)
                Column {
                    Text(store.powerName(owner), fontFamily = FontFamily.Serif, fontSize = 15.sp, fontWeight = FontWeight.Bold, color = IronTheme.text)
                    Text(if (attacker) "ATTACKING" else "DEFENDING", fontSize = 10.sp, fontWeight = FontWeight.SemiBold, color = IronTheme.dim)
                }
            }
            if (battle.last != null) {
                Text(
                    "${hits.round} rd · ${hits.total} tot${if (hits.wasted > 0) " (+${hits.wasted} wasted)" else ""}",
                    fontSize = 10.sp,
                    fontWeight = FontWeight.SemiBold,
                    color = IronTheme.brass,
                )
            }
        }
        Box(Modifier.fillMaxWidth().height(2.dp).background(IronTheme.powerColor(owner)))

        if (loss != null) {
            Row(horizontalArrangement = Arrangement.spacedBy(4.dp), modifier = Modifier.fillMaxWidth()) {
                LossTile("${loss.units}", if (loss.units == 1) "unit" else "units", if (loss.units > 0) IronTheme.miss else null, Modifier.weight(1f))
                LossTile("${loss.cost}$COIN_MARKER", "cost", null, Modifier.weight(1f), coin = true)
                LossTile("−${loss.atk}", "atk", null, Modifier.weight(1f))
                LossTile("−${loss.def}", "def", null, Modifier.weight(1f))
                if (luck != null && luck.dice > 0) {
                    val lk = String.format(Locale.US, "%s%.1f", if (luck.luck > 0.05) "+" else "", luck.luck)
                    val tone = when {
                        luck.luck > 0.05 -> IronTheme.hit
                        luck.luck < -0.05 -> IronTheme.miss
                        else -> null
                    }
                    LossTile(lk, "luck", tone, Modifier.weight(1f))
                }
            }
            if (!whole && totalLoss != null) {
                CoinText(
                    "Whole battle: ${totalLoss.units} units · ${totalLoss.cost}$COIN_MARKER · −${totalLoss.atk} atk · −${totalLoss.def} def",
                    fontSize = 10.sp,
                    color = IronTheme.dim,
                )
            }
        }

        if (rows.isEmpty()) Text("None left", fontSize = 12.sp, color = IronTheme.dim)
        for (u in rows) BattleUnitRow(u)
    }
}

@Composable
private fun LossTile(value: String, label: String, tone: Color?, modifier: Modifier = Modifier, coin: Boolean = false) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = modifier
            .background(IronTheme.ink3, RoundedCornerShape(8.dp))
            .border(1.dp, (tone ?: IronTheme.line).copy(alpha = 0.7f), RoundedCornerShape(8.dp))
            .padding(vertical = 5.dp, horizontal = 2.dp),
    ) {
        if (coin) {
            CoinText(value, fontSize = 13.sp, fontWeight = FontWeight.Bold, color = tone ?: IronTheme.text)
        } else {
            Text(value, fontSize = 13.sp, fontWeight = FontWeight.Bold, color = tone ?: IronTheme.text)
        }
        Text(label.uppercase(), fontSize = 9.sp, color = IronTheme.dim)
    }
}

@Composable
private fun BattleUnitRow(u: BattleVM.Row) {
    val dead = u.fate == "destroyed"
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(5.dp),
        modifier = Modifier
            .fillMaxWidth()
            .alpha(if (dead) 0.58f else 1f)
            .background(IronTheme.ink3, RoundedCornerShape(7.dp))
            .padding(horizontal = 6.dp, vertical = 4.dp),
    ) {
        PieceIcon(owner = u.owner, type = u.type, size = 18.dp)
        Text(
            text = u.label + if (u.support) " (support)" else "",
            fontSize = 12.sp,
            color = IronTheme.text,
            textDecoration = if (dead) TextDecoration.LineThrough else TextDecoration.None,
            modifier = Modifier.weight(1f),
        )
        if (u.hp > 1) {
            Row(horizontalArrangement = Arrangement.spacedBy(2.dp)) {
                val left = u.hp - u.dmg - if (u.fate == "damaged") 1 else 0
                for (i in 0 until u.hp) {
                    Box(
                        Modifier
                            .size(6.dp)
                            .clip(CircleShape)
                            .background(if (i < left) IronTheme.brass else Color.Transparent)
                            .border(1.dp, IronTheme.dim, CircleShape),
                    )
                }
            }
        }
        Text(if (u.need > 0) "≤${u.need}" else "—", fontSize = 11.sp, color = IronTheme.dim)
        for (d in u.rolls) {
            val tone = if (d.hit) IronTheme.hit else IronTheme.miss
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .background(tone.copy(alpha = 0.65f), RoundedCornerShape(5.dp))
                    .border(1.dp, tone, RoundedCornerShape(5.dp))
                    .padding(horizontal = 5.dp, vertical = 2.dp),
            ) {
                Text("${d.roll}${if (d.hit) "✓" else "✕"}", fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color.White)
            }
        }
        if (dead) Text("✕", color = IronTheme.bad, fontWeight = FontWeight.Bold, fontSize = 12.sp)
        else if (u.fate == "damaged") Text("dmg", color = IronTheme.brass, fontWeight = FontWeight.Bold, fontSize = 10.sp)
    }
}

@Composable
private fun CostOfBattleTable(store: GameStore, battle: BattleVM, t: BattleVM.Sides<BattleVM.Loss>) {
    fun signed(n: Int) = if (n > 0) "+$n" else if (n < 0) "−${-n}" else "0"
    fun tone(n: Int) = if (n > 0) IronTheme.hit else if (n < 0) IronTheme.miss else IronTheme.text
    val net = t.def.cost - t.att.cost
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .background(IronTheme.ink.copy(alpha = 0.55f), RoundedCornerShape(12.dp))
            .border(1.dp, IronTheme.line, RoundedCornerShape(12.dp))
            .padding(12.dp),
    ) {
        Text("Cost of the battle", fontFamily = FontFamily.Serif, fontWeight = FontWeight.Bold, fontSize = 14.sp, color = IronTheme.text)
        Row(modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
            Text(store.powerName(battle.attacker), fontSize = 11.sp, fontWeight = FontWeight.Bold, color = IronTheme.brass, modifier = Modifier.weight(1f))
            Spacer(Modifier.weight(1f))
            Text(store.powerName(battle.defender), fontSize = 11.sp, fontWeight = FontWeight.Bold, color = IronTheme.brass, modifier = Modifier.weight(1f))
        }
        @Composable
        fun row(label: String, a: String, d: String, lc: Color = IronTheme.text, rc: Color = IronTheme.text) {
            HorizontalDivider(color = IronTheme.line.copy(alpha = 0.6f))
            Row(modifier = Modifier.fillMaxWidth().padding(vertical = 5.dp), verticalAlignment = Alignment.CenterVertically) {
                CoinText(a, fontSize = 14.sp, fontWeight = FontWeight.Bold, color = lc, modifier = Modifier.weight(1f))
                Text(label.uppercase(), fontSize = 10.sp, color = IronTheme.dim, modifier = Modifier.weight(1f))
                CoinText(d, fontSize = 14.sp, fontWeight = FontWeight.Bold, color = rc, modifier = Modifier.weight(1f))
            }
        }
        row("Units lost", "${t.att.units}", "${t.def.units}")
        row("Cost lost", "${t.att.cost}$COIN_MARKER", "${t.def.cost}$COIN_MARKER")
        row("Attack lost", "−${t.att.atk}", "−${t.def.atk}")
        row("Defence lost", "−${t.att.def}", "−${t.def.def}")
        row("Profit", signed(net), signed(-net), tone(net), tone(-net))
    }
}

@Composable
private fun BattleControls(store: GameStore, battle: BattleVM) {
    var retreatMenu by remember { mutableStateOf(false) }
    Row(
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp, vertical = 12.dp),
    ) {
        if (battle.pending) {
            BrassButton(
                onClick = { store.send("kind" to "fight", "loc" to battle.loc, "mode" to "round") },
                prominent = true,
                modifier = Modifier.weight(1f),
            ) {
                Text(if (battle.round > 0) "Press the attack" else "Begin battle")
            }
            if (battle.canRetreat) {
                if (battle.retreatTo.size == 1) {
                    val d = battle.retreatTo.first()
                    BrassButton(onClick = { store.send("kind" to "retreat", "loc" to battle.loc, "to" to d.id) }) {
                        Text("Retreat to ${d.name}", fontSize = 12.sp)
                    }
                } else {
                    Box {
                        BrassButton(onClick = { retreatMenu = true }) { Text("Retreat…", fontSize = 12.sp) }
                        DropdownMenu(expanded = retreatMenu, onDismissRequest = { retreatMenu = false }) {
                            for (d in battle.retreatTo) {
                                DropdownMenuItem(
                                    text = { Text(d.name) },
                                    onClick = {
                                        retreatMenu = false
                                        store.send("kind" to "retreat", "loc" to battle.loc, "to" to d.id)
                                    },
                                )
                            }
                        }
                    }
                }
            }
            if (battle.canSubmerge > 0) {
                BrassButton(onClick = { store.send("kind" to "submerge", "loc" to battle.loc) }) {
                    Text("Submerge (${battle.canSubmerge})", fontSize = 12.sp)
                }
            }
            if (battle.canSubmergeDef > 0) {
                BrassButton(onClick = { store.send("kind" to "submerge", "loc" to battle.loc, "side" to "defender") }) {
                    Text("Def subs dive (${battle.canSubmergeDef})", fontSize = 12.sp)
                }
            }
            BrassButton(onClick = { store.send("kind" to "fight", "loc" to battle.loc, "mode" to "all") }) {
                Text("Fight to end", fontSize = 12.sp)
            }
        } else {
            BrassButton(
                onClick = {
                    val next = battle.next
                    if (next != null) store.send("kind" to "openBattle", "loc" to next)
                    else store.send("kind" to "closeBattle")
                },
                prominent = true,
                modifier = Modifier.fillMaxWidth(),
            ) {
                Text(if (battle.next == null) "Done" else "Next battle")
            }
        }
    }
}
