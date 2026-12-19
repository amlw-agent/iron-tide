package com.johntyler.irontide.engine

import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File

/**
 * Replays every recorded scenario in `packages/scenarios/scenarios` against the bundled engine
 * and verifies summaries and checkpoints match the recorded expectations.
 */
class RecordedScenariosTest {

    @Test
    fun recordedScenariosMatchWebAndIos() = runTest {
        val files = TestAssetPaths.scenariosDir
            .listFiles { f -> f.isFile && f.extension == "json" }
            ?.sortedBy { it.name }
            .orEmpty()
        assertTrue("Expected at least 5 recorded scenarios in ${TestAssetPaths.scenariosDir}", files.size >= 5)

        TestAssetPaths.createHost().use { engine ->
            for (file in files) {
                val text = file.readText()
                val recorded = EngineJson.parseToJsonElement(text).jsonObject
                val expected = recorded["expect"]!!.jsonObject
                val got = EngineJson.parseToJsonElement(engine.runScenario(text)).jsonObject

                assertTrue("${file.name}: unexpected error ${got["error"]}", got["error"] == null || got["error"] is JsonNull)
                assertEquals("${file.name}: summary differs from Web/iOS", expected["summary"], got["summary"])
                assertEquals("${file.name}: checkpoints differ from Web/iOS", expected["checkpoints"], got["checkpoints"])
            }
        }
    }

    @Test
    fun rulebookLoadsFromSharedSource() {
        val file = File(TestAssetPaths.assetsDir, "rulebook.json")
        assertTrue("rulebook.json missing at ${file.absolutePath}", file.exists())
        val book = EngineJson.decodeFromString<Rulebook>(file.readText())
        assertTrue("Expected at least 10 rulebook chapters", book.chapters.size >= 10)
        assertTrue("Every chapter must have blocks", book.chapters.all { it.blocks.isNotEmpty() })
    }

    @Test
    fun finishedWarDecodesAndRecord3Formats() {
        val json = """
            {"toast":null,"game":null,"replay":null,"save":null,"finished":{"id":"w1","finishedAt":"2026-12-16T10:00:00.123Z","power":"G","team":"Axis","result":"loss","rounds":13,"winner":"Allies","reason":"held 10 victory points","html":"<p>report</p>"}}
        """.trimIndent()
        val vm = EngineJson.decodeFromString<ViewModel>(json)
        val war = requireNotNull(vm.finished)
        assertEquals("loss", war.result)
        assertEquals("G", war.power)
        val r = Record3()
        r.add("win"); r.add("loss"); r.add("draw")
        assertEquals("1–1–1", r.text)
    }
}
