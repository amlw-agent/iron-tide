package com.johntyler.irontide.engine

import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import java.io.BufferedReader
import java.io.BufferedWriter
import java.io.File
import java.io.InputStreamReader
import java.io.OutputStreamWriter

/**
 * JVM test runtime backed by Node's `vm` module.
 * Runs the generated `engine.js` bundle with `STRUCTURED_CLONE_SHIM` so unit tests
 * execute engine scenarios without an Android device.
 */
class NodeJsRuntime : JsRuntime {
    private val mutex = Mutex()
    private var process: Process? = null
    private var writer: BufferedWriter? = null
    private var reader: BufferedReader? = null
    private var tempBundle: File? = null

    override suspend fun init(bundleSource: String) = withContext(Dispatchers.IO) {
        mutex.withLock {
            if (process != null) return@withLock
            val f = File.createTempFile("irontide-engine-", ".js")
            f.writeText(bundleSource)
            tempBundle = f
            val driver = """
                const fs = require("node:fs");
                const vm = require("node:vm");
                const readline = require("node:readline");
                const ctx = vm.createContext({ console: { log(){}, warn(){}, error(){} } });
                vm.runInContext(${kotlinx.serialization.json.Json.encodeToString(kotlinx.serialization.serializer<String>(), STRUCTURED_CLONE_SHIM)}, ctx);
                vm.runInContext(fs.readFileSync(process.argv[1], "utf8"), ctx);
                const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
                rl.on("line", (line) => {
                  if (!line) return;
                  try {
                    const out = ctx.IronTide.dispatch(line);
                    process.stdout.write(out + "\n");
                  } catch (e) {
                    process.stdout.write(JSON.stringify({ error: String(e && e.stack || e) }) + "\n");
                  }
                });
            """.trimIndent()
            val proc = ProcessBuilder("node", "-e", driver, f.absolutePath)
                .redirectErrorStream(false)
                .start()
            process = proc
            writer = BufferedWriter(OutputStreamWriter(proc.outputStream, Charsets.UTF_8))
            reader = BufferedReader(InputStreamReader(proc.inputStream, Charsets.UTF_8))
        }
    }

    override suspend fun dispatch(eventJson: String): String = withContext(Dispatchers.IO) {
        mutex.withLock {
            val w = checkNotNull(writer) { "NodeJsRuntime not initialized" }
            val r = checkNotNull(reader) { "NodeJsRuntime not initialized" }
            w.write(eventJson.replace('\n', ' '))
            w.newLine()
            w.flush()
            r.readLine() ?: error("NodeJsRuntime exited unexpectedly")
        }
    }

    override fun close() {
        runCatching { writer?.close() }
        runCatching { reader?.close() }
        runCatching { process?.destroyForcibly() }
        runCatching { tempBundle?.delete() }
        process = null
        writer = null
        reader = null
        tempBundle = null
    }
}

object TestAssetPaths {
    val assetsDir: File
        get() = File(System.getProperty("irontide.assetsDir") ?: "build/generated/irontide/assets/generated")

    val scenariosDir: File
        get() = File(System.getProperty("irontide.scenariosDir") ?: "../../../packages/scenarios/scenarios")

    fun createHost(): EngineHost {
        val bundle = File(assetsDir, "engine.js")
        check(bundle.exists()) { "Baked engine.js missing at ${bundle.absolutePath}" }
        return EngineHost(NodeJsRuntime()) { bundle.readText() }
    }
}
