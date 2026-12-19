package com.johntyler.irontide.battle

import android.content.Context
import android.graphics.BitmapFactory
import androidx.compose.foundation.Canvas
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.widthIn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableDoubleStateOf
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.withFrameNanos
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Size
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.ImageBitmap
import androidx.compose.ui.graphics.Path
import androidx.compose.ui.graphics.PathEffect
import androidx.compose.ui.graphics.StrokeCap
import androidx.compose.ui.graphics.StrokeJoin
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.drawscope.Stroke
import androidx.compose.ui.graphics.drawscope.rotate
import androidx.compose.ui.graphics.drawscope.scale
import androidx.compose.ui.graphics.drawscope.translate
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.IntOffset
import androidx.compose.ui.unit.IntSize
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.johntyler.irontide.engine.EngineJson
import com.johntyler.irontide.engine.GameStore
import com.johntyler.irontide.engine.ReplayItem
import com.johntyler.irontide.engine.Scene2D
import com.johntyler.irontide.ui.layout.FoldPosture
import com.johntyler.irontide.ui.theme.BrassButton
import com.johntyler.irontide.ui.theme.IronTheme
import com.johntyler.irontide.ui.theme.PowerDot
import com.johntyler.irontide.ui.theme.parseHexColor
import kotlin.math.PI
import kotlin.math.atan2
import kotlin.math.cos
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin

private data class Sprite2D(val image: ImageBitmap, val w: Double, val h: Double, val ax: Double, val ay: Double)
private data class Battle2DArt(val bg: ImageBitmap?, val sprites: Map<String, Sprite2D>)

private fun spriteKey(a: Scene2D.Actor, face: Int = a.face): String {
    val t = if (a.type == "mobile_aa_gun") "aa_gun" else a.type
    return "${a.owner}_${t}_${if (face > 0) "r" else "l"}"
}

private fun loadBattle2DArt(context: Context, scene: Scene2D): Battle2DArt {
    fun loadImg(path: String): ImageBitmap? = runCatching {
        context.assets.open(path).use { BitmapFactory.decodeStream(it) }?.asImageBitmap()
    }.getOrNull()

    val meta: Map<String, Map<String, Double>> = runCatching {
        context.assets.open("generated/battle2d/sprites.json").bufferedReader().use {
            EngineJson.decodeFromString<Map<String, Map<String, Double>>>(it.readText())
        }
    }.getOrDefault(emptyMap())

    val sprites = HashMap<String, Sprite2D>()
    for (a in scene.actors) {
        val keys = if (a.air) listOf(spriteKey(a, 1), spriteKey(a, -1)) else listOf(spriteKey(a))
        for (k in keys) {
            if (k !in sprites) {
                val m = meta[k] ?: continue
                val img = loadImg("generated/battle2d/sprites/$k.webp") ?: continue
                sprites[k] = Sprite2D(img, m["w"] ?: continue, m["h"] ?: continue, m["ax"] ?: continue, m["ay"] ?: continue)
            }
        }
    }
    return Battle2DArt(bg = loadImg("generated/battle2d/bg/${scene.bg}.jpg"), sprites = sprites)
}

private data class DiceChip(
    val id: Int, val shooter: String, val owner: String, val side: String,
    val need: Int, val roll: Int, val hit: Boolean, val spin: Boolean,
)

private data class DiceTally(val shown: List<DiceChip> = emptyList(), val total: Int = 0, val hits: Int = 0)

/** Full-screen isometric 2D battle replay and HUD. */
@Composable
fun BattleCinematicScreen(
    store: GameStore,
    item: ReplayItem,
    animatedDice: Boolean,
    foldPosture: FoldPosture,
    onDone: () -> Unit,
) {
    val scene = item.scene2d
    if (scene == null) {
        LaunchedEffect(item.replay.key) { onDone() }
        return
    }

    val appContext = LocalContext.current.applicationContext
    val art by produceState(initialValue = Battle2DArt(null, emptyMap()), key1 = item.replay.key) {
        value = withContext(Dispatchers.IO) { loadBattle2DArt(appContext, scene) }
    }
    var time by remember(item.replay.key) { mutableDoubleStateOf(0.0) }
    var paused by remember(item.replay.key) { mutableStateOf(false) }
    var speed by remember(item.replay.key) { mutableFloatStateOf(1f) }
    var showAll by remember(item.replay.key) { mutableStateOf(false) }

    LaunchedEffect(item.replay.key, paused, speed) {
        if (paused) return@LaunchedEffect
        var lastNs = 0L
        while (time < scene.dur) {
            withFrameNanos { ns ->
                if (lastNs != 0L) {
                    val dt = min(0.1, (ns - lastNs) / 1e9) * speed
                    time = min(scene.dur, time + dt)
                }
                lastNs = ns
            }
        }
    }

    // Quantize HUD updates to ~70 ms ticks so Compose doesn't recompose every frame.
    val hudTick by remember(item.replay.key) {
        derivedStateOf {
            if (time >= scene.dur) scene.dur else (kotlin.math.floor(time / 0.07) * 0.07)
        }
    }
    val finished = hudTick >= scene.dur
    val currentBanner = remember(item.replay.key, hudTick, finished) {
        if (finished) ""
        else scene.banners.lastOrNull { it.t <= hudTick }?.text ?: ""
    }
    val bannerStart = remember(item.replay.key, hudTick) { scene.banners.lastOrNull { it.t <= hudTick }?.t ?: 0.0 }
    val lead = if (animatedDice) scene.diceLead else 0.0

    fun tallySide(side: String): DiceTally {
        val mine = scene.rolls.filter { it.side == side && it.t - lead <= hudTick && it.t >= bannerStart - 1e-6 }
        val done = mine.filter { it.t <= hudTick }
        val shown = mine.takeLast(8).map {
            DiceChip(it.id, it.shooter, it.owner, it.side, it.need, it.roll, it.hit, spin = it.t > hudTick)
        }
        return DiceTally(shown, done.size, done.count { it.hit })
    }

    val diceAtk = remember(item.replay.key, hudTick, bannerStart, lead) { tallySide("atk") }
    val diceDef = remember(item.replay.key, hudTick, bannerStart, lead) { tallySide("def") }
    val atkLive = remember(item.replay.key, hudTick) { scene.actors.filter { it.counts && it.side == "atk" && (it.dieAt == null || hudTick < it.dieAt) } }
    val defLive = remember(item.replay.key, hudTick) { scene.actors.filter { it.counts && it.side == "def" && (it.dieAt == null || hudTick < it.dieAt) } }

    BoxWithConstraints(modifier = Modifier.fillMaxSize().background(Color.Black)) {
        val boxW = maxWidth
        val compact = maxHeight < 460.dp
        val tabletopBottom = if (foldPosture is FoldPosture.Tabletop) (maxHeight - foldPosture.hingeTopDp).coerceAtLeast(0.dp) else 0.dp
        val availH = (maxHeight - tabletopBottom).coerceAtLeast(1.dp)
        val aspect = (scene.w / scene.h).toFloat()
        val matchHeight = (boxW.value / availH.value) > aspect

        // Aspect-fit battle canvas; reads animation time inside Canvas draw to avoid recomposing.
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(bottom = tabletopBottom)
                .background(Color(0xFF140E08)),
            contentAlignment = Alignment.Center,
        ) {
            Battle2DCanvas(
                scene = scene,
                art = art,
                timeProvider = { time },
                modifier = Modifier.aspectRatio(aspect, matchHeightConstraintsFirst = matchHeight),
            )
        }

        // HUD overlay
        Column(
            modifier = Modifier
                .fillMaxSize()
                .safeDrawingPadding()
                .padding(horizontal = 14.dp, vertical = 10.dp),
            verticalArrangement = Arrangement.SpaceBetween,
        ) {
            // Side strength cards
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
                SideCard(
                    name = store.powerName(item.replay.attackerOwner),
                    owner = item.replay.attackerOwner,
                    role = "Attacking",
                    count = atkLive.size,
                    atk = atkLive.sumOf { it.atk },
                    def = atkLive.sumOf { it.def },
                    compact = compact,
                )
                SideCard(
                    name = store.powerName(item.replay.defenderOwner),
                    owner = item.replay.defenderOwner,
                    role = "Defending",
                    count = defLive.size,
                    atk = defLive.sumOf { it.atk },
                    def = defLive.sumOf { it.def },
                    compact = compact,
                )
            }

            if (finished) {
                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    verticalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier
                        .align(Alignment.CenterHorizontally)
                        .background(Color.Black.copy(alpha = 0.72f), RoundedCornerShape(14.dp))
                        .border(1.dp, IronTheme.brass, RoundedCornerShape(14.dp))
                        .padding(horizontal = 24.dp, vertical = 14.dp),
                ) {
                    Text(
                        text = item.outcome.ifBlank { "Battle complete" },
                        fontFamily = FontFamily.Serif,
                        fontSize = 22.sp,
                        fontWeight = FontWeight.Bold,
                        color = IronTheme.brass,
                    )
                    BrassButton(onClick = onDone, prominent = true) { Text("Continue") }
                }
            } else {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.Bottom,
                    horizontalArrangement = Arrangement.SpaceBetween,
                ) {
                    DiceTrayView(
                        tally = diceAtk,
                        name = store.powerName(item.replay.attackerOwner),
                        color = IronTheme.powerColor(item.replay.attackerOwner),
                        compact = compact,
                        tick = (hudTick * 14).toInt(),
                        onExpand = { paused = true; showAll = true },
                        modifier = Modifier.width((boxW * 0.28f).coerceAtLeast(150.dp)),
                    )
                    // Center playback controls
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(6.dp),
                        modifier = Modifier
                            .background(Color.Black.copy(alpha = 0.55f), RoundedCornerShape(10.dp))
                            .padding(horizontal = 8.dp, vertical = 4.dp),
                    ) {
                        BrassButton(onClick = { paused = !paused }, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                            Text(if (paused) "Play" else "Pause", fontSize = 12.sp)
                        }
                        BrassButton(
                            onClick = { speed = when (speed) { 1f -> 2f; 2f -> 4f; else -> 1f } },
                            contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp),
                        ) {
                            Text("${speed.toInt()}×", fontSize = 12.sp)
                        }
                        BrassButton(onClick = onDone, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                            Text("Skip", fontSize = 12.sp)
                        }
                    }
                    DiceTrayView(
                        tally = diceDef,
                        name = store.powerName(item.replay.defenderOwner),
                        color = IronTheme.powerColor(item.replay.defenderOwner),
                        compact = compact,
                        tick = (hudTick * 14).toInt(),
                        onExpand = { paused = true; showAll = true },
                        modifier = Modifier.width((boxW * 0.28f).coerceAtLeast(150.dp)),
                    )
                }
            }
        }

        // Top-center title + round banner pill
        Row(
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .align(Alignment.TopCenter)
                .safeDrawingPadding()
                .padding(top = 10.dp)
                .background(Color.Black.copy(alpha = 0.62f), CircleShape)
                .padding(horizontal = 14.dp, vertical = if (compact) 3.dp else 5.dp),
        ) {
            Text(
                text = if (item.replay.sea) "Sea battle · ${item.replay.name}" else "Battle for ${item.replay.name}",
                fontFamily = FontFamily.Serif,
                fontSize = if (compact) 12.sp else 16.sp,
                fontWeight = FontWeight.Bold,
                color = Color.White,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (currentBanner.isNotEmpty() && currentBanner != item.replay.name) {
                Text(
                    text = currentBanner.uppercase(),
                    fontFamily = FontFamily.Serif,
                    fontSize = if (compact) 10.sp else 12.sp,
                    fontWeight = FontWeight.Bold,
                    letterSpacing = 1.8.sp,
                    color = Color(0xFFE0B050),
                )
            }
        }

        // Full dice history overlay
        if (showAll && !finished) {
            AllDiceOverlay(
                scene = scene,
                time = hudTick,
                attName = store.powerName(item.replay.attackerOwner),
                defName = store.powerName(item.replay.defenderOwner),
                onClose = { showAll = false; paused = false },
            )
        }
    }
}

@Composable
private fun Battle2DCanvas(
    scene: Scene2D,
    art: Battle2DArt,
    timeProvider: () -> Double,
    modifier: Modifier = Modifier,
) {
    Canvas(modifier = modifier) {
        val sx = size.width / scene.w.toFloat()
        val sy = size.height / scene.h.toFloat()
        scale(sx, sy, pivot = Offset.Zero) {
            if (art.bg != null) {
                drawImage(art.bg, dstSize = IntSize(scene.w.roundToInt(), scene.h.roundToInt()))
            } else {
                drawRect(parseHexColor(if (scene.sea) "#2a4a5a" else "#9a8a60"), size = Size(scene.w.toFloat(), scene.h.toFloat()))
            }
            paintScene2D(scene, timeProvider(), art.sprites)
        }
    }
}

@Composable
private fun SideCard(name: String, owner: String, role: String, count: Int, atk: Int, def: Int, compact: Boolean) {
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier
            .background(Color.Black.copy(alpha = 0.52f), RoundedCornerShape(10.dp))
            .padding(horizontal = 12.dp, vertical = 6.dp),
    ) {
        PowerDot(owner, size = 14.dp)
        Column {
            Text(name, fontSize = 14.sp, fontWeight = FontWeight.Bold, color = Color.White)
            Text("$role · $count", fontSize = 11.sp, color = Color.White.copy(alpha = 0.8f))
            if (!compact) {
                Text("$atk attack · $def defence", fontSize = 11.sp, color = Color.White.copy(alpha = 0.9f))
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun DiceTrayView(
    tally: DiceTally,
    name: String,
    color: Color,
    compact: Boolean,
    tick: Int,
    onExpand: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        verticalArrangement = Arrangement.spacedBy(4.dp),
        modifier = modifier
            .background(Color.Black.copy(alpha = 0.62f), RoundedCornerShape(10.dp))
            .border(1.dp, color.copy(alpha = 0.6f), RoundedCornerShape(10.dp))
            .clickable(onClick = onExpand)
            .padding(8.dp),
    ) {
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
            Text(name, fontSize = 11.sp, fontWeight = FontWeight.Bold, color = Color.White, maxLines = 1, overflow = TextOverflow.Ellipsis)
            Text("${tally.hits}/${tally.total} hits", fontSize = 10.sp, color = IronTheme.brass)
        }
        FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            val h = if (compact) 22.dp else 30.dp
            for (d in tally.shown) {
                val shownRoll = if (d.spin) ((d.id * 7 + tick) % 10) + 1 else d.roll
                val bg = when {
                    d.spin -> IronTheme.ink3
                    d.hit -> IronTheme.hit.copy(alpha = 0.85f)
                    else -> IronTheme.miss.copy(alpha = 0.85f)
                }
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier
                        .size(width = if (compact) 24.dp else 30.dp, height = h)
                        .background(bg, RoundedCornerShape(5.dp))
                        .border(1.dp, Color.White.copy(alpha = 0.35f), RoundedCornerShape(5.dp)),
                ) {
                    Text("$shownRoll", fontSize = if (compact) 11.sp else 13.sp, fontWeight = FontWeight.Bold, color = Color.White)
                }
            }
        }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun AllDiceOverlay(scene: Scene2D, time: Double, attName: String, defName: String, onClose: () -> Unit) {
    val rolls = scene.rolls.filter { it.t <= time }
    val rounds = rolls.map { it.round }.distinct().sorted()
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.72f))
            .clickable(onClick = onClose)
            .padding(20.dp),
        contentAlignment = Alignment.Center,
    ) {
        Column(
            verticalArrangement = Arrangement.spacedBy(10.dp),
            modifier = Modifier
                .widthIn(max = 560.dp)
                .background(IronTheme.ink2, RoundedCornerShape(14.dp))
                .border(1.dp, IronTheme.brass, RoundedCornerShape(14.dp))
                .padding(16.dp)
                .verticalScroll(rememberScrollState()),
        ) {
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
                Text("All dice rolled", fontFamily = FontFamily.Serif, fontSize = 18.sp, fontWeight = FontWeight.Bold, color = IronTheme.text)
                BrassButton(onClick = onClose) { Text("Resume") }
            }
            for (r in rounds) {
                Text("Round $r", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = IronTheme.brass)
                for ((side, title) in listOf("atk" to attName, "def" to defName)) {
                    val list = rolls.filter { it.round == r && it.side == side }
                    if (list.isEmpty()) continue
                    Text("$title (${list.count { it.hit }}/${list.size} hits)", fontSize = 11.sp, color = IronTheme.dim)
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(4.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                        for (d in list) {
                            Box(
                                contentAlignment = Alignment.Center,
                                modifier = Modifier
                                    .size(28.dp)
                                    .background(if (d.hit) IronTheme.hit else IronTheme.miss, RoundedCornerShape(5.dp)),
                            ) {
                                Text("${d.roll}", fontSize = 12.sp, fontWeight = FontWeight.Bold, color = Color.White)
                            }
                        }
                    }
                }
            }
        }
    }
}

// --- 2D battle scene renderer ---

private const val ISO_LIFT = 96.0

private fun hash2d(s: String): Double {
    var h = 2166136261u
    for (ch in s) {
        h = (h xor ch.code.toUInt()) * 16777619u
    }
    return h.toDouble() / 4294967296.0
}

private fun ramp(x: Double) = x.coerceIn(0.0, 1.0)
private fun ease(x: Double): Double { val c = ramp(x); return c * c * (3.0 - 2.0 * c) }

private fun flyOff(a: Scene2D.Actor, t: Double): Pair<Double, Double> {
    val f = a.fly ?: return 0.0 to 0.0
    val th = f.w * min(t, a.dieAt ?: t) + f.ph
    return (f.rx * cos(th)) to (f.ry * sin(th))
}

private fun faceAt(a: Scene2D.Actor, t: Double): Int {
    val f = a.fly ?: return a.face
    return if (sin(f.w * min(t, a.dieAt ?: t) + f.ph) <= 0.0) 1 else -1
}

private fun station(a: Scene2D.Actor, t: Double): Pair<Double, Double> {
    val p = a.path
    val first = p.firstOrNull() ?: return 0.0 to 0.0
    if (t <= first.t) return first.x to first.y
    for (i in 1 until p.size) {
        if (t < p[i].t) {
            val q = p[i - 1]; val n = p[i]
            val f = ease((t - q.t) / max(n.t - q.t, 1e-6))
            return (q.x + (n.x - q.x) * f) to (q.y + (n.y - q.y) * f)
        }
    }
    val last = p.last()
    return last.x to last.y
}

private fun position(a: Scene2D.Actor, t: Double): Pair<Double, Double> {
    val (sx, sy) = station(a, t)
    val (ox, oy) = flyOff(a, t)
    return (sx + ox) to (sy + oy)
}

private fun DrawScope.paintScene2D(s: Scene2D, t: Double, sprites: Map<String, Sprite2D>) {
    // Shell scars
    for (sh in s.shots) {
        if (sh.hit && !sh.water && sh.kind != "flak" && t >= sh.t1) {
            val k = min(1.0, (t - sh.t1) / 0.4) * (if (sh.big) 1.0 else 0.6)
            val m = if (sh.big) 1.3 else 0.8
            drawOval(
                color = parseHexColor("#17110a", (0.3 * k).toFloat()),
                topLeft = Offset((sh.to[0] - 15 * m).toFloat(), (sh.to[1] + 14 - 8 * m).toFloat()),
                size = Size((30 * m).toFloat(), (16 * m).toFloat()),
            )
        }
    }
    // Recoil map
    val recoil = HashMap<String, Double>()
    for (sh in s.shots) {
        val q = (t - sh.t0) / 0.18
        if (q >= 0.0 && q < 1.0) {
            recoil[sh.shooter] = max(recoil[sh.shooter] ?: 0.0, sin(q * PI))
        }
    }
    val ordered = s.actors.sortedWith(compareBy<Scene2D.Actor>({ it.air }, { position(it, t).second }))
    for (a in ordered) {
        paintActor(a, t, sprites[spriteKey(a, faceAt(a, t))], recoil[a.id] ?: 0.0)
    }
    for (sh in s.shots) {
        if (t >= sh.t0 - 0.01 && t < sh.t1 + 1.5) paintShot(sh, t)
    }
    paintOps(s.overlay)
}

private fun DrawScope.disc(x: Double, y: Double, r: Double, hex: String, alpha: Double) {
    drawCircle(parseHexColor(hex, alpha.toFloat().coerceIn(0f, 1f)), radius = r.toFloat(), center = Offset(x.toFloat(), y.toFloat()))
}

private fun DrawScope.oval(x: Double, y: Double, rx: Double, ry: Double, hex: String, alpha: Double) {
    drawOval(
        parseHexColor(hex, alpha.toFloat().coerceIn(0f, 1f)),
        topLeft = Offset((x - rx).toFloat(), (y - ry).toFloat()),
        size = Size((rx * 2).toFloat(), (ry * 2).toFloat()),
    )
}

private fun DrawScope.paintActor(a: Scene2D.Actor, t: Double, sp: Sprite2D?, recoil: Double) {
    val dead = a.dieAt != null && t >= a.dieAt
    val since = if (dead) t - a.dieAt else 0.0
    val (px, py) = position(a, t)
    val u = a.sc.coerceIn(0.15, 1.1) * (if (a.sea) 0.8 else 1.0)
    val idle = if (dead) 0.0 else sin(t * 1.7 + hash2d(a.id) * 6.28) * (if (a.air) 2.5 else if (a.sea) 1.6 else 0.0)
    val lift = if (a.air) ISO_LIFT * u else 0.0
    val x = px - faceAt(a, t) * recoil * 3.0
    val y = py + idle
    val w = if (sp != null) sp.w * 0.5 * u else 60.0 * u
    val h = if (sp != null) sp.h * 0.5 * u else 40.0 * u
    if (dead && a.air && since > 0.7) return
    if (dead && a.sea && since > 1.8) return
    val fade = if (dead) (if (a.air) 1.0 - ramp(since / 0.6) else if (a.sea) 1.0 - ramp(since / 1.8) else 0.5) else 1.0
    val sink = if (dead && a.sea) ramp(since / 1.8) * h * 0.35 else 0.0

    if (dead && !a.air && !a.sea) oval(px, py, w * 0.34, w * 0.15, "#14100a", min(0.45, since * 1.2))

    // Shadow
    val sx = x + w * (if (a.air) 0.1 else 0.12) + lift * 0.45
    val sy = y + w * 0.03 + lift * 0.1
    val srx = w * (if (a.air) 0.34 else 0.4)
    val sry = w * (if (a.air) 0.12 else 0.15)
    rotate(degrees = (0.15 * 180.0 / PI).toFloat(), pivot = Offset(sx.toFloat(), sy.toFloat())) {
        oval(sx, sy, srx, sry, "#0a0804", (if (a.air) 0.22 else 0.3) * fade)
    }

    if (a.sea) {
        drawOval(
            color = parseHexColor("#eaf4f4", (0.22 * fade).toFloat()),
            topLeft = Offset((x - w * 0.38).toFloat(), (y + 2 - w * 0.13).toFloat()),
            size = Size((w * 0.76).toFloat(), (w * 0.26).toFloat()),
            style = Stroke(width = 2f),
        )
    }

    // Faction ring
    val rw = if (a.air) 0.34 else if (a.sea) 0.3 else 0.34
    val ry = if (a.air) w * 0.12 else w * rw * 0.42
    val cx = if (a.air) x + w * 0.1 + lift * 0.45 else x
    val cy = if (a.air) y + w * 0.03 + lift * 0.1 else y
    if (!a.air) oval(cx, cy, w * rw, ry, a.color, 0.3 * fade)
    drawOval(
        color = parseHexColor(a.color, (0.9 * fade).toFloat()),
        topLeft = Offset((cx - w * rw).toFloat(), (cy - ry).toFloat()),
        size = Size((w * rw * 2).toFloat(), (ry * 2).toFloat()),
        style = Stroke(width = 2.5f),
    )

    // Sprite
    if (sp != null) {
        translate(left = x.toFloat(), top = (y - lift + sink).toFloat()) {
            val drawBlock: DrawScope.() -> Unit = {
                drawImage(
                    image = sp.image,
                    dstOffset = IntOffset((-sp.ax * 0.5 * u).roundToInt(), (-sp.ay * 0.5 * u).roundToInt()),
                    dstSize = IntSize(max(1, w.roundToInt()), max(1, h.roundToInt())),
                    alpha = fade.toFloat().coerceIn(0f, 1f),
                )
            }
            if (dead && a.air) {
                rotate(degrees = (since * 1.6 * 180.0 / PI).toFloat(), pivot = Offset.Zero) {
                    translate(top = (since * 90.0).toFloat()) { drawBlock() }
                }
            } else {
                drawBlock()
            }
        }
    } else {
        drawRect(
            color = parseHexColor(a.color, fade.toFloat()),
            topLeft = Offset((x - w / 2).toFloat(), (y - h).toFloat()),
            size = Size(w.toFloat(), h.toFloat()),
        )
    }

    // Smoke column
    val hurt = a.hurtAt != null && t >= a.hurtAt
    if (hurt || (dead && !(a.sea && since > 1.2))) {
        val t0 = (if (dead) a.dieAt else a.hurtAt) ?: t
        val age = t - t0
        for (i in 0 until 4) {
            val q = (age * 0.5 + i * 0.25) % 1.0
            val k = hash2d(a.id + i.toString())
            disc(
                px + (k - 0.5) * w * 0.3 + q * 12,
                py - lift - h * 0.35 - q * 46,
                5 + q * 14,
                if (dead) "#2b2824" else "#6c6860",
                (1 - q) * (if (dead) 0.5 else 0.32),
            )
        }
    }
}

private fun DrawScope.paintShot(sh: Scene2D.Shot, t: Double) {
    val fx = sh.from[0]; val fy = sh.from[1]
    val tx = sh.to[0]; val ty = sh.to[1]
    val dur = max(1e-6, sh.t1 - sh.t0)
    val f = (t - sh.t0) / dur

    if (t >= sh.t0 && t < sh.t0 + 0.14) {
        val q = (t - sh.t0) / 0.14
        disc(fx, fy, (if (sh.big) 13.0 else 8.0) * (0.6 + q), "#ffe9a8", 1.0 - q)
        disc(fx, fy, (if (sh.big) 7.0 else 4.0) * (0.6 + q), "#ff9a3a", 1.0 - q)
    }
    if (f in 0.0..1.0) {
        val hx = fx + (tx - fx) * f
        val hy = fy + (ty - fy) * f
        val ang = atan2(ty - fy, tx - fx)
        when (sh.kind) {
            "tracer" -> {
                val tail = max(0.0, f - 0.35)
                val p0 = Offset((fx + (tx - fx) * tail).toFloat(), (fy + (ty - fy) * tail).toFloat())
                val p1 = Offset(hx.toFloat(), hy.toFloat())
                drawLine(parseHexColor("#ffcf6a", 0.45f), p0, p1, strokeWidth = if (sh.big) 6f else 4f, cap = StrokeCap.Round)
                drawLine(parseHexColor("#fff6d6", 1f), p0, p1, strokeWidth = if (sh.big) 2.6f else 1.6f, cap = StrokeCap.Round)
            }
            "shell", "bomb" -> {
                val lift = sin(f * PI) * sh.arc
                oval(hx, hy + 3, 6.0, 3.0, "#000000", 0.25)
                for (i in 1..5) {
                    val g = max(0.0, f - i * 0.03)
                    val gl = sin(g * PI) * sh.arc
                    disc(fx + (tx - fx) * g, fy + (ty - fy) * g - gl, 3.4 - i * 0.4, "#e8e2d0", 0.5 - i * 0.08)
                }
                disc(hx, hy - lift, if (sh.kind == "bomb") 4.5 else 3.6, if (sh.kind == "bomb") "#232323" else "#ffe9b0", 1.0)
            }
            "torpedo" -> {
                drawLine(
                    parseHexColor("#eaf4f6", 0.8f),
                    Offset(fx.toFloat(), fy.toFloat()),
                    Offset(hx.toFloat(), hy.toFloat()),
                    strokeWidth = 3f,
                    pathEffect = PathEffect.dashPathEffect(floatArrayOf(9f, 7f)),
                )
                rotate(degrees = (ang * 180.0 / PI).toFloat(), pivot = Offset(hx.toFloat(), hy.toFloat())) {
                    drawRect(parseHexColor("#2c3338"), Offset((hx - 9).toFloat(), (hy - 2.4).toFloat()), Size(18f, 4.8f))
                }
            }
            "flak" -> {
                drawLine(parseHexColor("#ffe9a8", 0.35f), Offset(fx.toFloat(), fy.toFloat()), Offset(hx.toFloat(), hy.toFloat()), strokeWidth = 1.2f)
            }
        }
    }

    val age = t - sh.t1
    if (age < 0.0 || age >= 1.4) return
    if (sh.kind == "flak") {
        val q = ramp(age / 0.9)
        disc(tx, ty - 16, 8 + q * 20, if (sh.hit) "#2a2724" else "#58534c", (1 - q) * 0.8)
        if (age < 0.12) disc(tx, ty - 16, 12.0, "#ffd36a", 1.0 - age / 0.12)
        return
    }
    val rMul = if (sh.big) 1.5 else 1.0
    if (sh.hit) {
        val q = ramp(age / 0.5)
        if (age < 0.5) {
            disc(tx, ty, (10 + q * 30) * rMul, "#fff1b8", 1.0 - q)
            disc(tx, ty, (6 + q * 20) * rMul, "#ff8a2a", 1.0 - q)
            for (i in 0 until 9) {
                val a = i / 9.0 * 6.28 + sh.t0
                val d0 = 12 * rMul + q * 20
                val d1 = d0 + 16 + q * 26
                drawLine(
                    parseHexColor("#ffd890", (1.0 - q).toFloat()),
                    Offset((tx + cos(a) * d0).toFloat(), (ty + sin(a) * d0).toFloat()),
                    Offset((tx + cos(a) * d1).toFloat(), (ty + sin(a) * d1).toFloat()),
                    strokeWidth = 2f,
                )
            }
        }
        val sm = ramp(age / 1.4)
        disc(tx, ty - sm * 26, (12 + sm * 26) * rMul, "#34302a", (1 - sm) * 0.5)
    } else {
        val q = ramp(age / 0.9)
        if (sh.water) {
            val rx = (8 + q * 32) * rMul
            val ry = (4 + q * 15) * rMul
            drawOval(
                parseHexColor("#e8f1f2", ((1 - q) * 0.7).toFloat()),
                Offset((tx - rx).toFloat(), (ty - ry).toFloat()),
                Size((rx * 2).toFloat(), (ry * 2).toFloat()),
                style = Stroke(width = 3f),
            )
            disc(tx, ty - q * 14, 7 * (1 - q) * rMul, "#e8f1f2", (1 - q) * 0.7)
        } else {
            disc(tx, ty - q * 10, (8 + q * 18) * rMul, "#b8a37a", (1 - q) * 0.7)
        }
    }
}

private fun DrawScope.paintOps(list: List<Scene2D.Op>) {
    for (o in list) {
        val alpha = (o.a ?: 1.0).toFloat()
        when (o.k) {
            "rect" -> {
                val x = o.x ?: continue; val y = o.y ?: continue; val w = o.w ?: continue; val h = o.h ?: continue; val f = o.f ?: continue
                drawRect(parseHexColor(f, alpha), Offset(x.toFloat(), y.toFloat()), Size(w.toFloat(), h.toFloat()))
            }
            "circ" -> {
                val x = o.x ?: continue; val y = o.y ?: continue; val r = o.r ?: continue
                o.f?.let { drawCircle(parseHexColor(it, alpha), r.toFloat(), Offset(x.toFloat(), y.toFloat())) }
                o.s?.let { drawCircle(parseHexColor(it, alpha), r.toFloat(), Offset(x.toFloat(), y.toFloat()), style = Stroke((o.sw ?: 1.0).toFloat())) }
            }
            "ell" -> {
                val x = o.x ?: continue; val y = o.y ?: continue; val rx = o.rx ?: continue; val ry = o.ry ?: continue
                rotate(((o.rot ?: 0.0) * 180.0 / PI).toFloat(), pivot = Offset(x.toFloat(), y.toFloat())) {
                    o.f?.let { drawOval(parseHexColor(it, alpha), Offset((x - rx).toFloat(), (y - ry).toFloat()), Size((rx * 2).toFloat(), (ry * 2).toFloat())) }
                    o.s?.let { drawOval(parseHexColor(it, alpha), Offset((x - rx).toFloat(), (y - ry).toFloat()), Size((rx * 2).toFloat(), (ry * 2).toFloat()), style = Stroke((o.sw ?: 1.0).toFloat())) }
                }
            }
            "poly" -> {
                val pts = o.p ?: continue
                if (pts.size < 4) continue
                val p = Path().apply {
                    moveTo(pts[0].toFloat(), pts[1].toFloat())
                    var i = 2
                    while (i + 1 < pts.size) { lineTo(pts[i].toFloat(), pts[i + 1].toFloat()); i += 2 }
                    if (o.c == true) close()
                }
                o.f?.let { drawPath(p, parseHexColor(it, alpha)) }
                o.s?.let { drawPath(p, parseHexColor(it, alpha), style = Stroke((o.sw ?: 1.0).toFloat(), cap = StrokeCap.Round, join = StrokeJoin.Round)) }
            }
            "rg" -> {
                val x = o.x ?: continue; val y = o.y ?: continue; val r = o.r ?: continue; val c0 = o.c0 ?: continue; val c1 = o.c1 ?: continue
                val brush = Brush.radialGradient(
                    0.45f to parseHexColor(c0, (o.a0 ?: 0.0).toFloat()),
                    1f to parseHexColor(c1, (o.a1 ?: 0.0).toFloat()),
                    center = Offset(x.toFloat(), y.toFloat()),
                    radius = max(1f, r.toFloat()),
                )
                drawRect(brush, Offset((x - r).toFloat(), (y - r).toFloat()), Size((r * 2).toFloat(), (r * 2).toFloat()))
            }
            "lg" -> {
                val x = o.x ?: continue; val y = o.y ?: continue; val w = o.w ?: continue; val h = o.h ?: continue; val c0 = o.c0 ?: continue; val c1 = o.c1 ?: continue
                val vert = o.vertical == true
                val brush = Brush.linearGradient(
                    colors = listOf(parseHexColor(c0, (o.a0 ?: 0.0).toFloat()), parseHexColor(c1, (o.a1 ?: 0.0).toFloat())),
                    start = if (vert) Offset(0f, y.toFloat()) else Offset(x.toFloat(), 0f),
                    end = if (vert) Offset(0f, (y + h).toFloat()) else Offset((x + w).toFloat(), 0f),
                )
                drawRect(brush, Offset(x.toFloat(), y.toFloat()), Size(w.toFloat(), h.toFloat()))
            }
        }
    }
}
