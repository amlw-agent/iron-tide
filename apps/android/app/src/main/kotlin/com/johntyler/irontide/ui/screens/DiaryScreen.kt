package com.johntyler.irontide.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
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
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.windowInsetsPadding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.johntyler.irontide.engine.DiaryVM
import com.johntyler.irontide.engine.GameStore
import com.johntyler.irontide.ui.theme.BrassButton
import com.johntyler.irontide.ui.theme.IronCard
import com.johntyler.irontide.ui.theme.IronTheme
import com.johntyler.irontide.ui.theme.PowerDot

@Composable
fun DiaryScreen(
    store: GameStore,
    diary: DiaryVM,
    onDone: () -> Unit,
) {
    val roundIdx = diary.rounds.indexOf(diary.round)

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
            Text("War diary", fontFamily = FontFamily.Serif, fontSize = 20.sp, fontWeight = FontWeight.Bold, color = IronTheme.text)
            BrassButton(onClick = onDone) { Text("Done") }
        }

        Column(
            modifier = Modifier
                .fillMaxSize()
                .windowInsetsPadding(WindowInsets.displayCutout.only(WindowInsetsSides.Horizontal))
                .windowInsetsPadding(WindowInsets.navigationBars.only(WindowInsetsSides.Horizontal + WindowInsetsSides.Bottom)),
        ) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth().padding(12.dp)) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.horizontalScroll(rememberScrollState())) {
                BrassButton(
                    onClick = { store.send("kind" to "diaryPower", "power" to "") },
                    on = diary.power == null,
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                ) { Text("All powers", fontSize = 11.sp) }
                for (p in diary.powers) {
                    BrassButton(
                        onClick = { store.send("kind" to "diaryPower", "power" to p) },
                        on = diary.power == p,
                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                    ) {
                        PowerDot(p, size = 8.dp)
                        Spacer(Modifier.width(5.dp))
                        Text(store.powerName(p), fontSize = 11.sp)
                    }
                }
            }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                BrassButton(
                    onClick = { if (roundIdx > 0) store.send("kind" to "diaryRound", "round" to diary.rounds[roundIdx - 1]) },
                    enabled = roundIdx > 0,
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                ) { Text("‹") }
                BrassButton(
                    onClick = {
                        val next = if (diary.round == 0) (diary.rounds.lastOrNull() ?: 0) else 0
                        store.send("kind" to "diaryRound", "round" to next)
                    },
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                ) {
                    Text(if (diary.round == 0) "Whole war" else "Round ${diary.round}", fontSize = 12.sp)
                }
                BrassButton(
                    onClick = { if (roundIdx >= 0 && roundIdx < diary.rounds.lastIndex) store.send("kind" to "diaryRound", "round" to diary.rounds[roundIdx + 1]) },
                    enabled = roundIdx >= 0 && roundIdx < diary.rounds.lastIndex,
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                ) { Text("›") }
                Spacer(Modifier.weight(1f))
                BrassButton(
                    onClick = { store.send("kind" to "diaryMoves", "on" to !diary.moves) },
                    on = diary.moves,
                    contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                ) { Text("Troop moves", fontSize = 11.sp) }
            }
        }

        LazyColumn(
            verticalArrangement = Arrangement.spacedBy(10.dp),
            contentPadding = PaddingValues(horizontal = 12.dp, vertical = 8.dp),
            modifier = Modifier.fillMaxSize(),
        ) {
            if (diary.turns.isEmpty()) {
                item { Text("Nothing to report.", fontSize = 13.sp, color = IronTheme.dim, modifier = Modifier.padding(12.dp)) }
            }
            items(diary.turns, key = { "${it.id}_${it.round}_${it.power}" }) { turn ->
                IronCard {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                        PowerDot(turn.power, size = 9.dp)
                        Text(store.powerName(turn.power), fontSize = 13.sp, fontWeight = FontWeight.Bold, color = IronTheme.text, modifier = Modifier.weight(1f))
                        Text("Round ${turn.round}", fontSize = 11.sp, color = IronTheme.dim)
                    }
                    for (item in turn.items) {
                        Text(
                            text = "• ${item.text}",
                            fontSize = 12.sp,
                            color = IronTheme.text,
                            modifier = Modifier
                                .fillMaxWidth()
                                .let { mod ->
                                    if (item.loc != null) mod.clickable {
                                        store.focusOn(item.loc)
                                        store.tap(item.loc)
                                        onDone()
                                    } else mod
                                }
                                .padding(vertical = 2.dp),
                        )
                    }
                }
            }
        }
        }
    }
}
