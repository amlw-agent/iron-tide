package com.johntyler.irontide.ui.layout

import android.app.Activity
import android.content.Context
import android.content.ContextWrapper
import android.graphics.Rect
import android.hardware.Sensor
import android.hardware.SensorEvent
import android.hardware.SensorEventListener
import android.hardware.SensorManager
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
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
    /** Foldable closed shut (hinge angle <= 15°) using its outer cover display. */
    data object FoldedCover : FoldPosture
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
    var windowPosture by remember { mutableStateOf<FoldPosture>(FoldPosture.Flat) }
    var hingeClosed by remember { mutableStateOf(false) }

    DisposableEffect(context) {
        val sm = context.getSystemService(Context.SENSOR_SERVICE) as? SensorManager
        val hinge = sm?.getDefaultSensor(Sensor.TYPE_HINGE_ANGLE)
        if (sm == null || hinge == null) {
            onDispose {}
        } else {
            val listener = object : SensorEventListener {
                override fun onSensorChanged(event: SensorEvent?) {
                    val angle = event?.values?.firstOrNull() ?: return
                    hingeClosed = angle <= 15f
                }

                override fun onAccuracyChanged(sensor: Sensor?, accuracy: Int) = Unit
            }
            sm.registerListener(listener, hinge, SensorManager.SENSOR_DELAY_NORMAL)
            onDispose { sm.unregisterListener(listener) }
        }
    }

    LaunchedEffect(activity, density) {
        if (activity == null) return@LaunchedEffect
        WindowInfoTracker.getOrCreate(activity).windowLayoutInfo(activity).collect { info ->
            val fold = info.displayFeatures.filterIsInstance<FoldingFeature>()
                .firstOrNull { it.state == FoldingFeature.State.HALF_OPENED || it.isSeparating }
            windowPosture = if (fold == null) {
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
    return if (windowPosture == FoldPosture.Flat && hingeClosed) FoldPosture.FoldedCover else windowPosture
}
