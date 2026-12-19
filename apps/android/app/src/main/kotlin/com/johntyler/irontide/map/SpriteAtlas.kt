package com.johntyler.irontide.map

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.opengl.GLES30
import android.opengl.GLUtils
import kotlin.math.ceil
import kotlin.math.max
import kotlin.math.min

/**
 * Dynamic OpenGL texture atlas for map labels, markers, and unit icons.
 * Uses a 4096×4096 texture (clamped to `GL_MAX_TEXTURE_SIZE`) and steps down backing resolution
 * via `shrink()` / `restoreQuality()` if a dense layout overflows.
 */
class SpriteAtlas(initialScale: Float = 2f) {
    data class Entry(
        val u0: Float,
        val v0: Float,
        val u1: Float,
        val v1: Float,
        val w: Float,
        val h: Float,
    )

    var side: Int = 4096
        private set
    var textureId: Int = 0
        private set
    var displayScale: Float = initialScale
        private set
    var quality: Float = 1f
        private set
    var overflowed: Boolean = false
        private set

    private val cache = HashMap<String, Entry>()
    private var cursorX = 1
    private var cursorY = 1
    private var rowHeight = 0

    /** Allocates a new GL texture for the current EGL context and resets packing state. */
    fun recreateGlTexture() {
        textureId = 0
        cache.clear()
        cursorX = 1
        cursorY = 1
        rowHeight = 0
        quality = 1f
        overflowed = false

        val maxTex = IntArray(1)
        GLES30.glGetIntegerv(GLES30.GL_MAX_TEXTURE_SIZE, maxTex, 0)
        side = if (maxTex[0] >= 4096) 4096 else max(2048, maxTex[0])

        val ids = IntArray(1)
        GLES30.glGenTextures(1, ids, 0)
        textureId = ids[0]
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, textureId)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MIN_FILTER, GLES30.GL_LINEAR)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MAG_FILTER, GLES30.GL_LINEAR)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_S, GLES30.GL_CLAMP_TO_EDGE)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_T, GLES30.GL_CLAMP_TO_EDGE)
        GLES30.glTexImage2D(
            GLES30.GL_TEXTURE_2D,
            0,
            GLES30.GL_RGBA,
            side,
            side,
            0,
            GLES30.GL_RGBA,
            GLES30.GL_UNSIGNED_BYTE,
            null,
        )
    }

    fun reset(newScale: Float? = null) {
        if (newScale != null) {
            displayScale = newScale
            quality = 1f
        }
        cache.clear()
        cursorX = 1
        cursorY = 1
        rowHeight = 0
    }

    /** Clear the atlas and draw at a lower backing resolution (sprites keep their dp size). */
    fun shrink() {
        reset()
        quality = max(0.4f, quality * 0.7f)
    }

    /** Return to full backing resolution so a fallback for one dense frame does not leave later frames soft. */
    fun restoreQuality() {
        if (quality >= 1f) return
        reset()
        quality = 1f
    }

    fun beginPass() {
        overflowed = false
    }

    fun entry(key: String, widthDp: Float, heightDp: Float, draw: (Canvas) -> Unit): Entry {
        cache[key]?.let { return it }
        val ds = displayScale * quality
        val limit = (side - 4).toFloat()
        val fit = min(1f, min(limit / max(widthDp * ds, 1f), limit / max(heightDp * ds, 1f)))
        val sw = if (fit < 1f) widthDp * fit else widthDp
        val sh = if (fit < 1f) heightDp * fit else heightDp
        val pw = max(1, ceil(sw * ds).toInt())
        val ph = max(1, ceil(sh * ds).toInt())

        if (cursorX + pw + 1 > side) {
            cursorX = 1
            cursorY += rowHeight + 1
            rowHeight = 0
        }
        if (cursorY + ph + 1 > side) {
            cache.clear()
            cursorX = 1
            cursorY = 1
            rowHeight = 0
            overflowed = true
        }

        val bmp = Bitmap.createBitmap(pw, ph, Bitmap.Config.ARGB_8888)
        bmp.isPremultiplied = true
        bmp.eraseColor(Color.TRANSPARENT)
        val canvas = Canvas(bmp)
        canvas.scale(ds * fit, ds * fit)
        draw(canvas)

        if (textureId != 0) {
            GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, textureId)
            GLUtils.texSubImage2D(GLES30.GL_TEXTURE_2D, 0, cursorX, cursorY, bmp)
        }
        bmp.recycle()

        val s = side.toFloat()
        val e = Entry(
            u0 = cursorX / s,
            v0 = cursorY / s,
            u1 = (cursorX + pw) / s,
            v1 = (cursorY + ph) / s,
            w = pw / ds,
            h = ph / ds,
        )
        cache[key] = e
        cursorX += pw + 1
        rowHeight = max(rowHeight, ph)
        return e
    }
}
