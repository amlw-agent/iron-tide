package com.johntyler.irontide.engine

import androidx.test.ext.junit.runners.AndroidJUnit4
import androidx.test.platform.app.InstrumentationRegistry
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith

/** Instrumented test that replays all scenarios in `packages/scenarios/scenarios` on `V8JsRuntime`. */
@RunWith(AndroidJUnit4::class)
class V8DeviceScenarioTest {
    @Test
    fun v8ReproducesAllRecordedScenarios() = runTest {
        val ctx = InstrumentationRegistry.getInstrumentation().targetContext
        val testAssets = InstrumentationRegistry.getInstrumentation().context.assets
        val files = testAssets.list("")?.filter { it.endsWith(".json") }?.sorted().orEmpty()
        assertTrue("Expected recorded scenario JSON files in androidTest assets", files.size >= 5)

        EngineHost(V8JsRuntime(ctx)) {
            ctx.assets.open("generated/engine.js").bufferedReader().use { it.readText() }
        }.use { engine ->
            for (name in files) {
                val text = testAssets.open(name).bufferedReader().use { it.readText() }
                val recorded = EngineJson.parseToJsonElement(text).jsonObject
                val expected = recorded["expect"]!!.jsonObject
                val got = EngineJson.parseToJsonElement(engine.runScenario(text)).jsonObject
                assertTrue("$name: ${got["error"]}", got["error"] == null || got["error"] is JsonNull)
                assertEquals("$name summary", expected["summary"], got["summary"])
                assertEquals("$name checkpoints", expected["checkpoints"], got["checkpoints"])
            }
        }
    }
}
