package com.johntyler.irontide.map

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.DashPathEffect
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RectF
import android.graphics.Typeface
import com.johntyler.irontide.engine.MapVM
import com.johntyler.irontide.engine.Rules
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.round
import kotlin.math.sin

data class SpriteInstance(
    val anchorX: Float, val anchorY: Float,
    val offsetX: Float, val offsetY: Float,
    val sizeW: Float, val sizeH: Float,
    val u0: Float, val v0: Float, val u1: Float, val v1: Float,
    val r: Float = 1f, val g: Float = 1f, val b: Float = 1f, val a: Float = 1f,
)

data class LineSegment(
    val ax: Float, val ay: Float,
    val bx: Float, val by: Float,
    val dist: Float,
    val style: Int,
)

data class HitCluster(
    val loc: String,
    val anchorX: Float, val anchorY: Float,
    val minX: Float, val minY: Float,
    val maxX: Float, val maxY: Float,
)

data class CargoBadge(
    val atX: Float, val atY: Float,
    val owner: String,
    val from: String,
    val to: String,
    val cargo: Map<String, Int>,
    val aboard: Map<String, Int>,
)

data class OverlayResult(
    val sprites: MutableList<SpriteInstance> = mutableListOf(),
    val arrows: MutableList<LineSegment> = mutableListOf(),
    val casings: MutableList<LineSegment> = mutableListOf(),
    val hits: MutableList<HitCluster> = mutableListOf(),
    val badges: MutableList<CargoBadge> = mutableListOf(),
)

/** Lays out screen-space map labels, markers, unit clusters, move arrows, and cargo badges. */
class MapOverlay(
    private val context: Context,
    private val map: MapData,
    private val rules: Rules,
    private val atlas: SpriteAtlas,
    private val arrowStyle: Map<String, Int>,
) {
    private val pieceCache = HashMap<String, Bitmap?>()

    private fun parseColor(hex: String): Int = runCatching { Color.parseColor(hex) }.getOrDefault(0xFF9A8F6C.toInt())
    private fun powerColorInt(owner: String): Int = parseColor(rules.powers.firstOrNull { it.id == owner }?.color ?: "#9a8f6c")

    private fun sprite(e: SpriteAtlas.Entry, ax: Float, ay: Float, dx: Float = 0f, dy: Float = 0f, alpha: Float = 1f) =
        SpriteInstance(ax, ay, dx - e.w / 2f, dy - e.h / 2f, e.w, e.h, e.u0, e.v0, e.u1, e.v1, alpha, alpha, alpha, alpha)

    private fun text(s: String, sizeSp: Float, bold: Boolean, italic: Boolean, fill: Int, halo: Int? = null, tracking: Float = 0f): SpriteAtlas.Entry {
        val style = when {
            bold && italic -> Typeface.BOLD_ITALIC
            bold -> Typeface.BOLD
            italic -> Typeface.ITALIC
            else -> Typeface.NORMAL
        }
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            typeface = Typeface.create(Typeface.SERIF, style)
            textSize = sizeSp
            color = fill
            letterSpacing = tracking / max(1f, sizeSp)
        }
        val fm = paint.fontMetrics
        val tw = paint.measureText(s)
        val th = fm.descent - fm.ascent
        val w = tw + 6f
        val h = th + 4f
        val key = "t|$s|$sizeSp|$style|$fill|${halo ?: 0}|$tracking"
        return atlas.entry(key, w, h) { c ->
            val baseline = 2f - fm.ascent
            if (halo != null) {
                val hp = Paint(paint).apply {
                    this.style = Paint.Style.STROKE
                    strokeWidth = 3f
                    strokeJoin = Paint.Join.ROUND
                    color = halo
                }
                c.drawText(s, 3f, baseline, hp)
            }
            c.drawText(s, 3f, baseline, paint)
        }
    }

    private fun drawCentered(c: Canvas, s: String, rect: RectF, size: Float, color: Int, bold: Boolean = true) {
        val p = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            typeface = Typeface.create(Typeface.SANS_SERIF, if (bold) Typeface.BOLD else Typeface.NORMAL)
            textSize = size
            this.color = color
            textAlign = Paint.Align.CENTER
        }
        val fm = p.fontMetrics
        val y = rect.centerY() - (fm.ascent + fm.descent) / 2f
        c.drawText(s, rect.centerX(), y, p)
    }

    private fun badge(s: String, diameter: Float, fill: Int, textColor: Int, stroke: Int): SpriteAtlas.Entry {
        val w = max(diameter, s.length * diameter * 0.34f + diameter * 0.55f)
        return atlas.entry("b|$s|$diameter|$fill|$stroke", w + 2f, diameter + 2f) { c ->
            val r = RectF(1f, 1f, 1f + w, 1f + diameter)
            val pf = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL; color = fill }
            val ps = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 1.2f; color = stroke }
            c.drawRoundRect(r, diameter / 2f, diameter / 2f, pf)
            c.drawRoundRect(r, diameter / 2f, diameter / 2f, ps)
            drawCentered(c, s, r, diameter * 0.66f, textColor)
        }
    }

    private fun production(n: Int, radius: Float): SpriteAtlas.Entry {
        return atlas.entry("hex|$n|$radius", radius * 2f + 2f, radius * 2f + 2f) { c ->
            val p = Path()
            for (i in 0 until 6) {
                val a = (i / 6.0 * 2.0 * PI - PI / 2.0).toFloat()
                val px = radius + 1f + cos(a) * radius
                val py = radius + 1f + sin(a) * radius
                if (i == 0) p.moveTo(px, py) else p.lineTo(px, py)
            }
            p.close()
            c.drawPath(p, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL; color = PARCHMENT })
            c.drawPath(p, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 1f; color = INK })
            drawCentered(c, "$n", RectF(1f, 1f, 1f + radius * 2f, 1f + radius * 2f), radius * 1.15f, INK)
        }
    }

    private fun capitalMark(power: String, holder: String): SpriteAtlas.Entry {
        val lost = holder != power
        return atlas.entry("cap|$power|$holder", 22f, 22f) { c ->
            c.drawCircle(11f, 11f, 9f, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL; color = PARCHMENT })
            c.drawCircle(
                11f, 11f, 9f,
                Paint(Paint.ANTI_ALIAS_FLAG).apply {
                    style = Paint.Style.STROKE
                    strokeWidth = 2.2f
                    color = powerColorInt(power)
                    if (lost) pathEffect = DashPathEffect(floatArrayOf(3f, 2f), 0f)
                },
            )
            val t = Path().apply {
                val pts = listOf(6.5f to 15.5f, 6.5f to 10f, 8.2f to 10f, 8.2f to 7.8f, 9.6f to 7.8f, 9.6f to 10f, 12.4f to 10f, 12.4f to 7.8f, 13.8f to 7.8f, 13.8f to 10f, 15.5f to 10f, 15.5f to 15.5f)
                pts.forEachIndexed { i, (x, y) -> if (i == 0) moveTo(x, y) else lineTo(x, y) }
                close()
            }
            c.drawPath(t, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL; color = powerColorInt(if (lost) holder else power) })
            c.drawPath(t, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 0.6f; color = INK })
            val f = Path().apply {
                moveTo(11f, 7.6f); lineTo(11f, 4f); lineTo(13.8f, 4f); lineTo(12.8f, 5.4f); lineTo(13.8f, 6.6f); lineTo(11f, 6.6f)
            }
            c.drawPath(f, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 0.7f; color = INK })
        }
    }

    private fun star(owner: String, radius: Float): SpriteAtlas.Entry {
        return atlas.entry("vp|$owner|$radius", radius * 2f + 4f, radius * 2f + 4f) { c ->
            val cx = radius + 2f
            val cy = radius + 2f
            c.drawCircle(cx, cy, radius, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL; color = 0xFF291F12.toInt() })
            c.drawCircle(cx, cy, radius, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 2f; color = powerColorInt(owner) })
            val s = Path()
            for (i in 0 until 10) {
                val a = (i / 10.0 * 2.0 * PI - PI / 2.0).toFloat()
                val rr = if (i % 2 == 0) radius * 0.72f else radius * 0.3f
                val px = cx + cos(a) * rr
                val py = cy + sin(a) * rr
                if (i == 0) s.moveTo(px, py) else s.lineTo(px, py)
            }
            s.close()
            c.drawPath(s, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL; color = 0xFFF2C752.toInt() })
        }
    }

    private fun facility(txt: String, hurt: Boolean): SpriteAtlas.Entry {
        val w = 20f + txt.length * 6.2f
        return atlas.entry("fac|$txt|$hurt", w + 2f, 17f) { c ->
            val r = RectF(1f, 1f, 1f + w, 16f)
            val fill = if (hurt) 0xFF8C1F1A.toInt() else 0xF2332B21.toInt()
            c.drawRoundRect(r, 4f, 4f, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL; color = fill })
            c.drawRoundRect(r, 4f, 4f, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 0.8f; color = 0xFFD6A94A.toInt() })
            val f = Path().apply {
                val pts = listOf(5f to 13f, 5f to 7f, 8.5f to 9f, 8.5f to 7f, 12f to 9f, 12f to 3.5f, 15f to 3.5f, 15f to 13f)
                pts.forEachIndexed { i, (x, y) -> if (i == 0) moveTo(x, y) else lineTo(x, y) }
                close()
            }
            c.drawPath(f, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL; color = PARCHMENT })
            drawCentered(c, txt, RectF(15f, 1f, 1f + w - 1f, 16f), 10f, PARCHMENT)
        }
    }

    private fun flag(owner: String): SpriteAtlas.Entry {
        return atlas.entry("flag|$owner", 22f, 22f) { c ->
            c.drawRect(3f, 2f, 4.4f, 20f, Paint(Paint.ANTI_ALIAS_FLAG).apply { color = INK })
            val p = Path().apply {
                moveTo(4.4f, 2.5f); lineTo(20f, 2.5f); lineTo(17f, 7.5f); lineTo(20f, 12.5f); lineTo(4.4f, 12.5f); close()
            }
            c.drawPath(p, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL; color = powerColorInt(owner) })
            c.drawPath(p, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 0.7f; color = INK })
            drawCentered(c, ABBR[owner] ?: owner, RectF(4.4f, 2.5f, 16.9f, 12.5f), 7f, if (owner == "J") INK else Color.WHITE)
        }
    }

    private fun pieceBitmap(owner: String, type: String): Bitmap? {
        val file = "${owner}_${if (type == "mobile_aa_gun") "aa_gun" else type}.png"
        if (pieceCache.containsKey(file)) return pieceCache[file]
        val bmp = runCatching {
            context.assets.open("generated/pieces/$file").use { BitmapFactory.decodeStream(it) }
        }.getOrNull()
        pieceCache[file] = bmp
        return bmp
    }

    private fun token(s: MapVM.Stack, size: Float): SpriteAtlas.Entry {
        val w = size * 1.3f
        val h = size * 1.08f
        return atlas.entry("pc|${s.owner}|${s.type}|${s.n}|${s.cargo}|${s.dmg > 0}|$size", w, h) { c ->
            val base = RectF(w * 0.08f, h * 0.6f, w * 0.92f, h * 0.94f)
            c.drawOval(base, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL; color = powerColorInt(s.owner) })
            c.drawOval(base, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 0.8f; color = 0xD9F5EBC7.toInt() })
            pieceBitmap(s.owner, s.type)?.let { img ->
                val bw = w * 0.92f
                val bh = h * 0.8f
                val k = min(bw / img.width, bh / img.height)
                val dw = img.width * k
                val dh = img.height * k
                val dst = RectF((w - dw) / 2f, h * 0.82f - dh, (w + dw) / 2f, h * 0.82f)
                c.drawBitmap(img, null, dst, Paint(Paint.FILTER_BITMAP_FLAG or Paint.ANTI_ALIAS_FLAG))
            }
            if (s.n > 1) {
                val d = max(11f, size * 0.44f)
                val txt = "${s.n}"
                val tw = max(d, txt.length * d * 0.45f + d * 0.5f)
                val r = RectF(w - tw, 0f, w, d)
                c.drawRoundRect(r, d / 2f, d / 2f, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL; color = PARCHMENT })
                c.drawRoundRect(r, d / 2f, d / 2f, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 0.8f; color = INK })
                drawCentered(c, txt, r, d * 0.72f, INK)
            }
            if (s.cargo > 0) {
                val r = RectF(0f, h - 11f, 17f, h - 1f)
                c.drawRoundRect(r, 3f, 3f, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL; color = 0xE62E2112.toInt() })
                drawCentered(c, "+${s.cargo}", r, 8f, PARCHMENT)
            }
            if (s.dmg > 0) {
                val r = RectF(w * 0.2f, h - 2.6f, w * 0.8f, h)
                c.drawRoundRect(r, 1.3f, 1.3f, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL; color = 0xFFBF291F.toInt() })
            }
        }
    }

    private fun total(owner: String, n: Int, size: Float) =
        badge("$n", size, powerColorInt(owner), if (owner == "J") INK else Color.WHITE, PARCHMENT)

    private data class Box(val x: Float, val y: Float, val w: Float, val h: Float, val own: String)
    private data class Cluster(
        val loc: String,
        val anchor: Vec2,
        var x: Float, var y: Float,
        val w: Float, val h: Float,
        val items: List<Pair<SpriteAtlas.Entry, Vec2>>,
    )

    fun build(vm: MapVM, scale: Float): OverlayResult {
        // If the atlas fills mid-pass, earlier sprites' texels were overwritten; retry in a cleared atlas,
        // then step down backing resolution (keeping dp sizes unchanged).
        atlas.restoreQuality()
        var out = OverlayResult()
        for (attempt in 0 until 4) {
            if (attempt >= 2) atlas.shrink()
            atlas.beginPass()
            out = assemble(vm, scale)
            if (!atlas.overflowed) break
        }
        return out
    }

    private fun assemble(vm: MapVM, scale: Float): OverlayResult {
        val out = OverlayResult()
        val detail = scale >= 1.05f
        val tiny = scale < 0.42f
        val occupied = vm.stacks.map { it.loc }.toHashSet()
        val facilities = vm.facilities.associateBy { it.id }
        val obstacles = mutableListOf<Box>()
        val placedLabels = mutableListOf<Box>()
        val labelSprites = mutableListOf<Int>()

        // Sea names
        if (scale >= 0.55f) {
            for (s in map.seas) {
                val e = text(s.name, min(13f, max(9f, scale * 7f)), bold = false, italic = true, fill = 0xE62E5469.toInt(), tracking = 1f)
                if (e.w > 110f * scale && scale < 1.2f) continue
                out.sprites.add(sprite(e, s.x, s.y, dy = -8f))
            }
        }

        // Region names (largest first, collision-avoided)
        for (r in map.regions.sortedByDescending { it.size }) {
            val reg = rules.regions[r.id] ?: continue
            val px = min(15f, r.size * 1.9f / (reg.name.length * 0.55f) * scale)
            if (px < 8.2f) continue
            val e = text(reg.name, round(px * 2f) / 2f, bold = true, italic = false, fill = INK, halo = 0xD9F5EBC7.toInt())
            val cx = r.x * scale
            val cy = r.y * scale
            val box = Box(cx - e.w / 2f, cy - 13f - e.h, e.w, e.h, r.id)
            if (placedLabels.any { overlap(box, it, 0f, scale) }) continue
            placedLabels.add(box)
            labelSprites.add(out.sprites.size)
            out.sprites.add(sprite(e, r.x, r.y, dy = -13f - e.h / 2f))
        }
        obstacles.addAll(placedLabels)

        // Production hexes, VP stars, facilities, capitals, unoccupied flags
        for (r in map.regions) {
            val reg = rules.regions[r.id] ?: continue
            val owner = vm.owners[r.id] ?: "N"
            val rb = if (scale < 0.8f) 6f else 8.5f
            val row = mutableListOf<SpriteAtlas.Entry>()
            if (scale >= 0.6f && reg.income > 0) row.add(production(reg.income, rb))
            if (reg.vp > 0) row.add(star(owner, if (tiny) 5f else rb))
            val fac = facilities[r.id]
            if (fac != null && scale >= 0.6f) {
                row.add(facility(if (fac.damage > 0) "${fac.capacity}/${fac.max}" else "${fac.max}", fac.damage > 0))
            }
            var x = -row.sumOf { it.w.toDouble() }.toFloat() / 2f
            val rowStart = x
            for (e in row) {
                out.sprites.add(sprite(e, r.x, r.y, dx = x + e.w / 2f, dy = 2f))
                x += e.w
            }
            if (row.isNotEmpty()) {
                obstacles.add(Box(r.x * scale + rowStart, r.y * scale - 8f, x - rowStart, 18f, r.id))
            }
            if (scale >= 0.6f) {
                val cap = rules.capitals.firstOrNull { it.region == r.id }
                if (cap != null) out.sprites.add(sprite(capitalMark(cap.id, owner), r.x, r.y, dx = -17f, dy = -15f))
            }
            if (owner != "N" && r.id !in occupied && scale >= 0.6f) {
                out.sprites.add(sprite(flag(owner), r.x, r.y, dy = if (row.isEmpty()) 8f else 21f))
            }
        }

        // Unit clusters
        val byLoc = vm.stacks.groupBy { it.loc }
        val pieceSize = min(34f, max(21f, 17f + scale * 5f))
        fun makeCluster(loc: String, anchor: Vec2, entries: List<SpriteAtlas.Entry>, cols: Int, overlapX: Float): Cluster {
            val items = mutableListOf<Pair<SpriteAtlas.Entry, Vec2>>()
            val rows = (entries.size + cols - 1) / cols
            var y = 0f
            var width = 0f
            for (rowIdx in 0 until rows) {
                val slice = entries.subList(rowIdx * cols, min(entries.size, (rowIdx + 1) * cols))
                val rw = slice.sumOf { (it.w - overlapX).toDouble() }.toFloat() + overlapX
                var x = -rw / 2f
                for (e in slice) {
                    items.add(e to Vec2(x, y))
                    x += e.w - overlapX
                }
                y += (slice.firstOrNull()?.h ?: 0f) + 1f
                width = max(width, rw)
            }
            return Cluster(loc, anchor, anchor.x * scale - width / 2f, anchor.y * scale + (if (detail) 14f else 10f), width, y, items)
        }

        val clusters = mutableListOf<Pair<Cluster, Cluster?>>()
        for (loc in byLoc.keys.sorted()) {
            val anchor = map.anchor(loc) ?: continue
            val stacks = byLoc[loc].orEmpty().sortedWith(compareBy<MapVM.Stack>({ it.owner }, { UNIT_ORDER.indexOf(it.type).let { idx -> if (idx < 0) 99 else idx } }))
            val totals = LinkedHashMap<String, Int>()
            for (s in stacks) totals[s.owner] = (totals[s.owner] ?: 0) + s.n
            val pills = totals.entries.sortedBy { it.key }.map { (owner, count) -> total(owner, count, if (tiny) 12f else 17f) }
            val compact = makeCluster(loc, anchor, pills, cols = 3, overlapX = if (tiny) 2f else 0f)
            if (detail) {
                val pieces = stacks.map { token(it, pieceSize) }
                clusters.add(makeCluster(loc, anchor, pieces, cols = if (pieces.size > 6) 4 else 3, overlapX = 4f) to compact)
            } else {
                clusters.add(compact to null)
            }
        }
        clusters.sortByDescending { it.first.w * it.first.h }

        val taken = mutableListOf<Box>()
        fun hits(x: Float, y: Float, c: Cluster): Boolean {
            val b = Box(x, y, c.w, c.h, c.loc)
            return obstacles.any { it.own != c.loc && overlap(b, it, 1f, scale) } ||
                taken.any { overlap(b, it, if (detail) 3f else 1f, scale) }
        }
        for ((first, alt) in clusters) {
            var c = first
            if (alt != null && hits(c.x, c.y, c)) c = alt
            if (hits(c.x, c.y, c)) {
                search@ for (ring in 1..2) {
                    for (a in 0 until 16) {
                        val ang = (a / 16.0 * 2.0 * PI + PI / 2.0).toFloat()
                        val nx = c.x + cos(ang) * (c.w * 0.5f + ring * 12f)
                        val ny = c.y + sin(ang) * (c.h * 0.5f + ring * 10f)
                        if (!hits(nx, ny, c)) {
                            c.x = nx
                            c.y = ny
                            break@search
                        }
                    }
                }
            }
            taken.add(Box(c.x, c.y, c.w, c.h, c.loc))
            val ox = c.x + c.w / 2f - c.anchor.x * scale
            val oy = c.y - c.anchor.y * scale
            for ((e, p) in c.items) {
                out.sprites.add(SpriteInstance(c.anchor.x, c.anchor.y, ox + p.x, oy + p.y, e.w, e.h, e.u0, e.v0, e.u1, e.v1))
            }
            out.hits.add(HitCluster(c.loc, c.anchor.x, c.anchor.y, ox - c.w / 2f, oy, ox + c.w / 2f, oy + c.h))
        }

        // Drop region names covered by zoomed-out armies
        if (scale < 1.05f) {
            val toRemove = mutableListOf<Int>()
            for (i in placedLabels.indices) {
                if (taken.any { overlap(placedLabels[i], it, -3f, scale) }) toRemove.add(labelSprites[i])
            }
            for (idx in toRemove.asReversed()) out.sprites.removeAt(idx)
        }

        // Canals & mountain barriers
        if (scale >= 0.55f) {
            for (canal in map.canals) {
                val st = vm.canals.firstOrNull { it.id == canal.id }
                val open = st?.open == true
                val stroke = if (st != null && open) powerColorInt(st.owner) else Color.GRAY
                val e = badge(if (open) "⇋" else "✕", 15f, PARCHMENT, INK, stroke)
                out.sprites.add(sprite(e, canal.x, canal.y))
            }
        }
        if (vm.barriersOn) {
            val peak = atlas.entry("peak", 14f, 11f) { c ->
                val p = Path().apply {
                    moveTo(1f, 9f); lineTo(5f, 2f); lineTo(7.5f, 5.5f); lineTo(9.5f, 3f); lineTo(13f, 9f); close()
                }
                c.drawPath(p, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.FILL; color = 0xFF8C734D.toInt() })
                c.drawPath(p, Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE; strokeWidth = 0.7f; color = INK })
            }
            for (b in map.barriers) {
                var last: Vec2? = null
                for (m in b.marks) {
                    val p = Vec2(m[0], m[1])
                    if (last != null && hypot(last.x - p.x, last.y - p.y) * scale < 13f) continue
                    last = p
                    out.sprites.add(sprite(peak, p.x, p.y))
                }
            }
        }

        arrows(vm, scale, out)

        for (id in vm.warn) {
            map.anchor(id)?.let { a ->
                out.sprites.add(sprite(badge("✈!", 17f, 0xFFBF291F.toInt(), Color.WHITE, Color.WHITE), a.x, a.y, dx = -14f, dy = -14f))
            }
        }
        for ((id, cost) in vm.costs.entries.sortedBy { it.key }) {
            map.anchor(id)?.let { a ->
                out.sprites.add(sprite(badge("$cost", 15f, 0xFFD98A12.toInt(), Color.WHITE, PARCHMENT), a.x, a.y, dx = 14f, dy = -14f))
            }
        }

        // Cartouche
        val title = text("THE IRON TIDE", min(34f, max(8f, scale * 19f)), bold = true, italic = false, fill = INK, tracking = 2f)
        out.sprites.add(sprite(title, map.w - 190f, map.h - 52f, alpha = 0.8f))
        return out
    }

    private fun overlap(a: Box, other: Box, pad: Float, scale: Float): Boolean {
        val width = map.w * scale
        val bx = other.x - round((other.x + other.w / 2f - a.x - a.w / 2f) / width) * width
        return a.x - pad < bx + other.w && a.x + a.w + pad > bx && a.y - pad < other.y + other.h && a.y + a.h + pad > other.y
    }

    private fun arrows(vm: MapVM, scale: Float, out: OverlayResult) {
        vm.arrows.forEachIndexed { i, a ->
            val p = map.anchor(a.from) ?: return@forEachIndexed
            val rawQ = map.anchor(a.to) ?: return@forEachIndexed
            val qx = map.nearest(rawQ.x, p.x)
            val qy = rawQ.y
            val styleKey = if (a.plan) "plan" else ownerKey(a.color)
            val style = arrowStyle[styleKey] ?: return@forEachIndexed
            val dx = qx - p.x
            val dy = qy - p.y
            val len = max(hypot(dx, dy), 1f)
            val off = (if (len * scale < 90f) max(42f, min(140f, 60f / scale)) else min(60f, len * 0.22f)) * (if (i % 2 == 0) 1f else -1f)
            val cx = (p.x + qx) / 2f + (-dy / len) * off
            val cy = (p.y + qy) / 2f + (dx / len) * off
            val trim = min(0.3f, 12f / (len * scale))
            val endX = qx - dx * trim
            val endY = qy - dy * trim

            fun at(t: Float): Vec2 {
                val u = 1f - t
                return Vec2(u * u * p.x + 2f * u * t * cx + t * t * endX, u * u * p.y + 2f * u * t * cy + t * t * endY)
            }

            var prev = p
            var dist = 0f
            val segs = mutableListOf<LineSegment>()
            for (k in 1..24) {
                val n = at(k / 24f)
                segs.add(LineSegment(prev.x, prev.y, n.x, n.y, dist, style))
                dist += hypot(n.x - prev.x, n.y - prev.y)
                prev = n
            }
            val p92 = at(0.92f)
            val ddx = endX - p92.x
            val ddy = endY - p92.y
            val dlen = max(hypot(ddx, ddy), 1e-4f)
            val dirX = ddx / dlen
            val dirY = ddy / dlen
            val head = 10f / scale
            for (sign in listOf(-1f, 1f)) {
                val nx = -dirY * sign
                val ny = dirX * sign
                segs.add(LineSegment(endX, endY, endX - dirX * head + nx * head * 0.55f, endY - dirY * head + ny * head * 0.55f, 0f, style))
            }
            arrowStyle["casing"]?.let { cStyle ->
                for (sg in segs) out.casings.add(sg.copy(dist = 0f, style = cStyle))
            }
            out.arrows.addAll(segs)
            val midX = 0.25f * p.x + 0.5f * cx + 0.25f * qx
            val midY = 0.25f * p.y + 0.5f * cy + 0.25f * qy
            out.sprites.add(sprite(badge("${a.n}", if (a.cargo == null) 15f else 19f, PARCHMENT, INK, INK), midX, midY))
            if (a.cargo != null) {
                out.badges.add(CargoBadge(midX, midY, a.owner ?: ownerKey(a.color), a.from, a.to, a.cargo, a.aboard ?: emptyMap()))
            }
        }
    }

    private fun ownerKey(color: String): String = rules.powers.firstOrNull { it.color.equals(color, ignoreCase = true) }?.id ?: "plan"

    companion object {
        private const val INK = 0xFF2E2112.toInt()
        private const val PARCHMENT = 0xFFF5EBC7.toInt()
        private val UNIT_ORDER = listOf("infantry", "artillery", "tank", "aa_gun", "mobile_aa_gun", "fighter", "bomber", "submarine", "destroyer", "cruiser", "carrier", "battleship", "transport")
        private val ABBR = mapOf("J" to "JP", "B" to "UK", "G" to "DE", "A" to "US", "R" to "SU")
    }
}
