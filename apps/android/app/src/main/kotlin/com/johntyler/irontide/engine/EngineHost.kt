package com.johntyler.irontide.engine

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.buildJsonObject

/**
 * Serialized host for the shared TypeScript rules engine (`engine.js`).
 * Every call runs sequentially off the main thread so bot turns and Monte Carlo odds never block a frame.
 */
class EngineHost(
    private val runtime: JsRuntime,
    private val loadBundleSource: () -> String,
) : AutoCloseable {
    private val mutex = Mutex()
    private var initialized = false

    private suspend fun ensureInit() {
        if (!initialized) {
            runtime.init(loadBundleSource())
            initialized = true
        }
    }

    suspend fun rules(): Rules = withContext(Dispatchers.IO) {
        mutex.withLock {
            ensureInit()
            val raw = runtime.dispatch("""{"kind":"rules"}""")
            EngineJson.decodeFromString<Rules>(raw)
        }
    }

    /** Replays a recorded cross-platform scenario (`packages/scenarios`) on this engine; returns raw JSON. */
    suspend fun runScenario(scenarioJson: String): String = withContext(Dispatchers.IO) {
        mutex.withLock {
            ensureInit()
            runtime.dispatch("""{"kind":"scenario","scenario":$scenarioJson}""")
        }
    }

    suspend fun send(event: JsonObject): ViewModel = withContext(Dispatchers.IO) {
        mutex.withLock {
            ensureInit()
            val raw = runtime.dispatch(EngineJson.encodeToString(event))
            EngineJson.decodeFromString<ViewModel>(raw)
        }
    }

    suspend fun send(vararg pairs: Pair<String, Any?>): ViewModel = send(jsonObj(*pairs))

    override fun close() {
        runtime.close()
    }
}

fun jsonObj(vararg pairs: Pair<String, Any?>): JsonObject = buildJsonObject {
    for ((k, v) in pairs) {
        put(k, toJsonElement(v))
    }
}

fun toJsonElement(v: Any?): JsonElement = when (v) {
    null -> JsonNull
    is JsonElement -> v
    is Boolean -> JsonPrimitive(v)
    is Number -> JsonPrimitive(v)
    is String -> JsonPrimitive(v)
    is Map<*, *> -> JsonObject(v.entries.associate { (k, mv) -> k.toString() to toJsonElement(mv) })
    is Iterable<*> -> JsonArray(v.map { toJsonElement(it) })
    is Array<*> -> JsonArray(v.map { toJsonElement(it) })
    else -> JsonPrimitive(v.toString())
}
