package com.johntyler.irontide.engine

import android.content.Context
import androidx.concurrent.futures.await
import androidx.javascriptengine.IsolateStartupParameters
import androidx.javascriptengine.IsolateTerminatedException
import androidx.javascriptengine.JavaScriptIsolate
import androidx.javascriptengine.JavaScriptSandbox
import androidx.javascriptengine.SandboxDeadException
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.Json

/** Thrown when the V8 sandbox process died and was restarted fresh; callers should reload saved/online state. */
class EngineRestartedException(cause: Throwable) : Exception("Rules engine restarted after process termination", cause)

/** Runs [block] and returns a [Result], re-throwing [CancellationException] for structured concurrency. */
internal inline fun <T> runSuspendCatching(block: () -> T): Result<T> =
    try {
        Result.success(block())
    } catch (e: CancellationException) {
        throw e
    } catch (t: Throwable) {
        Result.failure(t)
    }

/**
 * JS execution interface for the bundled rules engine (`engine.js`).
 * Production uses AndroidX `JavaScriptEngine` (V8); JVM unit tests supply a Node-backed implementation.
 */
interface JsRuntime : AutoCloseable {
    suspend fun init(bundleSource: String)
    suspend fun dispatch(eventJson: String): String
}

const val STRUCTURED_CLONE_SHIM = """
if (typeof structuredClone !== "function") {
  globalThis.structuredClone = function structuredClone(v) {
    if (v === null || typeof v !== "object") return v;
    if (Array.isArray(v)) {
      var a = new Array(v.length);
      for (var i = 0; i < v.length; i++) a[i] = structuredClone(v[i]);
      return a;
    }
    var o = {};
    for (var k in v) {
      var x = v[k];
      if (x !== undefined) o[k] = structuredClone(x);
    }
    return o;
  };
}
"""

/** Runs `engine.js` inside an isolated V8 instance via `androidx.javascriptengine`. */
class V8JsRuntime(private val context: Context) : JsRuntime {
    private val mutex = Mutex()
    private val stateLock = Any()
    private var closed = false
    private var sandbox: JavaScriptSandbox? = null
    private var isolate: JavaScriptIsolate? = null
    private var cachedBundleSource: String? = null

    private suspend fun createFreshIsolateLocked(bundleSource: String) {
        check(JavaScriptSandbox.isSupported()) {
            "AndroidX JavaScriptSandbox is not supported on this device (requires WebView 108+)."
        }
        val sb = JavaScriptSandbox.createConnectedInstanceAsync(context.applicationContext).await()
        var iso: JavaScriptIsolate? = null
        try {
            val params = IsolateStartupParameters().apply {
                if (sb.isFeatureSupported(JavaScriptSandbox.JS_FEATURE_ISOLATE_MAX_HEAP_SIZE)) {
                    maxHeapSizeBytes = 128L * 1024L * 1024L
                }
                if (sb.isFeatureSupported(JavaScriptSandbox.JS_FEATURE_EVALUATE_WITHOUT_TRANSACTION_LIMIT)) {
                    maxEvaluationReturnSizeBytes = 32 * 1024 * 1024
                }
            }
            iso = sb.createIsolate(params)
            iso.evaluateJavaScriptAsync(STRUCTURED_CLONE_SHIM).await()
            iso.evaluateJavaScriptAsync(bundleSource).await()
            val wasClosed = synchronized(stateLock) {
                if (closed) {
                    true
                } else {
                    sandbox = sb
                    isolate = iso
                    false
                }
            }
            if (wasClosed) {
                runCatching { iso.close() }
                runCatching { sb.close() }
                throw CancellationException("V8JsRuntime closed during initialization")
            }
        } catch (t: Throwable) {
            runCatching { iso?.close() }
            runCatching { sb.close() }
            throw t
        }
    }

    private fun tearDownCurrent() {
        val pair = synchronized(stateLock) {
            val iso = isolate
            val sb = sandbox
            isolate = null
            sandbox = null
            iso to sb
        }
        runCatching { pair.first?.close() }
        runCatching { pair.second?.close() }
    }

    override suspend fun init(bundleSource: String) = mutex.withLock {
        cachedBundleSource = bundleSource
        val existing = synchronized(stateLock) {
            check(!closed) { "V8JsRuntime is closed" }
            isolate
        }
        if (existing != null) return@withLock
        createFreshIsolateLocked(bundleSource)
    }

    override suspend fun dispatch(eventJson: String): String = mutex.withLock {
        var iso = synchronized(stateLock) {
            check(!closed) { "V8JsRuntime is closed" }
            isolate
        }
        if (iso == null) {
            val src = checkNotNull(cachedBundleSource) { "V8JsRuntime not initialized" }
            createFreshIsolateLocked(src)
            iso = checkNotNull(synchronized(stateLock) { isolate })
        }
        val literal = Json.encodeToString(eventJson)
        try {
            iso.evaluateJavaScriptAsync("IronTide.dispatch($literal)").await()
        } catch (e: IsolateTerminatedException) {
            recoverAfterCrash(e)
        } catch (e: SandboxDeadException) {
            recoverAfterCrash(e)
        }
    }

    private suspend fun recoverAfterCrash(cause: Throwable): Nothing {
        tearDownCurrent()
        val src = cachedBundleSource
        val stillOpen = synchronized(stateLock) { !closed }
        if (stillOpen && src != null) {
            runSuspendCatching { createFreshIsolateLocked(src) }
        }
        throw EngineRestartedException(cause)
    }

    override fun close() {
        val pair = synchronized(stateLock) {
            closed = true
            val iso = isolate
            val sb = sandbox
            isolate = null
            sandbox = null
            iso to sb
        }
        runCatching { pair.first?.close() }
        runCatching { pair.second?.close() }
    }
}
