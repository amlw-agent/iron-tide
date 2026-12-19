package com.johntyler.irontide.ui.layout

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.graphics.Rect
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.unit.Dp
import androidx.window.layout.FoldingFeature
import androidx.window.layout.WindowInfoTracker

sealed interface FoldPosture {
    data object Flat : FoldPosture
    /** Vertical hinge (held like a book): panel takes the right page. */
    data class Book(val hingeLeftDp: Dp, val hingeRightDp: Dp) : FoldPosture
    /** Horizontal hinge (stood like a laptop): map/battle above, controls below. */
    data class Tabletop(val hingeTopDp: Dp, val hingeBottomDp: Dp) : FoldPosture
}

internal tailrec fun Context.findActivity(): Activity? = when (this) {
    is Activity -> this
    is ContextWrapper -> baseContext.findActivity()
    else -> null
}

@Composable
fun rememberFoldPosture(): FoldPosture {
    val context = LocalContext.current
    val activity = remember(context) { context.findActivity() }
    val density = LocalDensity.current
    var posture by remember { mutableStateOf<FoldPosture>(FoldPosture.Flat) }

    LaunchedEffect(activity, density) {
        if (activity == null) return@LaunchedEffect
        WindowInfoTracker.getOrCreate(activity).windowLayoutInfo(activity).collect { info ->
            val fold = info.displayFeatures.filterIsInstance<FoldingFeature>()
                .firstOrNull { it.state == FoldingFeature.State.HALF_OPENED || it.isSeparating }
            posture = if (fold == null) {
                FoldPosture.Flat
            } else {
                val b: Rect = fold.bounds
                with(density) {
                    if (fold.orientation == FoldingFeature.Orientation.VERTICAL) {
                        FoldPosture.Book(b.left.toDp(), b.right.toDp())
                    } else {
                        FoldPosture.Tabletop(b.top.toDp(), b.bottom.toDp())
                    }
                }
            }
        }
    }
    return posture
}
