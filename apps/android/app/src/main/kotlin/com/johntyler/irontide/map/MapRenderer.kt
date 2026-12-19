package com.johntyler.irontide.map

import android.content.Context
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.Paint
import android.graphics.Path
import android.opengl.GLES30
import android.opengl.GLSurfaceView
import android.opengl.GLUtils
import com.johntyler.irontide.engine.MapVM
import com.johntyler.irontide.engine.Rules
import com.johntyler.irontide.ui.theme.Tokens
import java.nio.ByteBuffer
import java.nio.ByteOrder
import java.nio.FloatBuffer
import java.util.concurrent.atomic.AtomicBoolean
import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.opengles.GL10
import kotlin.math.abs
import kotlin.math.hypot

/**
 * OpenGL ES 3.0 world map renderer. Static map geometry is uploaded once per EGL context;
 * game updates refresh style textures and dynamic sprite/arrow buffers on the GL thread.
 */
class MapRenderer(
    private val context: Context,
    val map: MapData,
    private val rules: Rules,
) : GLSurfaceView.Renderer {

    private data class GlMesh(val vbo: Int, val count: Int)
    private data class FillStyleData(
        var br: Float = 0f, var bg: Float = 0f, var bb: Float = 0f, var ba: Float = 0f,
        var tr: Float = 0f, var tg: Float = 0f, var tb: Float = 0f, var ta: Float = 0f,
        var wr: Float = 0f, var wg: Float = 0f, var wb: Float = 0f, var wa: Float = 0f,
    )
    private data class LineStyleData(
        var r: Float = 0f, var g: Float = 0f, var b: Float = 0f, var a: Float = 0f,
        var width: Float = 0f, var dash: Float = 0f, var gap: Float = 0f, var layer: Float = 0f,
    )

    private data class QuadLocs(val viewport: Int, val offset: Int, val scale: Int, val world: Int, val tex: Int)
    private data class FillLocs(val viewport: Int, val offset: Int, val scale: Int, val shift: Int, val world: Int, val reliefAmt: Int, val relief: Int, val styles: Int)
    private data class LineLocs(val viewport: Int, val offset: Int, val scale: Int, val pixel: Int, val layer: Int, val lineStyles: Int)
    private data class SpriteLocs(val viewport: Int, val offset: Int, val scale: Int, val pixel: Int, val atlas: Int)

    private val regionCount = map.regions.size
    private val seaCount = map.seas.size
    // Owned exclusively by the GL thread after init
    private val fillStyles = Array(regionCount + seaCount + 3) { FillStyleData() }
    private val lineStyles = Array(regionCount + seaCount + 7 + rules.powers.size) { LineStyleData() }
    private val arrowStyle = HashMap<String, Int>()

    private var fillProg = 0
    private var lineProg = 0
    private var spriteProg = 0
    private var oceanProg = 0
    private var shallowsProg = 0
    private var paperProg = 0

    private lateinit var oceanLocs: QuadLocs
    private lateinit var shallowsLocs: QuadLocs
    private lateinit var paperLocs: QuadLocs
    private lateinit var fillLocs: FillLocs
    private lateinit var lineLocs: LineLocs
    private lateinit var spriteLocs: SpriteLocs

    private var fillStyleTex = 0
    private var shadowStyleTex = 0
    private var lineStyleTex = 0
    private var reliefTex = 0
    private var shallowsTex = 0

    private lateinit var regionFill: GlMesh
    private lateinit var wildFill: GlMesh
    private lateinit var seaFill: GlMesh
    private lateinit var lakeFill: GlMesh
    private lateinit var regionShadow: GlMesh
    private lateinit var wildShadow: GlMesh
    private lateinit var regionBorders: GlMesh
    private lateinit var seaBorders: GlMesh
    private lateinit var coast: GlMesh
    private lateinit var rivers: GlMesh
    private lateinit var graticule: GlMesh
    private lateinit var barriers: GlMesh

    private var spriteVbo = 0
    private var spriteCount = 0
    private var arrowVbo = 0
    private var arrowCount = 0

    private val atlas = SpriteAtlas(2f)
    private val overlay = MapOverlay(context, map, rules, atlas, arrowStyle)

    @Volatile var camera = Camera()
    @Volatile var viewWidthDp = 1f
    @Volatile var viewHeightDp = 1f
    @Volatile var displayScale = 2f
    @Volatile var hits: List<HitCluster> = emptyList()
        private set
    @Volatile var badges: List<CargoBadge> = emptyList()
        private set

    // Cross-thread handoff: Main thread writes `pendingVm`; GL thread applies it in `onDrawFrame`.
    @Volatile private var pendingVm: MapVM? = null
    private var appliedVm: MapVM? = null
    @Volatile private var overlayScale = 0f
    private val stylesDirty = AtomicBoolean(true)
    private val overlayDirty = AtomicBoolean(true)
    @Volatile private var pendingResetScale: Float? = null

    private var glReady = false

    init {
        initStaticStyles()
    }

    fun updateVm(vm: MapVM) {
        if (vm == pendingVm) return
        pendingVm = vm
        stylesDirty.set(true)
        overlayDirty.set(true)
    }

    fun markOverlayDirtyIfZoomed(tolerance: Float = 1.14f) {
        val sc = camera.scale
        if (sc <= 0f) return
        val prev = overlayScale
        if (prev == 0f || sc / prev > tolerance || prev / sc > tolerance) {
            overlayDirty.set(true)
        }
    }

    fun setDensity(density: Float) {
        if (density != displayScale && density > 0f) {
            displayScale = density
            pendingResetScale = density
            overlayDirty.set(true)
        }
    }

    private fun rgb(hex: String, alpha: Float = 1f): FloatArray {
        val c = runCatching { Color.parseColor(hex) }.getOrDefault(0xFF9A8F6C.toInt())
        return floatArrayOf(Color.red(c) / 255f, Color.green(c) / 255f, Color.blue(c) / 255f, alpha)
    }

    private fun initStaticStyles() {
        for (i in map.regions.indices) {
            val t = rules.regions[map.regions[i].id]?.terrain ?: "plains"
            val c = rgb(TERRAIN_HEX[t] ?: "#dcd0ae")
            fillStyles[i].apply { br = c[0]; bg = c[1]; bb = c[2]; ba = c[3] }
        }
        val wildC = rgb("#cbc2a3")
        fillStyles[regionCount + seaCount].apply { br = wildC[0]; bg = wildC[1]; bb = wildC[2]; ba = wildC[3] }
        val lakeC = rgb("#a3c1c8")
        fillStyles[regionCount + seaCount + 1].apply { br = lakeC[0]; bg = lakeC[1]; bb = lakeC[2]; ba = lakeC[3] }
        val shadowC = rgb("#12303c", 0.28f)
        fillStyles[regionCount + seaCount + 2].apply { br = shadowC[0]; bg = shadowC[1]; bb = shadowC[2]; ba = shadowC[3] }

        val e = regionCount + seaCount
        fun setLine(idx: Int, hex: String, alpha: Float, width: Float, dash: Float = 0f, gap: Float = 0f, layer: Float = 0f) {
            val c = rgb(hex, alpha)
            lineStyles[idx] = LineStyleData(c[0], c[1], c[2], c[3], width, dash, gap, layer)
        }
        setLine(e, "#8b7a58", 1f, 0.6f)
        setLine(e + 1, "#7fa3ad", 1f, 0.8f)
        setLine(e + 2, "#ffffff", 0.3f, 0.6f)
        setLine(e + 3, "#7d9ea6", 1f, 0.6f)
        setLine(e + 4, "#6b5636", 1f, 2.4f, 7f, 3f)
        rules.powers.forEachIndexed { idx, p ->
            setLine(e + 5 + idx, p.color, 1f, Tokens.arrowWidth)
            arrowStyle[p.id] = e + 5 + idx
        }
        val planIdx = e + 5 + rules.powers.size
        val casingIdx = planIdx + 1
        setLine(planIdx, "#e0951e", 1f, Tokens.arrowWidth, 9f, 6f)
        setLine(casingIdx, Tokens.arrowCasing, Tokens.arrowCasingAlpha, Tokens.arrowCasingWidth)
        arrowStyle["plan"] = planIdx
        arrowStyle["casing"] = casingIdx
        restyle(null)
    }

    /** Called only on the GL thread (or during constructor). */
    private fun restyle(vm: MapVM?) {
        val targets = vm?.targets?.toHashSet() ?: emptySet()
        val sources = vm?.sources?.toHashSet() ?: emptySet()
        val battles = vm?.battles?.toHashSet() ?: emptySet()
        val selected = vm?.selected
        val frozen = vm?.frozen ?: false

        fun line(hex: String, alpha: Float, width: Float, dash: Float = 0f, gap: Float = 0f, layer: Float = 0f): LineStyleData {
            val c = rgb(hex, alpha)
            return LineStyleData(c[0], c[1], c[2], c[3], width, dash, gap, layer)
        }

        for (i in map.regions.indices) {
            val id = map.regions[i].id
            val owner = vm?.owners?.get(id) ?: "N"
            val pColor = rules.powers.firstOrNull { it.id == owner }?.color
            val st = fillStyles[i]
            if (pColor != null) {
                val tc = rgb(pColor, 0.4f)
                st.tr = tc[0]; st.tg = tc[1]; st.tb = tc[2]; st.ta = tc[3]
            } else {
                st.tr = 0f; st.tg = 0f; st.tb = 0f; st.ta = 0f
            }
            var ls = if (pColor != null) line(pColor, 0.95f, 1.4f) else line("#5d4e33", 0.75f, 0.8f, 4f, 3f)
            var wash = floatArrayOf(0f, 0f, 0f, 0f)
            if (id in targets) { ls = line("#d98a12", 1f, 3.4f, 8f, 4f, 1f); wash = rgb("#ffd36b", 0.28f) }
            if (id in sources) { ls = line("#1f9c58", 1f, 3.2f, layer = 1f) }
            if (id in battles) { ls = line("#c0392b", 1f, 3.4f, layer = 1f); wash = rgb("#c0392b", 0.18f) }
            if (id == selected) { ls = line("#ffffff", 1f, 3.2f, layer = 1f); wash = rgb("#ffffff", 0.22f) }
            st.wr = wash[0]; st.wg = wash[1]; st.wb = wash[2]; st.wa = wash[3]
            lineStyles[i] = ls
        }
        for (i in map.seas.indices) {
            val id = map.seas[i].id
            val ice = frozen && id in ARCTIC_ZONES
            var ls = line("#4d7a8a", 0.75f, 0.8f, 2f, 5f)
            var wash = if (ice) rgb("#ebf4fa", 0.8f) else floatArrayOf(0f, 0f, 0f, 0f)
            if (id in targets) { ls = line("#b9791a", 1f, 2.4f, 6f, 4f, 1f); wash = rgb("#ffd36b", 0.34f) }
            if (id in sources) { ls = line("#1f9c58", 1f, 2.4f, layer = 1f) }
            if (id in battles) { ls = line("#c0392b", 1f, 2.8f, layer = 1f); wash = rgb("#c0392b", 0.16f) }
            if (id == selected) { ls = line("#ffffff", 1f, 2.2f, layer = 1f); wash = rgb("#ffffff", 0.28f) }
            fillStyles[regionCount + i].apply { br = wash[0]; bg = wash[1]; bb = wash[2]; ba = wash[3] }
            lineStyles[regionCount + i] = ls
        }
    }

    private fun quadLocs(prog: Int) = QuadLocs(
        viewport = GLES30.glGetUniformLocation(prog, "uViewport"),
        offset = GLES30.glGetUniformLocation(prog, "uOffset"),
        scale = GLES30.glGetUniformLocation(prog, "uScale"),
        world = GLES30.glGetUniformLocation(prog, "uWorld"),
        tex = GLES30.glGetUniformLocation(prog, "uTex"),
    )

    override fun onSurfaceCreated(gl: GL10?, config: EGLConfig?) {
        // Clear VBO handles from any previous EGL context before generating new buffers.
        spriteVbo = 0
        spriteCount = 0
        arrowVbo = 0
        arrowCount = 0
        overlayScale = 0f

        fillProg = MapShaders.compileProgram(MapShaders.FILL_VERT, MapShaders.FILL_FRAG)
        lineProg = MapShaders.compileProgram(MapShaders.LINE_VERT, MapShaders.LINE_FRAG)
        spriteProg = MapShaders.compileProgram(MapShaders.SPRITE_VERT, MapShaders.SPRITE_FRAG)
        oceanProg = MapShaders.compileProgram(MapShaders.QUAD_VERT, MapShaders.OCEAN_FRAG)
        shallowsProg = MapShaders.compileProgram(MapShaders.QUAD_VERT, MapShaders.SHALLOWS_FRAG)
        paperProg = MapShaders.compileProgram(MapShaders.QUAD_VERT, MapShaders.PAPER_FRAG)

        oceanLocs = quadLocs(oceanProg)
        shallowsLocs = quadLocs(shallowsProg)
        paperLocs = quadLocs(paperProg)
        fillLocs = FillLocs(
            viewport = GLES30.glGetUniformLocation(fillProg, "uViewport"),
            offset = GLES30.glGetUniformLocation(fillProg, "uOffset"),
            scale = GLES30.glGetUniformLocation(fillProg, "uScale"),
            shift = GLES30.glGetUniformLocation(fillProg, "uShift"),
            world = GLES30.glGetUniformLocation(fillProg, "uWorld"),
            reliefAmt = GLES30.glGetUniformLocation(fillProg, "uReliefAmount"),
            relief = GLES30.glGetUniformLocation(fillProg, "uRelief"),
            styles = GLES30.glGetUniformLocation(fillProg, "uStyles"),
        )
        lineLocs = LineLocs(
            viewport = GLES30.glGetUniformLocation(lineProg, "uViewport"),
            offset = GLES30.glGetUniformLocation(lineProg, "uOffset"),
            scale = GLES30.glGetUniformLocation(lineProg, "uScale"),
            pixel = GLES30.glGetUniformLocation(lineProg, "uPixel"),
            layer = GLES30.glGetUniformLocation(lineProg, "uLayer"),
            lineStyles = GLES30.glGetUniformLocation(lineProg, "uLineStyles"),
        )
        spriteLocs = SpriteLocs(
            viewport = GLES30.glGetUniformLocation(spriteProg, "uViewport"),
            offset = GLES30.glGetUniformLocation(spriteProg, "uOffset"),
            scale = GLES30.glGetUniformLocation(spriteProg, "uScale"),
            pixel = GLES30.glGetUniformLocation(spriteProg, "uPixel"),
            atlas = GLES30.glGetUniformLocation(spriteProg, "uAtlas"),
        )

        atlas.recreateGlTexture()
        atlas.reset(displayScale)
        buildGeometry()
        createStyleTextures()
        loadReliefAndShallows()
        glReady = true
        appliedVm = null
        stylesDirty.set(true)
        overlayDirty.set(true)
    }

    override fun onSurfaceChanged(gl: GL10?, width: Int, height: Int) {
        GLES30.glViewport(0, 0, width, height)
    }

    override fun onDrawFrame(gl: GL10?) {
        if (!glReady) return
        val cam = camera
        if (cam.scale <= 0f || viewWidthDp <= 0f || viewHeightDp <= 0f) return

        val vm = pendingVm
        if (vm !== appliedVm) {
            appliedVm = vm
            restyle(vm)
            stylesDirty.set(true)
            overlayDirty.set(true)
        }
        pendingResetScale?.let {
            atlas.reset(it)
            pendingResetScale = null
            overlayDirty.set(true)
        }
        if (stylesDirty.getAndSet(false)) {
            uploadStyleTextures()
        }
        if (overlayDirty.getAndSet(false)) {
            rebuildOverlayGl(vm, cam.scale)
        }

        GLES30.glDisable(GLES30.GL_DEPTH_TEST)
        GLES30.glEnable(GLES30.GL_BLEND)
        GLES30.glBlendFunc(GLES30.GL_ONE, GLES30.GL_ONE_MINUS_SRC_ALPHA)

        val ground = cam.copies(map.w, viewWidthDp, 16f)
        val markers = cam.copies(map.w, viewWidthDp, 240f)
        val reach = cam.copies(map.w, viewWidthDp, map.w * cam.scale / 2f)

        // 1. Ocean gradient
        GLES30.glDisable(GLES30.GL_BLEND)
        drawQuad(oceanProg, oceanLocs, cam, 0)
        GLES30.glEnable(GLES30.GL_BLEND)

        // 2. Graticule
        drawLines(graticule, cam, 0f, ground)

        // 3. Coastal shallows
        drawQuad(shallowsProg, shallowsLocs, cam, shallowsTex)

        // 4. Land drop shadow
        drawFill(regionShadow, cam, ground, reliefAmt = 0f, shiftX = 1.2f, shiftY = 2f, styleTex = shadowStyleTex)
        drawFill(wildShadow, cam, ground, reliefAmt = 0f, shiftX = 1.2f, shiftY = 2f, styleTex = shadowStyleTex)

        // 5. Sea wash & borders (layer 0)
        drawFill(seaFill, cam, ground, reliefAmt = 0f)
        drawLines(seaBorders, cam, 0f, ground)

        // 6. Land fills with hillshade relief & lakes
        drawFill(wildFill, cam, ground, reliefAmt = 0.9f)
        drawFill(regionFill, cam, ground, reliefAmt = 0.9f)
        drawFill(lakeFill, cam, ground, reliefAmt = 0f)

        // 7. Coasts, rivers, region borders (layer 0), highlighted borders (layer 1), barriers
        drawLines(coast, cam, 0f, ground)
        drawLines(rivers, cam, 0f, ground)
        drawLines(regionBorders, cam, 0f, ground)
        drawLines(seaBorders, cam, 1f, ground)
        drawLines(regionBorders, cam, 1f, ground)
        if (vm?.barriersOn != false) drawLines(barriers, cam, 0f, ground)

        // 8. Paper grain overlay
        drawQuad(paperProg, paperLocs, cam, 0)

        // 9. Move arrows + casings
        if (arrowVbo != 0 && arrowCount > 0) {
            drawLines(GlMesh(arrowVbo, arrowCount), cam, 0f, reach)
        }

        // 10. Dynamic sprite atlas (labels, markers, units, arrow counts)
        if (spriteVbo != 0 && spriteCount > 0) {
            drawSprites(cam, if (reach.size > markers.size) reach else markers)
        }
    }

    private fun drawQuad(prog: Int, locs: QuadLocs, cam: Camera, tex: Int) {
        GLES30.glUseProgram(prog)
        GLES30.glUniform2f(locs.viewport, viewWidthDp, viewHeightDp)
        GLES30.glUniform2f(locs.offset, cam.offsetX, cam.offsetY)
        GLES30.glUniform1f(locs.scale, cam.scale)
        GLES30.glUniform2f(locs.world, map.w, map.h)
        if (tex != 0 && locs.tex >= 0) {
            GLES30.glActiveTexture(GLES30.GL_TEXTURE0)
            GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, tex)
            GLES30.glUniform1i(locs.tex, 0)
        }
        GLES30.glDrawArrays(GLES30.GL_TRIANGLE_STRIP, 0, 4)
    }

    private fun drawFill(
        mesh: GlMesh,
        cam: Camera,
        copies: List<Float>,
        reliefAmt: Float,
        shiftX: Float = 0f,
        shiftY: Float = 0f,
        styleTex: Int = fillStyleTex,
    ) {
        if (mesh.count <= 0) return
        GLES30.glUseProgram(fillProg)
        GLES30.glUniform2f(fillLocs.viewport, viewWidthDp, viewHeightDp)
        GLES30.glUniform1f(fillLocs.scale, cam.scale)
        GLES30.glUniform2f(fillLocs.shift, shiftX, shiftY)
        GLES30.glUniform2f(fillLocs.world, map.w, map.h)
        GLES30.glUniform1f(fillLocs.reliefAmt, reliefAmt)

        GLES30.glActiveTexture(GLES30.GL_TEXTURE0)
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, reliefTex)
        GLES30.glUniform1i(fillLocs.relief, 0)

        GLES30.glActiveTexture(GLES30.GL_TEXTURE1)
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, styleTex)
        GLES30.glUniform1i(fillLocs.styles, 1)

        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, mesh.vbo)
        val stride = 3 * 4
        GLES30.glEnableVertexAttribArray(0)
        GLES30.glVertexAttribPointer(0, 2, GLES30.GL_FLOAT, false, stride, 0)
        GLES30.glVertexAttribDivisor(0, 0)
        GLES30.glEnableVertexAttribArray(1)
        GLES30.glVertexAttribPointer(1, 1, GLES30.GL_FLOAT, false, stride, 2 * 4)
        GLES30.glVertexAttribDivisor(1, 0)

        for (ox in copies) {
            GLES30.glUniform2f(fillLocs.offset, ox, cam.offsetY)
            GLES30.glDrawArrays(GLES30.GL_TRIANGLES, 0, mesh.count)
        }
        GLES30.glDisableVertexAttribArray(0)
        GLES30.glDisableVertexAttribArray(1)
    }

    private fun drawLines(mesh: GlMesh, cam: Camera, layer: Float, copies: List<Float>) {
        if (mesh.count <= 0) return
        GLES30.glUseProgram(lineProg)
        GLES30.glUniform2f(lineLocs.viewport, viewWidthDp, viewHeightDp)
        GLES30.glUniform1f(lineLocs.scale, cam.scale)
        GLES30.glUniform1f(lineLocs.pixel, 1f / displayScale)
        GLES30.glUniform1f(lineLocs.layer, layer)

        GLES30.glActiveTexture(GLES30.GL_TEXTURE0)
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, lineStyleTex)
        GLES30.glUniform1i(lineLocs.lineStyles, 0)

        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, mesh.vbo)
        val stride = 6 * 4
        GLES30.glEnableVertexAttribArray(0)
        GLES30.glVertexAttribPointer(0, 2, GLES30.GL_FLOAT, false, stride, 0)
        GLES30.glVertexAttribDivisor(0, 1)
        GLES30.glEnableVertexAttribArray(1)
        GLES30.glVertexAttribPointer(1, 2, GLES30.GL_FLOAT, false, stride, 2 * 4)
        GLES30.glVertexAttribDivisor(1, 1)
        GLES30.glEnableVertexAttribArray(2)
        GLES30.glVertexAttribPointer(2, 1, GLES30.GL_FLOAT, false, stride, 4 * 4)
        GLES30.glVertexAttribDivisor(2, 1)
        GLES30.glEnableVertexAttribArray(3)
        GLES30.glVertexAttribPointer(3, 1, GLES30.GL_FLOAT, false, stride, 5 * 4)
        GLES30.glVertexAttribDivisor(3, 1)

        for (ox in copies) {
            GLES30.glUniform2f(lineLocs.offset, ox, cam.offsetY)
            GLES30.glDrawArraysInstanced(GLES30.GL_TRIANGLE_STRIP, 0, 4, mesh.count)
        }
        for (loc in 0..3) {
            GLES30.glVertexAttribDivisor(loc, 0)
            GLES30.glDisableVertexAttribArray(loc)
        }
    }

    private fun drawSprites(cam: Camera, copies: List<Float>) {
        GLES30.glUseProgram(spriteProg)
        GLES30.glUniform2f(spriteLocs.viewport, viewWidthDp, viewHeightDp)
        GLES30.glUniform1f(spriteLocs.scale, cam.scale)
        GLES30.glUniform1f(spriteLocs.pixel, 1f / displayScale)

        GLES30.glActiveTexture(GLES30.GL_TEXTURE0)
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, atlas.textureId)
        GLES30.glUniform1i(spriteLocs.atlas, 0)

        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, spriteVbo)
        val stride = 14 * 4
        val sizes = intArrayOf(2, 2, 2, 2, 2, 4)
        val offsets = intArrayOf(0, 2, 4, 6, 8, 10)
        for (loc in 0..5) {
            GLES30.glEnableVertexAttribArray(loc)
            GLES30.glVertexAttribPointer(loc, sizes[loc], GLES30.GL_FLOAT, false, stride, offsets[loc] * 4)
            GLES30.glVertexAttribDivisor(loc, 1)
        }

        for (ox in copies) {
            GLES30.glUniform2f(spriteLocs.offset, ox, cam.offsetY)
            GLES30.glDrawArraysInstanced(GLES30.GL_TRIANGLE_STRIP, 0, 4, spriteCount)
        }
        for (loc in 0..5) {
            GLES30.glVertexAttribDivisor(loc, 0)
            GLES30.glDisableVertexAttribArray(loc)
        }
    }

    // --- Static geometry & texture upload ------------------------------------

    private fun uploadVbo(data: FloatArray, existingVbo: Int = 0): Int {
        val vbo = if (existingVbo != 0) existingVbo else IntArray(1).also { GLES30.glGenBuffers(1, it, 0) }[0]
        GLES30.glBindBuffer(GLES30.GL_ARRAY_BUFFER, vbo)
        val buf = toFloatBuffer(data)
        GLES30.glBufferData(GLES30.GL_ARRAY_BUFFER, data.size * 4, buf, GLES30.GL_STATIC_DRAW)
        return vbo
    }

    private fun toFloatBuffer(arr: FloatArray): FloatBuffer =
        ByteBuffer.allocateDirect(arr.size * 4).order(ByteOrder.nativeOrder()).asFloatBuffer().apply {
            put(arr)
            position(0)
        }

    private fun fillMesh(trisList: List<Pair<List<Float>, Int>>): GlMesh {
        val totalVerts = trisList.sumOf { it.first.size / 2 }
        val data = FloatArray(totalVerts * 3)
        var k = 0
        for ((tris, style) in trisList) {
            val st = style.toFloat()
            var i = 0
            while (i + 1 < tris.size) {
                data[k++] = tris[i]
                data[k++] = tris[i + 1]
                data[k++] = st
                i += 2
            }
        }
        return GlMesh(uploadVbo(data), totalVerts)
    }

    private fun segmentMesh(segs: List<LineSegment>): GlMesh {
        val data = FloatArray(segs.size * 6)
        var k = 0
        for (s in segs) {
            data[k++] = s.ax; data[k++] = s.ay; data[k++] = s.bx; data[k++] = s.by; data[k++] = s.dist; data[k++] = s.style.toFloat()
        }
        return GlMesh(uploadVbo(data), segs.size)
    }

    private fun segments(lines: List<List<Float>>, closed: Boolean, style: Int, seamWidth: Float? = null): List<LineSegment> {
        val out = mutableListOf<LineSegment>()
        for (l in lines) {
            val n = l.size / 2
            var dist = 0f
            val count = if (closed) n else maxOf(0, n - 1)
            for (i in 0 until count) {
                val j = (i + 1) % n
                val ax = l[i * 2]; val ay = l[i * 2 + 1]
                val bx = l[j * 2]; val by = l[j * 2 + 1]
                if (seamWidth != null && ((abs(ax) < 0.15f && abs(bx) < 0.15f) || (abs(ax - seamWidth) < 0.15f && abs(bx - seamWidth) < 0.15f))) {
                    continue
                }
                out.add(LineSegment(ax, ay, bx, by, dist, style))
                dist += hypot(bx - ax, by - ay)
            }
        }
        return out
    }

    private fun buildGeometry() {
        regionFill = fillMesh(map.regions.mapIndexed { i, r -> r.tris to i })
        regionShadow = fillMesh(map.regions.map { it.tris to 0 })
        seaFill = fillMesh(map.seas.mapIndexed { i, s -> s.tris to (regionCount + i) })
        wildFill = fillMesh(listOf(map.wild.tris to (regionCount + seaCount)))
        wildShadow = fillMesh(listOf(map.wild.tris to 0))
        lakeFill = fillMesh(listOf(map.lakes.tris to (regionCount + seaCount + 1)))

        val regSegs = map.regions.flatMapIndexed { i, r -> segments(r.rings, closed = true, i) }
        val seaSegs = map.seas.flatMapIndexed { i, s -> segments(s.rings, closed = true, regionCount + i, seamWidth = map.w) }
        regionBorders = segmentMesh(regSegs)
        seaBorders = segmentMesh(seaSegs)
        val e = regionCount + seaCount
        coast = segmentMesh(segments(map.wild.rings, true, e) + segments(map.lakes.rings, true, e + 3))
        rivers = segmentMesh(segments(map.rivers, false, e + 1))
        graticule = segmentMesh(segments(map.graticule, false, e + 2))
        barriers = segmentMesh(segments(map.barriers.flatMap { it.lines }, false, e + 4))
    }

    private fun createFloatTex(width: Int, height: Int): Int {
        val ids = IntArray(1)
        GLES30.glGenTextures(1, ids, 0)
        val tex = ids[0]
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, tex)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MIN_FILTER, GLES30.GL_NEAREST)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MAG_FILTER, GLES30.GL_NEAREST)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_S, GLES30.GL_CLAMP_TO_EDGE)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_T, GLES30.GL_CLAMP_TO_EDGE)
        GLES30.glTexImage2D(GLES30.GL_TEXTURE_2D, 0, GLES30.GL_RGBA32F, width, height, 0, GLES30.GL_RGBA, GLES30.GL_FLOAT, null)
        return tex
    }

    private fun createStyleTextures() {
        fillStyleTex = createFloatTex(fillStyles.size, 3)
        shadowStyleTex = createFloatTex(1, 3)
        lineStyleTex = createFloatTex(lineStyles.size, 2)
        val sh = fillStyles[regionCount + seaCount + 2]
        val shBuf = toFloatBuffer(floatArrayOf(sh.br, sh.bg, sh.bb, sh.ba, 0f, 0f, 0f, 0f, 0f, 0f, 0f, 0f))
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, shadowStyleTex)
        GLES30.glTexSubImage2D(GLES30.GL_TEXTURE_2D, 0, 0, 0, 1, 3, GLES30.GL_RGBA, GLES30.GL_FLOAT, shBuf)
    }

    private fun uploadStyleTextures() {
        val fCount = fillStyles.size
        val fData = FloatArray(fCount * 3 * 4)
        for (i in 0 until fCount) {
            val s = fillStyles[i]
            val r0 = i * 4
            val r1 = (fCount + i) * 4
            val r2 = (2 * fCount + i) * 4
            fData[r0] = s.br; fData[r0 + 1] = s.bg; fData[r0 + 2] = s.bb; fData[r0 + 3] = s.ba
            fData[r1] = s.tr; fData[r1 + 1] = s.tg; fData[r1 + 2] = s.tb; fData[r1 + 3] = s.ta
            fData[r2] = s.wr; fData[r2 + 1] = s.wg; fData[r2 + 2] = s.wb; fData[r2 + 3] = s.wa
        }
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, fillStyleTex)
        GLES30.glTexSubImage2D(GLES30.GL_TEXTURE_2D, 0, 0, 0, fCount, 3, GLES30.GL_RGBA, GLES30.GL_FLOAT, toFloatBuffer(fData))

        val lCount = lineStyles.size
        val lData = FloatArray(lCount * 2 * 4)
        for (i in 0 until lCount) {
            val s = lineStyles[i]
            val r0 = i * 4
            val r1 = (lCount + i) * 4
            lData[r0] = s.r; lData[r0 + 1] = s.g; lData[r0 + 2] = s.b; lData[r0 + 3] = s.a
            lData[r1] = s.width; lData[r1 + 1] = s.dash; lData[r1 + 2] = s.gap; lData[r1 + 3] = s.layer
        }
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, lineStyleTex)
        GLES30.glTexSubImage2D(GLES30.GL_TEXTURE_2D, 0, 0, 0, lCount, 2, GLES30.GL_RGBA, GLES30.GL_FLOAT, toFloatBuffer(lData))
    }

    private fun loadReliefAndShallows() {
        val ids = IntArray(2)
        GLES30.glGenTextures(2, ids, 0)
        reliefTex = ids[0]
        shallowsTex = ids[1]

        val reliefBmp = context.assets.open("generated/relief.jpg").use { BitmapFactory.decodeStream(it) }
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, reliefTex)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MIN_FILTER, GLES30.GL_LINEAR_MIPMAP_LINEAR)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MAG_FILTER, GLES30.GL_LINEAR)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_S, GLES30.GL_CLAMP_TO_EDGE)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_T, GLES30.GL_CLAMP_TO_EDGE)
        GLUtils.texImage2D(GLES30.GL_TEXTURE_2D, 0, reliefBmp, 0)
        GLES30.glGenerateMipmap(GLES30.GL_TEXTURE_2D)
        reliefBmp.recycle()

        val sw = (map.w / 2f).toInt()
        val sh = (map.h / 2f).toInt()
        val bmp = Bitmap.createBitmap(sw, sh, Bitmap.Config.ARGB_8888)
        bmp.eraseColor(Color.BLACK)
        val c = Canvas(bmp)
        c.scale(0.5f, 0.5f)
        val path = Path()
        for (ring in map.regions.flatMap { it.rings } + map.wild.rings) {
            if (ring.size < 6) continue
            path.moveTo(ring[0], ring[1])
            var i = 2
            while (i + 1 < ring.size) {
                path.lineTo(ring[i], ring[i + 1])
                i += 2
            }
            path.close()
        }
        val paint = Paint(Paint.ANTI_ALIAS_FLAG).apply {
            style = Paint.Style.STROKE
            strokeJoin = Paint.Join.ROUND
        }
        for ((width, gray) in listOf(28f to 0.14f, 14f to 0.38f, 6f to 0.7f)) {
            val g = (gray * 255).toInt()
            paint.strokeWidth = width
            paint.color = Color.rgb(g, g, g)
            for (dx in listOf(-map.w, 0f, map.w)) {
                c.save()
                c.translate(dx, 0f)
                c.drawPath(path, paint)
                c.restore()
            }
        }
        GLES30.glBindTexture(GLES30.GL_TEXTURE_2D, shallowsTex)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MIN_FILTER, GLES30.GL_LINEAR)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_MAG_FILTER, GLES30.GL_LINEAR)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_S, GLES30.GL_REPEAT)
        GLES30.glTexParameteri(GLES30.GL_TEXTURE_2D, GLES30.GL_TEXTURE_WRAP_T, GLES30.GL_CLAMP_TO_EDGE)
        GLUtils.texImage2D(GLES30.GL_TEXTURE_2D, 0, bmp, 0)
        bmp.recycle()
    }

    private fun rebuildOverlayGl(vm: MapVM?, scale: Float) {
        if (vm == null) return
        overlayScale = scale
        val res = overlay.build(vm, scale)

        spriteCount = res.sprites.size
        if (spriteCount > 0) {
            val sData = FloatArray(spriteCount * 14)
            var k = 0
            for (sp in res.sprites) {
                sData[k++] = sp.anchorX; sData[k++] = sp.anchorY
                sData[k++] = sp.offsetX; sData[k++] = sp.offsetY
                sData[k++] = sp.sizeW; sData[k++] = sp.sizeH
                sData[k++] = sp.u0; sData[k++] = sp.v0
                sData[k++] = sp.u1; sData[k++] = sp.v1
                sData[k++] = sp.r; sData[k++] = sp.g; sData[k++] = sp.b; sData[k++] = sp.a
            }
            spriteVbo = uploadVbo(sData, spriteVbo)
        }

        val allArrows = res.casings + res.arrows
        arrowCount = allArrows.size
        if (arrowCount > 0) {
            val aData = FloatArray(arrowCount * 6)
            var k = 0
            for (sg in allArrows) {
                aData[k++] = sg.ax; aData[k++] = sg.ay; aData[k++] = sg.bx; aData[k++] = sg.by; aData[k++] = sg.dist; aData[k++] = sg.style.toFloat()
            }
            arrowVbo = uploadVbo(aData, arrowVbo)
        }
        hits = res.hits
        badges = res.badges
    }

    companion object {
        private val TERRAIN_HEX = mapOf(
            "plains" to "#dcd0ae",
            "island" to "#dcd0ae",
            "forest" to "#c9b998",
            "jungle" to "#c2ad88",
            "desert" to "#e6d8b0",
            "mountain" to "#bdb4a2",
            "tundra" to "#e0ddd2",
        )
        private val ARCTIC_ZONES = setOf("arctic", "arctic_e", "arctic_w")
    }
}
