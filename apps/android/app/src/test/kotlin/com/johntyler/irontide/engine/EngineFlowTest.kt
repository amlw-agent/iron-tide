package com.johntyler.irontide.engine

import kotlinx.coroutines.test.runTest
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import kotlin.time.Duration.Companion.seconds

/**
 * Engine integration tests covering full bot wars, human turn/battle/save-reload flow,
 * and drag-to-order validation.
 */
class EngineFlowTest {

    private suspend fun controllers(engine: EngineHost, human: Set<String>): Map<String, String> =
        engine.rules().powers.associate { it.id to if (it.id in human) "human" else "bot" }

    @Test
    fun botsPlayAFullWar() = runTest(timeout = 120.seconds) {
        TestAssetPaths.createHost().use { engine ->
            var view = engine.send(
                "kind" to "newGame",
                "seed" to 5,
                "controllers" to controllers(engine, emptySet()),
                "toggles" to emptyMap<String, Boolean>(),
            )
            var steps = 0
            while (view.game != null && view.game.header.winner == null && steps < 4000) {
                view = engine.send("kind" to if (view.replay == null) "botStep" else "replayDone")
                assertNull("Unexpected toast on bot step: ${view.toast}", view.toast)
                steps++
            }
            assertNotNull("Expected a winner after $steps steps", view.game?.header?.winner)
        }
    }

    @Test
    fun humanTurnWithAttackBattleAndSaveReload() = runTest(timeout = 30.seconds) {
        TestAssetPaths.createHost().use { engine ->
            var view = engine.send(
                "kind" to "newGame",
                "seed" to 1942,
                "controllers" to controllers(engine, setOf("J")),
                "toggles" to emptyMap<String, Boolean>(),
            )
            assertEquals("research", view.game?.header?.phase)
            view = engine.send("kind" to "research", "attempts" to 0)
            assertEquals("purchase", view.game?.header?.phase)
            view = engine.send("kind" to "buy", "unit" to "infantry")
            assertEquals(1, view.game?.panel?.shop?.reserve)
            view = engine.send("kind" to "endPhase")
            assertEquals("combat_move", view.game?.header?.phase)

            val stacks = requireNotNull(view.game?.map?.stacks).filter { it.owner == "J" }
            var planned = false
            search@ for (loc in stacks.map { it.loc }.distinct().sorted()) {
                engine.send("kind" to "tap")
                view = engine.send("kind" to "tap", "loc" to loc)
                val movable = view.game?.panel?.location?.rows
                    ?.filter { it.movable && it.type in setOf("infantry", "tank", "artillery") }
                    .orEmpty()
                for (row in movable) {
                    repeat(row.max) {
                        view = engine.send("kind" to "bump", "key" to row.key, "delta" to 1)
                    }
                }
                if ((view.game?.panel?.location?.picked ?: 0) <= 0) continue
                for (target in view.game?.map?.targets.orEmpty()) {
                    val owner = view.game?.map?.owners?.get(target)
                    if (owner != null && owner != "J") {
                        val tried = engine.send("kind" to "tap", "loc" to target)
                        if (tried.game?.panel?.plan?.legal == true) {
                            view = tried
                            planned = true
                            break@search
                        }
                        engine.send("kind" to "planCancel")
                    }
                }
            }
            assertTrue("Expected a legal Japanese land attack", planned)
            assertNotNull(view.game?.panel?.plan?.odds)

            view = engine.send("kind" to "planConfirm")
            assertFalse(view.game?.map?.arrows.isNullOrEmpty())
            assertEquals(true, view.game?.header?.canUndo)

            view = engine.send("kind" to "endPhase")
            assertEquals("combat", view.game?.header?.phase)
            val battle = requireNotNull(view.game?.battle)
            view = engine.send("kind" to "fight", "loc" to battle.loc, "mode" to "all")
            val item = requireNotNull(view.replay)
            assertFalse(item.replay.rounds.isEmpty())
            assertNotNull("Default battle view should produce a 2D scene", item.scene2d)
            val save = requireNotNull(view.save)

            TestAssetPaths.createHost().use { fresh ->
                val reloaded = fresh.send("kind" to "load", "data" to save)
                assertEquals("combat", reloaded.game?.header?.phase)
                assertEquals(view.game?.map?.owners, reloaded.game?.map?.owners)
            }
        }
    }

    @Test
    fun drawnOrderPlansMoveOrExplainsRefusal() = runTest {
        TestAssetPaths.createHost().use { engine ->
            engine.send(
                "kind" to "newGame",
                "seed" to 1942,
                "controllers" to controllers(engine, setOf("J")),
                "toggles" to emptyMap<String, Boolean>(),
            )
            engine.send("kind" to "research", "attempts" to 0)
            val ready = engine.send("kind" to "advanceConfirm")
            assertEquals("combat_move", ready.game?.header?.phase)

            val ok = engine.send("kind" to "order", "from" to "manchu_steppe", "to" to "gobi_khanate")
            assertNull(ok.toast)
            assertNotNull(ok.game?.panel?.plan)

            val refused = engine.send("kind" to "order", "from" to "manchu_steppe", "to" to "verdant_basin")
            assertNotNull(refused.toast)
            assertNull(refused.game?.panel?.plan)
        }
    }
}
