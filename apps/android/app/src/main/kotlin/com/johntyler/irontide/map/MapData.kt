package com.johntyler.irontide.map

import android.content.Context
import com.johntyler.irontide.engine.EngineJson
import kotlinx.serialization.Serializable
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.round

data class Vec2(val x: Float, val y: Float)

/** Where the map is on screen: `screen = map * scale + offset`, in dp/points. */
data class Camera(
    val scale: Float = 0f,
    val offsetX: Float = 0f,
    val offsetY: Float = 0f,
) {
    fun wrapped(world: Float): Camera {
        val width = world * scale
        if (width <= 0f) return this
        var ox = offsetX % width
        if (ox > 0f) ox -= width
        return copy(offsetX = ox)
    }

    /** X offsets (in points) of visible copies of the wrapping world within `margin` of `viewWidth`. */
    fun copies(world: Float, viewWidth: Float, margin: Float): List<Float> {
        val width = world * scale
        if (width <= 0f) return emptyList()
        val first = floor((-margin - offsetX) / width).toInt()
        val last = floor((viewWidth + margin - offsetX) / width).toInt()
        val end = max(first, last)
        return (first..end).map { offsetX + it * width }
    }
}

@Serializable
data class MapData(
    val w: Float,
    val h: Float,
    val regions: List<Region>,
    val seas: List<Sea>,
    val barriers: List<Barrier> = emptyList(),
    val canals: List<Canal> = emptyList(),
    val wild: Shape,
    val lakes: Shape,
    val rivers: List<List<Float>> = emptyList(),
    val graticule: List<List<Float>> = emptyList(),
) {
    @Serializable data class Shape(val rings: List<List<Float>>, val tris: List<Float>)
    @Serializable data class Region(val id: String, val x: Float, val y: Float, val size: Float, val rings: List<List<Float>>, val tris: List<Float>)
    @Serializable data class Sea(val id: String, val name: String, val x: Float, val y: Float, val rings: List<List<Float>>, val tris: List<Float>)
    @Serializable data class Barrier(val a: String, val b: String, val name: String, val lines: List<List<Float>>, val marks: List<List<Float>>)
    @Serializable data class Canal(val id: String, val name: String, val x: Float, val y: Float)

    private val anchorMap: Map<String, Vec2> by lazy {
        buildMap {
            for (r in regions) put(r.id, Vec2(r.x, r.y))
            for (s in seas) put(s.id, Vec2(s.x, s.y))
        }
    }

    fun anchor(id: String): Vec2? = anchorMap[id]

    /** The copy of `x` closest to `reference` on the wrapping cylindrical world. */
    fun nearest(x: Float, to: Float): Float = x - round((x - to) / w) * w

    /** Which territory or sea zone lies under `point`. `slop` keeps tiny islands tappable. */
    fun location(point: Vec2, slop: Float): String? {
        val px = point.x - floor(point.x / w) * w
        val py = point.y
        for (r in regions) {
            if (r.size < 9f) {
                val dx = nearest(r.x, px) - px
                val dy = r.y - py
                if (hypot(dx, dy) < max(slop, r.size)) return r.id
            }
        }
        for (r in regions) {
            if (contains(px, py, r.rings)) return r.id
        }
        if (contains(px, py, wild.rings)) return null
        return seas.firstOrNull { contains(px, py, it.rings) }?.id
    }

    companion object {
        @Volatile
        private var cached: MapData? = null

        fun load(context: Context): MapData =
            cached ?: synchronized(this) {
                cached ?: context.assets.open("generated/map.json").bufferedReader().use {
                    EngineJson.decodeFromString<MapData>(it.readText())
                }.also { cached = it }
            }

        fun contains(px: Float, py: Float, rings: List<List<Float>>): Boolean {
            var inside = false
            for (r in rings) {
                val n = r.size / 2
                var j = n - 1
                for (i in 0 until n) {
                    val xi = r[i * 2]
                    val yi = r[i * 2 + 1]
                    val xj = r[j * 2]
                    val yj = r[j * 2 + 1]
                    if ((yi > py) != (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) {
                        inside = !inside
                    }
                    j = i
                }
            }
            return inside
        }
    }
}
