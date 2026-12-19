package com.johntyler.irontide.map

import com.johntyler.irontide.engine.EngineJson
import com.johntyler.irontide.engine.TestAssetPaths
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/** Verifies map hit-testing for every territory/sea anchor and east-west cylindrical wrapping. */
class MapDataTest {

    private fun loadMap(): MapData {
        val file = File(TestAssetPaths.assetsDir, "map.json")
        return EngineJson.decodeFromString(file.readText())
    }

    @Test
    fun everyTerritoryAndSeaIsTappable() {
        val map = loadMap()
        val missed = mutableListOf<String>()
        for (r in map.regions) {
            if (map.location(Vec2(r.x, r.y), 6f) != r.id) missed.add(r.id)
        }
        for (s in map.seas) {
            if (map.location(Vec2(s.x, s.y), 6f) != s.id) missed.add(s.id)
        }
        assertEquals("Anchors that do not hit their own territory/sea", emptyList<String>(), missed)
    }

    @Test
    fun theWorldWrapsEastAndWest() {
        val map = loadMap()
        for (r in map.regions) {
            for (dx in listOf(-map.w, map.w)) {
                assertEquals(
                    map.location(Vec2(r.x, r.y), 1f),
                    map.location(Vec2(r.x + dx, r.y), 1f),
                )
            }
        }
        assertEquals(-10f, map.nearest(map.w - 10f, 10f), 0.01f)

        for (x in listOf(-12_345f, -1f, 0f, 1f, 9_876f)) {
            val cam = Camera(scale = 0.5f, offsetX = x, offsetY = 0f).wrapped(map.w)
            assertTrue(cam.offsetX <= 0f)
            assertTrue(cam.offsetX > -map.w * 0.5f)
            val copies = cam.copies(map.w, viewWidth = 2500f, margin = 0f)
            assertTrue(copies.first() <= 0f)
            assertTrue(copies.last() + map.w * 0.5f >= 2500f)
        }
    }
}
