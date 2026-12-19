package com.johntyler.irontide.map

import android.content.Context
import android.opengl.GLSurfaceView
import android.os.SystemClock
import android.view.GestureDetector
import android.view.MotionEvent
import android.view.ScaleGestureDetector
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import com.johntyler.irontide.engine.FocusRequest
import com.johntyler.irontide.engine.MapVM
import com.johntyler.irontide.engine.Rules
import com.johntyler.irontide.ui.theme.IronTheme
import com.johntyler.irontide.ui.theme.PieceIcon
import javax.microedition.khronos.egl.EGL10
import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.egl.EGLDisplay
import kotlin.math.exp
import kotlin.math.hypot
import kotlin.math.ln
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow

data class MapInsetsDp(
    val left: Float = 0f,
    val top: Float = 0f,
    val right: Float = 0f,
    val bottom: Float = 0f,
)

/**
 * Interactive OpenGL ES 3.0 world map with cylindrical wrapping, pinch/pan/fling inertia,
 * fly-to focus animations, stylus drag-to-order + hover readout, and transport cargo popovers.
 */
@Composable
fun MapView(
    rules: Rules,
    vm: MapVM,
    covered: MapInsetsDp,
    focus: FocusRequest?,
    home: String?,
    orderOwner: String?,
    onTap: (String?) -> Unit,
    onOrder: (String, String) -> Unit,
    modifier: Modifier = Modifier,
    preloadedMap: MapData? = null,
) {
    var activeCargo by remember { mutableStateOf<CargoBadge?>(null) }
    var hoverText by remember { mutableStateOf<String?>(null) }
    var stylusLine by remember { mutableStateOf<Pair<Offset, Offset>?>(null) }
    val currentOnTap by rememberUpdatedState(onTap)
    val currentOnOrder by rememberUpdatedState(onOrder)
    var glViewRef by remember { mutableStateOf<AtlasGLView?>(null) }
    val lifecycleOwner = LocalLifecycleOwner.current

    DisposableEffect(lifecycleOwner, glViewRef) {
        val view = glViewRef
        if (view == null) return@DisposableEffect onDispose {}
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_RESUME -> view.onResume()
                Lifecycle.Event.ON_PAUSE -> {
                    view.stopAnimation()
                    view.onPause()
                }
                else -> Unit
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
            view.stopAnimation()
        }
    }

    Box(modifier = modifier.fillMaxSize()) {
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { ctx ->
                AtlasGLView(
                    context = ctx,
                    rules = rules,
                    preloadedMap = preloadedMap,
                    onTap = { loc ->
                        activeCargo = null
                        currentOnTap(loc)
                    },
                    onBadgeTap = { badge -> activeCargo = badge },
                    onOrder = { from, to -> currentOnOrder(from, to) },
                    onHover = { hoverText = it },
                    onStylusDrag = { stylusLine = it },
                ).also { glViewRef = it }
            },
            update = { view ->
                view.updateState(vm, covered, home, orderOwner, focus)
            },
            onRelease = { view ->
                view.stopAnimation()
                view.onPause()
                if (glViewRef === view) glViewRef = null
            },
        )

        // Stylus dashed brass order preview line
        stylusLine?.let { (start, end) ->
            Canvas(modifier = Modifier.fillMaxSize()) {
                drawLine(
                    color = IronTheme.brass,
                    start = start,
                    end = end,
                    strokeWidth = 4.dp.toPx(),
                    cap = StrokeCap.Round,
                    pathEffect = PathEffect.dashPathEffect(floatArrayOf(20f, 14f)),
                )
            }
        }

        // Stylus hover territory readout
        hoverText?.let { text ->
            Text(
                text = text,
                color = IronTheme.text,
                fontSize = 12.sp,
                modifier = Modifier
                    .align(Alignment.TopCenter)
                    .padding(top = 64.dp)
                    .background(IronTheme.ink2.copy(alpha = 0.92f), RoundedCornerShape(8.dp))
                    .border(1.dp, IronTheme.line, RoundedCornerShape(8.dp))
                    .padding(horizontal = 10.dp, vertical = 5.dp),
            )
        }

        // Transport leg cargo popover
        activeCargo?.let { badge ->
            Box(
                modifier = Modifier
                    .fillMaxSize()
                    .clickable { activeCargo = null },
                contentAlignment = Alignment.Center,
            ) {
                CargoPopover(badge = badge, rules = rules, onDismiss = { activeCargo = null })
            }
        }
    }
}

@Composable
private fun CargoPopover(badge: CargoBadge, rules: Rules, onDismiss: () -> Unit) {
    fun locName(id: String) = rules.regions[id]?.name ?: rules.seaNames[id] ?: id.replace('_', ' ')
    Column(
        verticalArrangement = Arrangement.spacedBy(6.dp),
        modifier = Modifier
            .widthIn(min = 220.dp, max = 320.dp)
            .background(IronTheme.ink2, RoundedCornerShape(12.dp))
            .border(1.dp, IronTheme.brass, RoundedCornerShape(12.dp))
            .clickable { onDismiss() }
            .padding(14.dp),
    ) {
        Text("${locName(badge.from)} → ${locName(badge.to)}", color = IronTheme.brass, fontWeight = FontWeight.Bold, fontSize = 13.sp)
        for ((type, count) in badge.cargo.entries.sortedBy { it.key }) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                PieceIcon(owner = badge.owner, type = type, size = 22.dp)
                Text("${count}× ${type.replace('_', ' ').replaceFirstChar { it.uppercase() }}", color = IronTheme.text, fontSize = 13.sp)
            }
        }
        if (badge.aboard.isNotEmpty()) {
            Text("Aboard transport", color = IronTheme.dim, fontSize = 11.sp, modifier = Modifier.padding(top = 4.dp))
            for ((type, count) in badge.aboard.entries.sortedBy { it.key }) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    PieceIcon(owner = badge.owner, type = type, size = 20.dp)
                    Text("${count}× ${type.replace('_', ' ').replaceFirstChar { it.uppercase() }}", color = IronTheme.dim, fontSize = 12.sp)
                }
            }
        }
    }
}

class AtlasGLView(
    context: Context,
    private val rules: Rules,
    preloadedMap: MapData? = null,
    private val onTap: (String?) -> Unit,
    private val onBadgeTap: (CargoBadge) -> Unit,
    private val onOrder: (String, String) -> Unit,
    private val onHover: (String?) -> Unit,
    private val onStylusDrag: (Pair<Offset, Offset>?) -> Unit,
) : GLSurfaceView(context) {

    private val map = preloadedMap ?: MapData.load(context)
    private val renderer = MapRenderer(context, map, rules)
    private val density = resources.displayMetrics.density

    private var vm: MapVM? = null
    private var covered = MapInsetsDp()
    private var home: String? = null
    private var orderOwner: String? = null
    private var focusSeen = 0
    private var userMoved = false
    private var laidOutW = 0f
    private var laidOutH = 0f

    private var velX = 0f
    private var velY = 0f
    private var lastFrameMs = 0L
    private var flightFromWorldX = 0f
    private var flightFromWorldY = 0f
    private var flightToWorldX = 0f
    private var flightToWorldY = 0f
    private var flightFromScale = 1f
    private var flightToScale = 1f
    private var flightActive = false
    private var flightStartMs = 0L

    private var stylusOriginLoc: String? = null
    private var stylusStartPx: Offset? = null

    private val animRunnable = object : Runnable {
        override fun run() {
            stepAnimation()
        }
    }

    private val scaleDetector = ScaleGestureDetector(
        context,
        object : ScaleGestureDetector.SimpleOnScaleGestureListener() {
            override fun onScale(detector: ScaleGestureDetector): Boolean {
                stopAnimation()
                userMoved = true
                zoom(detector.scaleFactor, detector.focusX / density, detector.focusY / density)
                return true
            }

            override fun onScaleEnd(detector: ScaleGestureDetector) {
                renderer.markOverlayDirtyIfZoomed(tolerance = 1.01f)
                requestRender()
            }
        },
    )

    private val gestureDetector = GestureDetector(
        context,
        object : GestureDetector.SimpleOnGestureListener() {
            override fun onDown(e: MotionEvent): Boolean {
                stopAnimation()
                return true
            }

            override fun onScroll(e1: MotionEvent?, e2: MotionEvent, distanceX: Float, distanceY: Float): Boolean {
                if (scaleDetector.isInProgress) return true
                userMoved = true
                val cam = renderer.camera
                setCamera(cam.copy(offsetX = cam.offsetX - distanceX / density, offsetY = cam.offsetY - distanceY / density))
                return true
            }

            override fun onFling(e1: MotionEvent?, e2: MotionEvent, velocityX: Float, velocityY: Float): Boolean {
                if (scaleDetector.isInProgress) return true
                userMoved = true
                velX = velocityX / density
                velY = velocityY / density
                flightActive = false
                startAnimation()
                return true
            }

            override fun onSingleTapConfirmed(e: MotionEvent): Boolean {
                handleTap(e.x / density, e.y / density)
                return true
            }
        },
    )

    init {
        setEGLContextClientVersion(3)
        setEGLConfigChooser(MsaaConfigChooser())
        preserveEGLContextOnPause = true
        setRenderer(renderer)
        renderMode = RENDERMODE_WHEN_DIRTY
        renderer.setDensity(density)
        contentDescription = "World map"
    }

    override fun onDetachedFromWindow() {
        stopAnimation()
        super.onDetachedFromWindow()
    }

    fun updateState(
        newVm: MapVM,
        newCovered: MapInsetsDp,
        newHome: String?,
        newOrderOwner: String?,
        focus: FocusRequest?,
    ) {
        vm = newVm
        orderOwner = newOrderOwner
        if (newOrderOwner == null && stylusOriginLoc != null) {
            stylusOriginLoc = null
            stylusStartPx = null
            onStylusDrag(null)
        }
        val coveredChanged = newCovered != covered
        covered = newCovered
        renderer.updateVm(newVm)
        if (newHome != null && newHome != home) {
            home = newHome
            if (!userMoved && laidOutW > 1f) frameWholeFront()
        } else if (coveredChanged && !userMoved && laidOutW > 1f) {
            frameWholeFront()
        }
        if (focus != null && focus.n != focusSeen) {
            focusSeen = focus.n
            flyTo(focus.loc)
        }
        requestRender()
    }

    override fun onSizeChanged(w: Int, h: Int, oldw: Int, oldh: Int) {
        super.onSizeChanged(w, h, oldw, oldh)
        if (w <= 1 || h <= 1) return
        val newW = w / density
        val newH = h / density
        val prevW = laidOutW
        val prevH = laidOutH
        laidOutW = newW
        laidOutH = newH
        renderer.viewWidthDp = newW
        renderer.viewHeightDp = newH
        if (renderer.camera.scale == 0f || !userMoved || prevW <= 1f) {
            frameWholeFront()
        } else {
            val cam = renderer.camera
            val cx = (prevW / 2f - cam.offsetX) / cam.scale
            val cy = (prevH / 2f - cam.offsetY) / cam.scale
            val oldFit = min(prevW / map.w, prevH / map.h)
            val ratio = (fitScale() / max(0.001f, oldFit)).coerceIn(0.6f, 1.6f)
            val ns = cam.scale * ratio
            setCamera(Camera(ns, newW / 2f - cx * ns, newH / 2f - cy * ns))
        }
    }

    private fun fitScale(): Float =
        min((laidOutW - covered.left - covered.right) / map.w, laidOutH / map.h)

    private fun minScale(): Float = max(fitScale(), laidOutW / map.w)

    private fun visibleCenter(): Vec2 = Vec2(
        covered.left + (laidOutW - covered.left - covered.right) / 2f,
        covered.top + (laidOutH - covered.top - covered.bottom) / 2f,
    )

    private fun clamp(c: Camera): Camera {
        val s = c.scale.coerceIn(minScale(), 7f)
        val contentH = map.h * s
        val roomH = laidOutH - covered.top - covered.bottom
        val oy = if (contentH <= roomH) {
            covered.top + (roomH - contentH) / 2f
        } else {
            c.offsetY.coerceIn(laidOutH - covered.bottom - contentH, covered.top)
        }
        return c.copy(scale = s, offsetY = oy)
    }

    private fun setCamera(c: Camera) {
        if (laidOutW <= 0f) return
        renderer.camera = clamp(c).wrapped(map.w)
        renderer.markOverlayDirtyIfZoomed()
        requestRender()
    }

    private fun frameWholeFront() {
        if (laidOutW <= 1f || laidOutH <= 1f) return
        val roomH = laidOutH - covered.top - covered.bottom
        val tall = laidOutW / max(1f, roomH) < 1.3f || laidOutW - covered.left - covered.right < 640f
        val scale = if (tall) max(minScale(), roomH / map.h) else minScale()
        val tx = home?.let { map.anchor(it)?.x } ?: (map.w / 2f)
        val ty = map.h / 2f
        val vc = visibleCenter()
        renderer.camera = clamp(Camera(scale, vc.x - tx * scale, vc.y - ty * scale)).wrapped(map.w)
        renderer.markOverlayDirtyIfZoomed(tolerance = 1.0f)
        requestRender()
    }

    private fun zoom(factor: Float, atX: Float, atY: Float) {
        val c = renderer.camera
        if (c.scale <= 0f) return
        val nextScale = (c.scale * factor).coerceIn(minScale(), 7f)
        val k = nextScale / c.scale
        setCamera(Camera(nextScale, atX - (atX - c.offsetX) * k, atY - (atY - c.offsetY) * k))
    }

    private fun flyTo(loc: String) {
        val a = map.anchor(loc) ?: return
        val cur = renderer.camera
        if (cur.scale <= 0f) return
        userMoved = true
        val vc = visibleCenter()
        val fromX = (vc.x - cur.offsetX) / cur.scale
        val fromY = (vc.y - cur.offsetY) / cur.scale
        val targetX = map.nearest(a.x, fromX)
        val scale = max(1.6f, cur.scale).coerceIn(minScale(), 7f)
        flightFromWorldX = fromX
        flightFromWorldY = fromY
        flightToWorldX = targetX
        flightToWorldY = a.y
        flightFromScale = cur.scale
        flightToScale = scale
        flightActive = true
        flightStartMs = SystemClock.uptimeMillis()
        velX = 0f; velY = 0f
        startAnimation()
    }

    private fun startAnimation() {
        lastFrameMs = SystemClock.uptimeMillis()
        removeCallbacks(animRunnable)
        postOnAnimation(animRunnable)
    }

    fun stopAnimation() {
        velX = 0f; velY = 0f
        flightActive = false
        removeCallbacks(animRunnable)
    }

    private fun stepAnimation() {
        val now = SystemClock.uptimeMillis()
        val dt = ((now - lastFrameMs).coerceIn(1L, 50L)) / 1000f
        lastFrameMs = now
        if (flightActive) {
            val t = ((now - flightStartMs) / 360f).coerceIn(0f, 1f)
            val e = 1f - (1f - t) * (1f - t) * (1f - t)
            val scale = exp(ln(flightFromScale) + (ln(flightToScale) - ln(flightFromScale)) * e)
            val wx = flightFromWorldX + (flightToWorldX - flightFromWorldX) * e
            val wy = flightFromWorldY + (flightToWorldY - flightFromWorldY) * e
            val vc = visibleCenter()
            setCamera(Camera(scale, vc.x - wx * scale, vc.y - wy * scale))
            if (t >= 1f) {
                flightActive = false
                renderer.markOverlayDirtyIfZoomed(tolerance = 1.01f)
                requestRender()
            } else {
                postOnAnimation(animRunnable)
            }
            return
        }
        if (hypot(velX, velY) > 12f) {
            val c = renderer.camera
            setCamera(c.copy(offsetX = c.offsetX + velX * dt, offsetY = c.offsetY + velY * dt))
            val decay = 0.05f.pow(dt)
            velX *= decay
            velY *= decay
            postOnAnimation(animRunnable)
        } else {
            velX = 0f; velY = 0f
        }
    }

    private fun screenToMap(xDp: Float, yDp: Float): Vec2 {
        val c = renderer.camera
        return Vec2((xDp - c.offsetX) / c.scale, (yDp - c.offsetY) / c.scale)
    }

    private fun hitLocation(xDp: Float, yDp: Float): String? {
        val c = renderer.camera
        if (c.scale <= 0f) return null
        val copies = c.copies(map.w, laidOutW, 240f)
        for (h in renderer.hits) {
            for (ox in copies) {
                val ax = h.anchorX * c.scale + ox
                val ay = h.anchorY * c.scale + c.offsetY
                if (xDp in (ax + h.minX - 6f)..(ax + h.maxX + 6f) && yDp in (ay + h.minY - 6f)..(ay + h.maxY + 6f)) {
                    return h.loc
                }
            }
        }
        return map.location(screenToMap(xDp, yDp), slop = 22f / c.scale)
    }

    private fun handleTap(xDp: Float, yDp: Float) {
        val c = renderer.camera
        if (c.scale <= 0f) return
        val copies = c.copies(map.w, laidOutW, map.w * c.scale / 2f)
        for (b in renderer.badges) {
            for (ox in copies) {
                val bx = b.atX * c.scale + ox
                val by = b.atY * c.scale + c.offsetY
                if (hypot(xDp - bx, yDp - by) < 22f) {
                    onBadgeTap(b)
                    return
                }
            }
        }
        onTap(hitLocation(xDp, yDp))
    }

    override fun onHoverEvent(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_HOVER_MOVE -> {
                val loc = hitLocation(event.x / density, event.y / density)
                if (loc != null) {
                    val name = rules.regions[loc]?.name ?: rules.seaNames[loc] ?: loc
                    val units = vm?.stacks?.filter { it.loc == loc }?.sumOf { it.n } ?: 0
                    onHover(if (units > 0) "$name · $units units" else name)
                } else {
                    onHover(null)
                }
                return true
            }
            MotionEvent.ACTION_HOVER_EXIT -> {
                onHover(null)
                return true
            }
        }
        return super.onHoverEvent(event)
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        // Stylus drag from a friendly stack draws a move/attack order.
        if (event.getToolType(0) == MotionEvent.TOOL_TYPE_STYLUS && (orderOwner != null || stylusOriginLoc != null)) {
            when (event.actionMasked) {
                MotionEvent.ACTION_DOWN -> if (orderOwner != null) {
                    val loc = hitLocation(event.x / density, event.y / density)
                    val hasOwn = loc != null && vm?.stacks?.any { it.loc == loc && it.owner == orderOwner } == true
                    if (hasOwn) {
                        stylusOriginLoc = loc
                        stylusStartPx = Offset(event.x, event.y)
                        onStylusDrag(Offset(event.x, event.y) to Offset(event.x, event.y))
                        return true
                    }
                }
                MotionEvent.ACTION_MOVE -> {
                    val startPx = stylusStartPx
                    if (stylusOriginLoc != null && startPx != null) {
                        onStylusDrag(startPx to Offset(event.x, event.y))
                        return true
                    }
                }
                MotionEvent.ACTION_UP, MotionEvent.ACTION_CANCEL -> {
                    val from = stylusOriginLoc
                    if (from != null) {
                        stylusOriginLoc = null
                        stylusStartPx = null
                        onStylusDrag(null)
                        if (event.actionMasked == MotionEvent.ACTION_UP && orderOwner != null) {
                            val to = hitLocation(event.x / density, event.y / density)
                            if (to != null && to != from) onOrder(from, to) else onTap(from)
                        }
                        return true
                    }
                }
            }
        }
        scaleDetector.onTouchEvent(event)
        gestureDetector.onTouchEvent(event)
        return true
    }
}

/** Prefers 4x MSAA RGBA8888, falling back to non-MSAA when unsupported. */
private class MsaaConfigChooser : GLSurfaceView.EGLConfigChooser {
    override fun chooseConfig(egl: EGL10, display: EGLDisplay): EGLConfig {
        val msaaSpec = intArrayOf(
            EGL10.EGL_RED_SIZE, 8, EGL10.EGL_GREEN_SIZE, 8, EGL10.EGL_BLUE_SIZE, 8, EGL10.EGL_ALPHA_SIZE, 8,
            EGL10.EGL_RENDERABLE_TYPE, 0x00000040, // EGL_OPENGL_ES3_BIT
            EGL10.EGL_SAMPLE_BUFFERS, 1, EGL10.EGL_SAMPLES, 4,
            EGL10.EGL_NONE,
        )
        val fallbackSpec = intArrayOf(
            EGL10.EGL_RED_SIZE, 8, EGL10.EGL_GREEN_SIZE, 8, EGL10.EGL_BLUE_SIZE, 8, EGL10.EGL_ALPHA_SIZE, 8,
            EGL10.EGL_RENDERABLE_TYPE, 0x00000040,
            EGL10.EGL_NONE,
        )
        val num = IntArray(1)
        val configs = arrayOfNulls<EGLConfig>(1)
        val chosen = if (egl.eglChooseConfig(display, msaaSpec, configs, 1, num) && num[0] > 0) configs[0] else null
        if (chosen != null) return chosen
        egl.eglChooseConfig(display, fallbackSpec, configs, 1, num)
        return requireNotNull(configs[0]) { "No OpenGL ES 3.0 EGLConfig found" }
    }
}
