package com.johntyler.irontide.ui.game

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.defaultMinSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Bolt
import androidx.compose.material.icons.filled.ChevronLeft
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalView
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.johntyler.irontide.engine.GameStore
import com.johntyler.irontide.engine.RouteVM
import com.johntyler.irontide.ui.theme.BrassButton
import com.johntyler.irontide.ui.theme.IronTheme
import com.johntyler.irontide.ui.theme.Tokens

/**
 * Accessible move route (TalkBack & keyboard): steps through territories with movable units and lists
 * legal destinations with spoken labels from `packages/bridge` (`routeView`).
 */
@Composable
fun MoveRouteView(
    store: GameStore,
    route: RouteVM,
    selected: String?,
    modifier: Modifier = Modifier,
) {
    val view = LocalView.current
    var prevPicked by remember { mutableStateOf(route.picked) }
    var prevOrders by remember { mutableIntStateOf(route.orders) }

    LaunchedEffect(route.picked) {
        if (route.picked != prevPicked) {
            prevPicked = route.picked
            @Suppress("DEPRECATION")
            view.announceForAccessibility(route.picked ?: "Nothing picked")
        }
    }
    LaunchedEffect(route.orders) {
        if (route.orders > prevOrders && !route.lastOrder.isNullOrBlank()) {
            @Suppress("DEPRECATION")
            view.announceForAccessibility(route.lastOrder)
        }
        prevOrders = route.orders
    }

    val stops = route.stops
    val idx = selected?.let { s -> stops.indexOfFirst { it.id == s }.takeIf { it >= 0 } }
    val position = when {
        idx != null -> "${idx + 1} of ${stops.size}"
        stops.isEmpty() -> "none left"
        else -> "${stops.size} places"
    }

    fun step(back: Boolean) {
        if (stops.isEmpty()) return
        val next = if (idx != null) {
            stops[(if (back) idx + stops.size - 1 else idx + 1) % stops.size]
        } else {
            if (back) stops.last() else stops.first()
        }
        store.send("kind" to "routeSelect", "loc" to next.id)
        store.focusOn(next.id)
        @Suppress("DEPRECATION")
        view.announceForAccessibility(next.label)
    }

    Column(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = modifier.fillMaxWidth()) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
            Text(
                "Units to move",
                fontSize = 11.sp,
                fontWeight = FontWeight.SemiBold,
                color = IronTheme.dim,
                modifier = Modifier.semantics { heading() },
            )
            Spacer(Modifier.weight(1f))
            Text(position, fontSize = 10.sp, color = IronTheme.dim)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
            BrassButton(
                onClick = { step(back = true) },
                enabled = stops.isNotEmpty(),
                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                modifier = Modifier
                    .weight(1f)
                    .semantics { contentDescription = "Previous territory with units to move" },
            ) {
                Icon(Icons.Default.ChevronLeft, contentDescription = null, modifier = Modifier.size(16.dp))
                Spacer(Modifier.width(4.dp))
                Text("Previous", fontSize = 12.sp)
            }
            BrassButton(
                onClick = { step(back = false) },
                enabled = stops.isNotEmpty(),
                contentPadding = PaddingValues(horizontal = 8.dp, vertical = 4.dp),
                modifier = Modifier
                    .weight(1f)
                    .semantics { contentDescription = "Next territory with units to move" },
            ) {
                Text("Next", fontSize = 12.sp)
                Spacer(Modifier.width(4.dp))
                Icon(Icons.Default.ChevronRight, contentDescription = null, modifier = Modifier.size(16.dp))
            }
        }
        if (route.dest.isNotEmpty()) {
            Text(
                "Move to",
                fontSize = 11.sp,
                fontWeight = FontWeight.SemiBold,
                color = IronTheme.dim,
                modifier = Modifier.semantics { heading() },
            )
            Column(
                verticalArrangement = Arrangement.spacedBy(4.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .heightIn(max = 200.dp)
                    .verticalScroll(rememberScrollState()),
            ) {
                for (d in route.dest) {
                    BrassButton(
                        onClick = { store.tap(d.id) },
                        contentPadding = PaddingValues(horizontal = 10.dp, vertical = 6.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .defaultMinSize(minHeight = Tokens.minTarget.dp)
                            .semantics { contentDescription = d.label },
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
                            if (d.attack) {
                                Icon(Icons.Default.Bolt, contentDescription = null, tint = IronTheme.bad, modifier = Modifier.size(15.dp))
                                Spacer(Modifier.width(6.dp))
                            }
                            Text(d.name, fontSize = 13.sp, color = IronTheme.text)
                            Spacer(Modifier.weight(1f))
                        }
                    }
                }
            }
        }
    }
}
