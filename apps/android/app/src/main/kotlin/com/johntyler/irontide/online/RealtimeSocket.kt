package com.johntyler.irontide.online

import com.johntyler.irontide.BuildConfig
import com.johntyler.irontide.engine.EngineJson
import com.johntyler.irontide.engine.jsonObj
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.ExperimentalCoroutinesApi
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.awaitCancellation
import kotlinx.coroutines.cancel
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.currentCoroutineContext
import kotlinx.coroutines.delay
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.InputStream
import java.io.OutputStream
import java.net.InetSocketAddress
import java.net.Socket
import java.net.URI
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64
import java.util.concurrent.ConcurrentHashMap
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import javax.net.ssl.SNIHostName
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

/** RFC 6455 WebSocket client for `/ws` live game and account updates with auth, subscriptions, ping/pong, and reconnect backoff. */
class RealtimeSocket(
    private val baseUrlProvider: () -> String,
    private val tokenProvider: () -> String?,
    private val onGameUpdate: suspend (gameId: String, version: Int?) -> Unit,
    private val onUserEvent: suspend (what: String) -> Unit,
    private val onAuthExpired: (suspend () -> Boolean)? = null,
) {
    private val subscribedGames = ConcurrentHashMap.newKeySet<String>()
    private val activeSocket = AtomicReference<Socket?>(null)
    private val activeOut = AtomicReference<OutputStream?>(null)
    @OptIn(ExperimentalCoroutinesApi::class)
    private val ioScope = CoroutineScope(SupervisorJob() + Dispatchers.IO.limitedParallelism(1))
    private val writeLock = Any()
    private val _connected = AtomicBoolean(false)
    val isConnected: Boolean get() = _connected.get()

    fun subscribe(gameId: String) {
        if (subscribedGames.add(gameId) && _connected.get()) {
            sendTextSafe(EngineJson.encodeToString(jsonObj("type" to "subscribe", "game" to gameId)))
        }
    }

    fun unsubscribe(gameId: String) {
        if (subscribedGames.remove(gameId) && _connected.get()) {
            sendTextSafe(EngineJson.encodeToString(jsonObj("type" to "unsubscribe", "game" to gameId)))
        }
    }

    fun clearSubscriptions() {
        val prev = subscribedGames.toList()
        subscribedGames.clear()
        if (_connected.get()) {
            for (g in prev) {
                sendTextSafe(EngineJson.encodeToString(jsonObj("type" to "unsubscribe", "game" to g)))
            }
        }
    }

    suspend fun runLoop() = withContext(Dispatchers.IO) {
        coroutineScope {
            val closer = launch(Dispatchers.IO) {
                try {
                    awaitCancellation()
                } finally {
                    closeActive()
                }
            }
            var backoffMs = 1000L
            try {
                while (currentCoroutineContext().isActive) {
                    val token = tokenProvider()
                    if (token.isNullOrBlank()) {
                        _connected.set(false)
                        delay(2000)
                        continue
                    }
                    try {
                        val sock = openHandshake(baseUrlProvider())
                        activeSocket.set(sock)
                        val out = sock.getOutputStream()
                        activeOut.set(out)
                        val input = BufferedInputStream(sock.getInputStream())

                        // Authenticate immediately (server closes after 10s if unauthenticated)
                        writeFrame(out, 0x1, EngineJson.encodeToString(jsonObj("type" to "auth", "token" to token)).toByteArray(Charsets.UTF_8))

                        var awaitingPong = false
                        while (currentCoroutineContext().isActive) {
                            val frame = try {
                                readFrame(input)
                            } catch (_: java.net.SocketTimeoutException) {
                                if (awaitingPong) break
                                awaitingPong = true
                                writeFrame(out, 0x1, EngineJson.encodeToString(jsonObj("type" to "ping")).toByteArray(Charsets.UTF_8))
                                continue
                            } ?: break
                            awaitingPong = false
                            when (frame.opcode) {
                                0x1 -> { // text frame
                                    val text = String(frame.payload, Charsets.UTF_8)
                                    val msg = runCatching { EngineJson.parseToJsonElement(text).jsonObject }.getOrNull() ?: continue
                                    when (msg["type"]?.jsonPrimitive?.contentOrNull) {
                                        "ready" -> {
                                            _connected.set(true)
                                            backoffMs = 1000L
                                            for (gid in subscribedGames) {
                                                writeFrame(out, 0x1, EngineJson.encodeToString(jsonObj("type" to "subscribe", "game" to gid)).toByteArray(Charsets.UTF_8))
                                            }
                                        }
                                        "game" -> {
                                            val gid = msg["id"]?.jsonPrimitive?.contentOrNull ?: continue
                                            val ver = msg["version"]?.jsonPrimitive?.contentOrNull?.toIntOrNull()
                                            onGameUpdate(gid, ver)
                                        }
                                        "user" -> {
                                            val what = msg["what"]?.jsonPrimitive?.contentOrNull ?: "games"
                                            onUserEvent(what)
                                        }
                                        "error" -> {
                                            val err = msg["error"]?.jsonPrimitive?.contentOrNull.orEmpty()
                                            if (err.contains("sign in", ignoreCase = true)) {
                                                if (onAuthExpired?.invoke() == true) {
                                                    backoffMs = 250L
                                                }
                                                break
                                            }
                                        }
                                        "pong" -> { awaitingPong = false }
                                    }
                                }
                                0x8 -> { // close
                                    val closeCode = if (frame.payload.size >= 2) {
                                        ((frame.payload[0].toInt() and 0xFF) shl 8) or (frame.payload[1].toInt() and 0xFF)
                                    } else {
                                        0
                                    }
                                    runCatching { writeFrame(out, 0x8, ByteArray(0)) }
                                    if (closeCode == 4401 && onAuthExpired?.invoke() == true) {
                                        backoffMs = 250L
                                    }
                                    break
                                }
                                0x9 -> { // ping -> reply pong
                                    writeFrame(out, 0xA, frame.payload)
                                }
                                0xA -> { /* pong */ }
                            }
                        }
                    } catch (c: CancellationException) {
                        throw c
                    } catch (_: Exception) {
                        // Reconnect with exponential backoff
                    } finally {
                        _connected.set(false)
                        closeActive()
                    }
                    delay(backoffMs)
                    backoffMs = (backoffMs * 2).coerceAtMost(30_000L)
                }
            } finally {
                closer.cancel()
                _connected.set(false)
                closeActive()
            }
        }
    }

    fun close() {
        subscribedGames.clear()
        closeActive()
        ioScope.cancel()
    }

    private fun closeActive() {
        activeOut.set(null)
        runCatching { activeSocket.getAndSet(null)?.close() }
    }

    private fun sendTextSafe(text: String) {
        ioScope.launch {
            val out = activeOut.get() ?: return@launch
            runCatching { writeFrame(out, 0x1, text.toByteArray(Charsets.UTF_8)) }
        }
    }

    private fun openHandshake(baseUrl: String): Socket {
        val trimmed = baseUrl.trimEnd('/')
        val wsUrl = when {
            trimmed.startsWith("https://") -> "wss://" + trimmed.removePrefix("https://")
            trimmed.startsWith("http://") -> "ws://" + trimmed.removePrefix("http://")
            else -> trimmed
        } + "/ws"
        val uri = URI(wsUrl)
        val secure = uri.scheme.equals("wss", ignoreCase = true)
        if (!BuildConfig.DEBUG) require(secure) { "WSS is required in release builds" }
        val host = uri.host ?: error("Missing WebSocket host")
        val port = if (uri.port > 0) uri.port else if (secure) 443 else 80
        val path = (uri.rawPath?.ifEmpty { "/" } ?: "/") + (uri.rawQuery?.let { "?$it" } ?: "")

        val socket = if (secure) {
            val ssl = SSLSocketFactory.getDefault().createSocket() as SSLSocket
            try {
                ssl.sslParameters = ssl.sslParameters.apply {
                    endpointIdentificationAlgorithm = "HTTPS"
                    serverNames = listOf(SNIHostName(host))
                }
                ssl.soTimeout = 10_000
                ssl.connect(InetSocketAddress(host, port), 10_000)
                ssl.startHandshake()
                ssl
            } catch (t: Throwable) {
                runCatching { ssl.close() }
                throw t
            }
        } else {
            val plain = Socket()
            try {
                plain.soTimeout = 10_000
                plain.connect(InetSocketAddress(host, port), 10_000)
                plain
            } catch (t: Throwable) {
                runCatching { plain.close() }
                throw t
            }
        }
        try {
            socket.soTimeout = 60_000
            socket.tcpNoDelay = true

            val keyBytes = ByteArray(16).also { SecureRandom().nextBytes(it) }
            val key = Base64.getEncoder().encodeToString(keyBytes)
            val hostHeader = if ((secure && port == 443) || (!secure && port == 80)) host else "$host:$port"
            val req = buildString {
                append("GET ").append(path).append(" HTTP/1.1\r\n")
                append("Host: ").append(hostHeader).append("\r\n")
                append("Upgrade: websocket\r\n")
                append("Connection: Upgrade\r\n")
                append("Sec-WebSocket-Key: ").append(key).append("\r\n")
                append("Sec-WebSocket-Version: 13\r\n")
                append("\r\n")
            }
            val out = socket.getOutputStream()
            out.write(req.toByteArray(Charsets.US_ASCII))
            out.flush()

            val raw = socket.getInputStream()
            val headerBuf = ByteArrayOutputStream()
            var matched = 0
            while (matched < 4) {
                val b = raw.read()
                if (b == -1) throw EOFException("WebSocket handshake closed")
                headerBuf.write(b)
                matched = when {
                    (matched == 0 || matched == 2) && b == '\r'.code -> matched + 1
                    (matched == 1 || matched == 3) && b == '\n'.code -> matched + 1
                    b == '\r'.code -> 1
                    else -> 0
                }
                if (headerBuf.size() > 8192) error("WebSocket response header too large")
            }
            val lines = String(headerBuf.toByteArray(), Charsets.ISO_8859_1).split("\r\n")
            val status = lines.firstOrNull().orEmpty()
            if (!status.contains(" 101 ")) error("WebSocket upgrade failed: $status")
            val expectedAccept = Base64.getEncoder().encodeToString(
                MessageDigest.getInstance("SHA-1").digest((key + WS_GUID).toByteArray(Charsets.US_ASCII)),
            )
            val accept = lines.drop(1)
                .firstOrNull { it.startsWith("Sec-WebSocket-Accept:", ignoreCase = true) }
                ?.substringAfter(":")?.trim()
            if (accept != expectedAccept) error("WebSocket accept mismatch")
            return socket
        } catch (t: Throwable) {
            runCatching { socket.close() }
            throw t
        }
    }

    private fun writeFrame(out: OutputStream, opcode: Int, payload: ByteArray) {
        synchronized(writeLock) {
            val mask = ByteArray(4).also { SecureRandom().nextBytes(it) }
            out.write(0x80 or (opcode and 0x0F))
            val len = payload.size
            when {
                len < 126 -> out.write(0x80 or len)
                len <= 65535 -> {
                    out.write(0x80 or 126)
                    out.write((len ushr 8) and 0xFF)
                    out.write(len and 0xFF)
                }
                else -> {
                    out.write(0x80 or 127)
                    val l = len.toLong()
                    for (shift in 56 downTo 0 step 8) out.write(((l ushr shift) and 0xFF).toInt())
                }
            }
            out.write(mask)
            val masked = ByteArray(len)
            for (i in 0 until len) masked[i] = (payload[i].toInt() xor mask[i and 3].toInt()).toByte()
            out.write(masked)
            out.flush()
        }
    }

    private data class WsFrame(val opcode: Int, val payload: ByteArray)

    private fun readFrame(input: InputStream): WsFrame? {
        var finalOpcode = -1
        val acc = ByteArrayOutputStream()
        while (true) {
            val b0 = input.read()
            if (b0 == -1) return null
            val b1 = input.read()
            if (b1 == -1) return null
            val fin = (b0 and 0x80) != 0
            val opcode = b0 and 0x0F
            val masked = (b1 and 0x80) != 0
            var len = (b1 and 0x7F).toLong()
            if (len == 126L) {
                val hi = readByteOrEof(input)
                val lo = readByteOrEof(input)
                len = ((hi shl 8) or lo).toLong()
            } else if (len == 127L) {
                len = 0L
                repeat(8) { len = (len shl 8) or readByteOrEof(input).toLong() }
            }
            if (len < 0 || len > 1_048_576L) error("WebSocket frame too large: $len")
            val mask = if (masked) ByteArray(4) { readByteOrEof(input).toByte() } else null
            val chunk = ByteArray(len.toInt())
            var off = 0
            while (off < chunk.size) {
                val n = input.read(chunk, off, chunk.size - off)
                if (n <= 0) return null
                off += n
            }
            if (mask != null) {
                for (i in chunk.indices) chunk[i] = (chunk[i].toInt() xor mask[i and 3].toInt()).toByte()
            }
            if (opcode >= 0x8) return WsFrame(opcode, chunk)
            if (opcode != 0) finalOpcode = opcode
            acc.write(chunk)
            if (fin) return WsFrame(finalOpcode, acc.toByteArray())
        }
    }

    private fun readByteOrEof(input: InputStream): Int {
        val b = input.read()
        if (b == -1) throw EOFException("Unexpected EOF in WebSocket frame")
        return b
    }

    companion object {
        private const val WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11"
    }
}
