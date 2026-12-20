package com.johntyler.irontide.online

import com.johntyler.irontide.BuildConfig
import com.johntyler.irontide.engine.EngineJson
import com.johntyler.irontide.engine.jsonObj
import com.johntyler.irontide.engine.runSuspendCatching
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.encodeToString
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.BufferedInputStream
import java.io.ByteArrayOutputStream
import java.io.EOFException
import java.io.InputStream
import java.io.OutputStreamWriter
import java.net.HttpURLConnection
import java.net.InetSocketAddress
import java.net.ProtocolException
import java.net.Socket
import java.net.URI
import java.net.URL
import java.net.URLEncoder
import java.util.concurrent.atomic.AtomicLong
import javax.net.ssl.SNIHostName
import javax.net.ssl.SSLSocket
import javax.net.ssl.SSLSocketFactory

class ServerApiException(
    val status: Int,
    message: String,
    val suspended: Boolean = false,
    val code: String? = null,
    val retryAfterSec: Int? = null,
) : Exception(message)

@Serializable
data class ServerUser(
    val id: String,
    val email: String? = null,
    val name: String,
    val handle: String = "",
    val avatar: String = "anchor",
    val notify: Boolean = true,
    val share_analytics: Boolean = true,
    val push_team_chat: Boolean = true,
    val push_global_chat: Boolean = false,
)

@Serializable
data class GoogleAuthConfig(val clientId: String)

@Serializable
data class AuthConfig(
    val email: Boolean = true,
    val google: GoogleAuthConfig? = null,
)

@Serializable
data class AuthResponse(
    val accessToken: String = "",
    val refreshToken: String = "",
    val expiresIn: Int = 3600,
    val sessionId: String = "",
    val token: String = "",
    val user: ServerUser,
    val created: Boolean = false,
) {
    val effectiveAccessToken: String get() = accessToken.ifBlank { token }
}

@Serializable
data class RefreshResponse(
    val accessToken: String = "",
    val refreshToken: String = "",
    val expiresIn: Int = 3600,
    val sessionId: String = "",
    val token: String = "",
) {
    val effectiveAccessToken: String get() = accessToken.ifBlank { token }
}

@Serializable
data class ServerGameConfig(
    val turnHours: Double = 24.0,
    val players: Int? = null,
    val groups: List<List<String>>? = null,
    val public: Boolean = false,
    val joinHours: Double? = null,
)

@Serializable
data class ServerGameSummary(
    val id: String,
    val name: String,
    val status: String,
    val version: Int = 0,
    val turn_deadline: String? = null,
    val winner: String? = null,
    val config: ServerGameConfig = ServerGameConfig(),
    val active: String? = null,
    val round: JsonPrimitive? = null,
    val mine: List<String> = emptyList(),
) {
    val roundInt: Int? get() = round?.content?.toIntOrNull()
}

@Serializable
data class GamesListResponse(val games: List<ServerGameSummary> = emptyList())

@Serializable
data class CreateLobbyResponse(
    val id: String,
    val inviteCode: String = "",
    val groups: List<List<String>> = emptyList(),
)

@Serializable
data class JoinLobbyResponse(
    val id: String,
    val group: Int? = null,
    val started: Boolean = false,
)

@Serializable
data class MatchmakeResponse(
    val id: String,
    val created: Boolean = false,
    val started: Boolean = false,
    val group: Int? = null,
)

@Serializable
data class VersionResponse(val version: Int, val status: String = "active")

@Serializable
data class ServerSeatDto(
    val power: String,
    val kind: String,
    val userId: String? = null,
    val userName: String? = null,
    val handle: String? = null,
    val cpuFill: Boolean = false,
)

@Serializable
data class ServerGameDetail(
    val id: String,
    val name: String,
    val status: String,
    val version: Int = 0,
    val config: ServerGameConfig = ServerGameConfig(),
    val winner: String? = null,
    val inviteCode: String? = null,
    val hostId: String? = null,
    val deadline: String? = null,
    val mine: List<String> = emptyList(),
    val seats: List<ServerSeatDto> = emptyList(),
    val state: JsonElement? = null,
    val canUndo: Boolean = false,
)

data class ServerGameEnvelope(val raw: String, val detail: ServerGameDetail)

@Serializable
data class BlockedEntry(
    val id: String,
    val handle: String = "",
    val name: String = "Player",
    val avatar: String = "anchor",
) {
    val alias: String get() = name.ifBlank { handle.ifBlank { "Player" } }
}

@Serializable
data class BlocksResponse(val blocks: List<BlockedEntry> = emptyList())

@Serializable
data class FriendUser(
    val id: String,
    val handle: String,
    val name: String,
    val avatar: String = "anchor",
    val online: Boolean = false,
)

@Serializable
data class FriendsResponse(
    val friends: List<FriendUser> = emptyList(),
    val incoming: List<FriendUser> = emptyList(),
    val outgoing: List<FriendUser> = emptyList(),
)

@Serializable
data class SearchUserResponse(val user: FriendUser? = null)

@Serializable
data class GameInviteFrom(val handle: String? = null, val name: String? = null)

@Serializable
data class GameInviteDto(
    val id: String,
    val gameId: String,
    val name: String,
    val status: String,
    val group: Int = 0,
    val groupLabel: String = "",
    val from: GameInviteFrom = GameInviteFrom(),
)

@Serializable
data class InvitesResponse(val invites: List<GameInviteDto> = emptyList())

@Serializable
private data class UserResponse(val user: ServerUser)

/** HTTP client for `apps/server` built on `HttpURLConnection`, with single-flight token refresh on 401. */
class ServerClient(
    @Volatile var baseUrl: String,
    @Volatile var token: String? = null,
    @Volatile var refreshToken: String? = null,
    var deviceLabel: String = "Android",
    var onTokensUpdated: ((accessToken: String?, refreshToken: String?) -> Unit)? = null,
) {
    private val refreshMutex = Mutex()
    private val sessionGen = AtomicLong(0)

    fun setSession(accessToken: String?, refresh: String?) {
        sessionGen.incrementAndGet()
        token = accessToken
        refreshToken = refresh
    }

    fun clearSession() {
        sessionGen.incrementAndGet()
        token = null
        refreshToken = null
    }

    suspend fun refreshSession(): Boolean = tryRefresh(token)

    private fun deviceJson(): JsonObject = jsonObj("platform" to "android", "label" to deviceLabel.take(60))

    private suspend fun tryRefresh(failedAccessToken: String?): Boolean = refreshMutex.withLock {
        val startGen = sessionGen.get()
        // Another coroutine may have already rotated tokens while we waited for the lock.
        if (token != null && token != failedAccessToken) return true
        val rt = refreshToken
        if (rt.isNullOrBlank()) return false
        return try {
            val raw = executeRaw("POST", "/auth/refresh", jsonObj("refreshToken" to rt), authToken = null)
            val refreshed = EngineJson.decodeFromString<RefreshResponse>(raw)
            // If sign-out or a new sign-in ran while refresh was in flight, discard the stale rotation.
            if (sessionGen.get() != startGen) return false
            token = refreshed.effectiveAccessToken
            refreshToken = refreshed.refreshToken
            onTokensUpdated?.invoke(token, refreshToken)
            true
        } catch (e: ServerApiException) {
            if (e.status == 401 && sessionGen.get() == startGen) {
                token = null
                refreshToken = null
                onTokensUpdated?.invoke(null, null)
            }
            false
        } catch (c: CancellationException) {
            throw c
        } catch (_: Exception) {
            false
        }
    }

    private fun enc(segment: String): String = URLEncoder.encode(segment, "UTF-8").replace("+", "%20")

    private suspend fun executeRaw(
        method: String,
        path: String,
        body: JsonObject?,
        authToken: String?,
        baseUrlOverride: String? = null,
    ): String = withContext(Dispatchers.IO) {
        val fullUrl = (baseUrlOverride ?: baseUrl).trimEnd('/') + path
        if (method == "DELETE" && body != null) {
            // HttpURLConnection either rejects DELETE with body or silently turns it into POST; use HTTP/1.1 directly.
            return@withContext executeHttp11(method, fullUrl, body, authToken)
        }
        val url = URL(fullUrl)
        val conn = (url.openConnection() as HttpURLConnection)
        try {
            conn.requestMethod = method
        } catch (_: ProtocolException) {
            // Standard OpenJDK HttpURLConnection rejects PATCH; fall back to HTTP/1.1 socket (Android's supports PATCH natively).
            conn.disconnect()
            return@withContext executeHttp11(method, fullUrl, body, authToken)
        }
        conn.apply {
            connectTimeout = 10_000
            readTimeout = 20_000
            setRequestProperty("Accept", "application/json")
            authToken?.let { setRequestProperty("Authorization", "Bearer $it") }
            if (body != null) {
                doOutput = true
                setRequestProperty("Content-Type", "application/json")
            }
        }
        try {
            if (body != null) {
                OutputStreamWriter(conn.outputStream, Charsets.UTF_8).use {
                    it.write(EngineJson.encodeToString(body))
                }
            }
            val code = conn.responseCode
            val stream = if (code in 200..299) conn.inputStream else conn.errorStream
            val text = stream?.bufferedReader(Charsets.UTF_8)?.use { it.readText() } ?: "{}"
            if (code !in 200..299) {
                throw parseApiError(code, text, conn.getHeaderField("Retry-After"))
            }
            text
        } finally {
            conn.disconnect()
        }
    }

    private fun parseApiError(status: Int, bodyText: String, retryAfterHeader: String?): ServerApiException {
        val obj = runCatching { EngineJson.parseToJsonElement(bodyText).jsonObject }.getOrNull()
        val msg = obj?.get("error")?.jsonPrimitive?.contentOrNull ?: "Request failed ($status)"
        val suspended = obj?.get("suspended")?.jsonPrimitive?.booleanOrNull == true
        val errCode = obj?.get("code")?.jsonPrimitive?.contentOrNull
        val retryAfter = retryAfterHeader?.trim()?.toIntOrNull()?.coerceIn(1, 60)
        return ServerApiException(status, msg, suspended = suspended, code = errCode, retryAfterSec = retryAfter)
    }

    private fun executeHttp11(method: String, fullUrl: String, body: JsonObject?, authToken: String?): String {
        val uri = URI(fullUrl)
        val secure = uri.scheme.equals("https", ignoreCase = true)
        if (!BuildConfig.DEBUG) require(secure) { "HTTPS is required in release builds" }
        val host = uri.host ?: error("Missing host")
        val port = if (uri.port > 0) uri.port else if (secure) 443 else 80
        val target = (uri.rawPath?.ifEmpty { "/" } ?: "/") + (uri.rawQuery?.let { "?$it" } ?: "")
        val payload = body?.let { EngineJson.encodeToString(it).toByteArray(Charsets.UTF_8) } ?: ByteArray(0)
        val hostHeader = if ((secure && port == 443) || (!secure && port == 80)) host else "$host:$port"
        val sock = if (secure) {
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
        return sock.use { s ->
            s.soTimeout = 20_000
            val req = buildString {
                append(method).append(' ').append(target).append(" HTTP/1.1\r\n")
                append("Host: ").append(hostHeader).append("\r\n")
                append("Accept: application/json\r\n")
                append("Connection: close\r\n")
                if (authToken != null) append("Authorization: Bearer ").append(authToken).append("\r\n")
                if (body != null) {
                    append("Content-Type: application/json\r\n")
                    append("Content-Length: ").append(payload.size).append("\r\n")
                }
                append("\r\n")
            }
            val out = s.getOutputStream()
            out.write(req.toByteArray(Charsets.US_ASCII))
            if (payload.isNotEmpty()) out.write(payload)
            out.flush()

            val input = BufferedInputStream(s.getInputStream())
            val headerText = readHttpHeaders(input)
            val headers = headerText.split("\r\n")
            val code = headers.firstOrNull()?.split(" ")?.getOrNull(1)?.toIntOrNull() ?: 500
            val chunked = headers.any { it.startsWith("Transfer-Encoding:", ignoreCase = true) && it.contains("chunked", ignoreCase = true) }
            val contentLength = headers.firstOrNull { it.startsWith("Content-Length:", ignoreCase = true) }
                ?.substringAfter(":")?.trim()?.toIntOrNull()
            val bodyBytes = when {
                code == 204 || code == 304 -> ByteArray(0)
                chunked -> readChunkedBody(input)
                contentLength != null -> readExactBody(input, contentLength)
                else -> readBoundedUntilEof(input)
            }
            val text = String(bodyBytes, Charsets.UTF_8).ifBlank { "{}" }
            if (code !in 200..299) {
                val retryAfter = headers.firstOrNull { it.startsWith("Retry-After:", ignoreCase = true) }?.substringAfter(":")?.trim()
                throw parseApiError(code, text, retryAfter)
            }
            text
        }
    }

    private fun readHttpHeaders(input: InputStream): String {
        val buf = ByteArrayOutputStream()
        var matched = 0
        while (matched < 4) {
            val b = input.read()
            if (b == -1) break
            buf.write(b)
            matched = when {
                (matched == 0 || matched == 2) && b == '\r'.code -> matched + 1
                (matched == 1 || matched == 3) && b == '\n'.code -> matched + 1
                b == '\r'.code -> 1
                else -> 0
            }
            if (buf.size() > MAX_HTTP_HEADER_BYTES) error("HTTP response headers too large")
        }
        val raw = buf.toByteArray()
        val end = if (matched == 4 && raw.size >= 4) raw.size - 4 else raw.size
        return String(raw, 0, end, Charsets.ISO_8859_1)
    }

    private fun readExactBody(input: InputStream, length: Int): ByteArray {
        require(length in 0..MAX_HTTP_BODY_BYTES) { "HTTP response too large: $length" }
        val out = ByteArray(length)
        var off = 0
        while (off < length) {
            val n = input.read(out, off, length - off)
            if (n <= 0) break
            off += n
        }
        return if (off == length) out else out.copyOf(off)
    }

    private fun readChunkedBody(input: InputStream): ByteArray {
        val out = ByteArrayOutputStream()
        while (true) {
            val line = readAsciiLine(input) ?: break
            val size = line.substringBefore(';').trim().toIntOrNull(16) ?: break
            if (size == 0) break
            if (out.size() + size > MAX_HTTP_BODY_BYTES) error("HTTP chunked response too large")
            val chunk = readExactBody(input, size)
            out.write(chunk)
            readAsciiLine(input) // trailing CRLF after chunk
        }
        return out.toByteArray()
    }

    private fun readAsciiLine(input: InputStream): String? {
        val buf = ByteArrayOutputStream()
        var prevCr = false
        while (true) {
            val b = input.read()
            if (b == -1) return if (buf.size() == 0) null else buf.toString(Charsets.US_ASCII.name())
            if (prevCr && b == '\n'.code) {
                val raw = buf.toByteArray()
                return String(raw, 0, (raw.size - 1).coerceAtLeast(0), Charsets.US_ASCII)
            }
            prevCr = b == '\r'.code
            buf.write(b)
            if (buf.size() > MAX_HTTP_HEADER_BYTES) throw EOFException("HTTP line too long")
        }
    }

    private fun readBoundedUntilEof(input: InputStream): ByteArray {
        val out = ByteArrayOutputStream()
        val chunk = ByteArray(8192)
        while (true) {
            val n = input.read(chunk)
            if (n <= 0) break
            if (out.size() + n > MAX_HTTP_BODY_BYTES) error("HTTP response too large")
            out.write(chunk, 0, n)
        }
        return out.toByteArray()
    }

    private suspend fun request(method: String, path: String, body: JsonObject? = null, retried: Boolean = false): String {
        val usedToken = token
        return try {
            executeRaw(method, path, body, usedToken)
        } catch (e: ServerApiException) {
            if (e.status == 401 && !retried && !path.startsWith("/auth/") && tryRefresh(usedToken)) {
                request(method, path, body, retried = true)
            } else {
                throw e
            }
        }
    }

    // ---------- health & auth ----------

    suspend fun health(): Boolean = runSuspendCatching { request("GET", "/health"); true }.getOrDefault(false)

    suspend fun authConfig(): AuthConfig = EngineJson.decodeFromString(request("GET", "/auth/config"))

    suspend fun startEmailSignIn(email: String) {
        request("POST", "/auth/email/start", jsonObj("email" to email.trim()))
    }

    suspend fun verifyEmailCode(email: String, code: String): AuthResponse =
        EngineJson.decodeFromString(
            request("POST", "/auth/email/verify", jsonObj("email" to email.trim(), "code" to code.trim(), "device" to deviceJson())),
        )

    suspend fun signInWithGoogle(idToken: String, nonce: String? = null, name: String? = null): AuthResponse {
        val fields = mutableListOf<Pair<String, Any?>>("idToken" to idToken, "device" to deviceJson())
        if (!nonce.isNullOrBlank()) fields.add("nonce" to nonce)
        if (!name.isNullOrBlank()) fields.add("name" to name)
        return EngineJson.decodeFromString(request("POST", "/auth/google", jsonObj(*fields.toTypedArray())))
    }

    /**
     * Signs a device out on the server with tokens captured before the local sign-out: forgets its push token, then ends
     * the session (which also drops the device row). Access tokens last an hour, so after a 401 the captured refresh token
     * renews it once and both calls are made again; otherwise the session would live on and keep receiving pushes.
     * Nothing is written back to this client.
     */
    suspend fun signOutRemote(baseUrl: String, accessToken: String?, refreshToken: String?, deviceToken: String?) {
        suspend fun both(access: String?) {
            if (!deviceToken.isNullOrBlank()) executeRaw("DELETE", "/me/devices", jsonObj("token" to deviceToken), access, baseUrl)
            executeRaw("POST", "/auth/logout", jsonObj(), access, baseUrl)
        }
        runSuspendCatching {
            try {
                both(accessToken)
            } catch (e: ServerApiException) {
                if (e.status != 401 || refreshToken.isNullOrBlank()) throw e
                val raw = executeRaw("POST", "/auth/refresh", jsonObj("refreshToken" to refreshToken), authToken = null, baseUrlOverride = baseUrl)
                both(EngineJson.decodeFromString<RefreshResponse>(raw).effectiveAccessToken)
            }
        }
    }

    suspend fun logout(baseUrlOverride: String? = null, accessTokenOverride: String? = null) {
        runSuspendCatching {
            if (baseUrlOverride != null || accessTokenOverride != null) {
                executeRaw("POST", "/auth/logout", jsonObj(), accessTokenOverride ?: token, baseUrlOverride)
            } else {
                request("POST", "/auth/logout", jsonObj())
            }
        }
    }

    // ---------- account & profile ----------

    suspend fun me(): ServerUser =
        EngineJson.decodeFromString<UserResponse>(request("GET", "/me")).user

    suspend fun updateMe(
        name: String? = null,
        handle: String? = null,
        avatar: String? = null,
        notify: Boolean? = null,
        shareAnalytics: Boolean? = null,
        pushTeamChat: Boolean? = null,
        pushGlobalChat: Boolean? = null,
    ): ServerUser {
        val fields = mutableListOf<Pair<String, Any?>>()
        if (name != null) fields.add("name" to name)
        if (handle != null) fields.add("handle" to handle)
        if (avatar != null) fields.add("avatar" to avatar)
        if (notify != null) fields.add("notify" to notify)
        if (shareAnalytics != null) fields.add("shareAnalytics" to shareAnalytics)
        if (pushTeamChat != null) fields.add("pushTeamChat" to pushTeamChat)
        if (pushGlobalChat != null) fields.add("pushGlobalChat" to pushGlobalChat)
        return EngineJson.decodeFromString<UserResponse>(request("PATCH", "/me", jsonObj(*fields.toTypedArray()))).user
    }

    suspend fun deleteAccount() {
        request("DELETE", "/me")
    }

    suspend fun deleteSuspended(body: JsonObject) {
        executeRaw("POST", "/auth/delete-suspended", body, authToken = null)
    }

    suspend fun deleteSuspendedStatus(body: JsonObject): String {
        val raw = executeRaw("POST", "/auth/delete-suspended/status", body, authToken = null)
        return runCatching {
            EngineJson.parseToJsonElement(raw).jsonObject["status"]?.jsonPrimitive?.contentOrNull
        }.getOrNull() ?: "none"
    }

    // ---------- games, lobbies & matchmaking ----------

    suspend fun listGames(): List<ServerGameSummary> =
        EngineJson.decodeFromString<GamesListResponse>(request("GET", "/games")).games

    suspend fun createLobby(
        name: String,
        players: Int,
        hostGroup: Int,
        turnHours: Double,
        joinHours: Double = 24.0,
        toggles: Map<String, Boolean> = emptyMap(),
        inviteFriendIds: List<String> = emptyList(),
    ): CreateLobbyResponse {
        val fields = mutableListOf<Pair<String, Any?>>(
            "name" to name.trim().ifEmpty { "War ($players players)" },
            "players" to players,
            "hostGroup" to hostGroup,
            "turnHours" to turnHours,
            "joinHours" to joinHours,
            "toggles" to toggles,
        )
        if (inviteFriendIds.isNotEmpty()) fields.add("invite" to inviteFriendIds)
        return EngineJson.decodeFromString(request("POST", "/lobbies", jsonObj(*fields.toTypedArray())))
    }

    suspend fun joinLobbyByCode(code: String, group: Int? = null): JoinLobbyResponse {
        val fields = mutableListOf<Pair<String, Any?>>("code" to code.trim())
        if (group != null) fields.add("group" to group)
        return try {
            EngineJson.decodeFromString(request("POST", "/lobbies/join", jsonObj(*fields.toTypedArray())))
        } catch (e: ServerApiException) {
            // Fallback for older per-power games created via POST /games
            if (e.status == 409 && e.message?.contains("older per-power", ignoreCase = true) == true) {
                val res = EngineJson.parseToJsonElement(request("POST", "/games/join", jsonObj("code" to code.trim()))).jsonObject
                JoinLobbyResponse(id = res["id"]?.jsonPrimitive?.contentOrNull ?: "", started = false)
            } else {
                throw e
            }
        }
    }

    suspend fun matchmake(players: Int): MatchmakeResponse =
        EngineJson.decodeFromString(request("POST", "/matchmaking", jsonObj("players" to players)))

    suspend fun getGameEnvelope(id: String): ServerGameEnvelope {
        val raw = request("GET", "/games/${enc(id)}")
        return ServerGameEnvelope(raw, EngineJson.decodeFromString(raw))
    }

    suspend fun getGame(id: String): ServerGameDetail = getGameEnvelope(id).detail

    suspend fun getVersion(id: String): VersionResponse =
        EngineJson.decodeFromString(request("GET", "/games/${enc(id)}/version"))

    suspend fun startLobbyNowEnvelope(id: String): ServerGameEnvelope {
        val raw = request("POST", "/games/${enc(id)}/start-now", jsonObj())
        return ServerGameEnvelope(raw, EngineJson.decodeFromString(raw))
    }

    suspend fun startLobbyNow(id: String): ServerGameDetail = startLobbyNowEnvelope(id).detail

    suspend fun sendActionEnvelope(id: String, action: JsonElement, version: Int? = null, requestId: String? = null, expect: JsonElement? = null): ServerGameEnvelope {
        val fields = mutableListOf<Pair<String, Any?>>("action" to action)
        if (version != null) fields.add("version" to version)
        if (!requestId.isNullOrBlank()) fields.add("requestId" to requestId)
        if (expect != null) fields.add("expect" to expect)
        val raw = request("POST", "/games/${enc(id)}/action", jsonObj(*fields.toTypedArray()))
        return ServerGameEnvelope(raw, EngineJson.decodeFromString(raw))
    }

    suspend fun sendAction(id: String, action: JsonElement, version: Int? = null, requestId: String? = null): ServerGameDetail =
        sendActionEnvelope(id, action, version, requestId).detail

    /** With a [requestId], a retried undo is applied once (`POST /games/:id/undo {requestId}`). */
    suspend fun undoEnvelope(id: String, requestId: String? = null): ServerGameEnvelope {
        val body = if (requestId.isNullOrBlank()) jsonObj() else jsonObj("requestId" to requestId)
        val raw = request("POST", "/games/${enc(id)}/undo", body)
        return ServerGameEnvelope(raw, EngineJson.decodeFromString(raw))
    }

    suspend fun undo(id: String): ServerGameDetail = undoEnvelope(id).detail

    suspend fun leaveGame(id: String) {
        request("POST", "/games/${enc(id)}/leave", jsonObj())
    }

    // ---------- safety: blocks & reports ----------

    suspend fun getBlocks(): List<BlockedEntry> =
        EngineJson.decodeFromString<BlocksResponse>(request("GET", "/blocks")).blocks

    suspend fun blockUser(userId: String) {
        request("POST", "/blocks", jsonObj("userId" to userId))
    }

    suspend fun blockByGamePower(gameId: String, power: String) {
        request("POST", "/blocks", jsonObj("game" to gameId, "power" to power))
    }

    suspend fun unblockUser(userId: String) {
        request("DELETE", "/blocks/${enc(userId)}")
    }

    suspend fun reportChatMessage(gameId: String, messageId: Int, reason: String = "in-game report") {
        request("POST", "/games/${enc(gameId)}/report", jsonObj("messageId" to messageId, "reason" to reason))
    }

    // ---------- friends & invites ----------

    suspend fun getFriends(): FriendsResponse =
        EngineJson.decodeFromString(request("GET", "/friends"))

    suspend fun searchUser(handle: String): FriendUser? =
        EngineJson.decodeFromString<SearchUserResponse>(
            request("GET", "/users/search?handle=${URLEncoder.encode(handle.trim(), "UTF-8")}"),
        ).user

    suspend fun addFriend(handle: String) {
        request("POST", "/friends", jsonObj("handle" to handle.trim()))
    }

    suspend fun acceptFriend(userId: String) {
        request("POST", "/friends/${enc(userId)}/accept", jsonObj())
    }

    suspend fun removeFriend(userId: String) {
        request("DELETE", "/friends/${enc(userId)}")
    }

    suspend fun getInvites(): List<GameInviteDto> =
        EngineJson.decodeFromString<InvitesResponse>(request("GET", "/invites")).invites

    suspend fun sendGameInvite(gameId: String, handleOrUserId: String, byHandle: Boolean = true) {
        val body = if (byHandle) jsonObj("handle" to handleOrUserId.trim()) else jsonObj("userId" to handleOrUserId)
        request("POST", "/games/${enc(gameId)}/invites", body)
    }

    suspend fun acceptInvite(inviteId: String): JoinLobbyResponse =
        EngineJson.decodeFromString(request("POST", "/invites/${enc(inviteId)}/accept", jsonObj()))

    suspend fun declineInvite(inviteId: String) {
        request("POST", "/invites/${enc(inviteId)}/decline", jsonObj())
    }

    // ---------- push notifications ----------

    suspend fun registerDevice(deviceToken: String) {
        request("POST", "/me/devices", jsonObj("token" to deviceToken, "platform" to "android"))
    }

    suspend fun unregisterDevice(deviceToken: String, baseUrlOverride: String? = null, accessTokenOverride: String? = null) {
        runSuspendCatching {
            val body = jsonObj("token" to deviceToken)
            if (baseUrlOverride != null || accessTokenOverride != null) {
                executeRaw("DELETE", "/me/devices", body, accessTokenOverride ?: this.token, baseUrlOverride)
            } else {
                request("DELETE", "/me/devices", body)
            }
        }
    }

    companion object {
        private const val MAX_HTTP_HEADER_BYTES = 16 * 1024
        private const val MAX_HTTP_BODY_BYTES = 4 * 1024 * 1024
    }
}
