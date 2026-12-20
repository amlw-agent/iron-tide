package com.johntyler.irontide.online

import android.content.Context
import android.os.Build
import com.johntyler.irontide.BuildConfig
import com.johntyler.irontide.engine.EngineJson
import com.johntyler.irontide.engine.GameStore
import com.johntyler.irontide.engine.OnlineVM
import com.johntyler.irontide.engine.jsonObj
import com.johntyler.irontide.engine.runSuspendCatching
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.isActive
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import java.io.IOException

data class OnlineRow(
    val id: String,
    val title: String,
    val status: String,
    val yourTurn: Boolean,
    val isLobby: Boolean,
    val finished: Boolean,
    val inviteCode: String? = null,
    val round: Int? = null,
) {
    val rank: Int get() = when { yourTurn -> 0; isLobby -> 1; !finished -> 2; else -> 3 }
}

sealed interface SuspendedMethod {
    data object Google : SuspendedMethod
    data class Email(val email: String) : SuspendedMethod
}

data class OnlineUiState(
    val serverUrl: String = BuildConfig.DEFAULT_SERVER_URL,
    val user: ServerUser? = null,
    val authConfig: AuthConfig = AuthConfig(),
    val emailSentTo: String? = null,
    val loading: Boolean = false,
    val sending: Boolean = false,
    val sendFailed: Boolean = false,
    val rows: List<OnlineRow> = emptyList(),
    val invites: List<GameInviteDto> = emptyList(),
    val friends: FriendsResponse = FriendsResponse(),
    val blockedUsers: List<BlockedEntry> = emptyList(),
    val blockedIds: Set<String> = emptySet(),
    val openLobby: ServerGameDetail? = null,
    val pendingInviteCode: String? = null,
    val confirmJoinCode: String? = null,
    val suspendedMethod: SuspendedMethod? = null,
    val statusNote: String? = null,
)

/**
 * Coordinates online play with `apps/server`: auth, lobbies, friends, WebSocket/push sync,
 * and draining `game.online.outbox` through the engine bridge's `serverView`/`ack` protocol.
 */
class OnlineService(
    context: Context,
    private val store: GameStore,
    private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate),
) {
    private val appContext = context.applicationContext
    private val prefs = appContext.getSharedPreferences("irontide_online", Context.MODE_PRIVATE)
    private val tokenStore = TokenStore(appContext)
    private val initialUrl = (prefs.getString(KEY_SERVER_URL, null) ?: BuildConfig.DEFAULT_SERVER_URL).let { url ->
        if (!BuildConfig.DEBUG && !url.startsWith("https://")) BuildConfig.DEFAULT_SERVER_URL else url
    }
    private val initialToken = tokenStore.getAccessToken()
    private val initialRefresh = tokenStore.getRefreshToken()

    val client = ServerClient(
        baseUrl = initialUrl,
        token = initialToken,
        refreshToken = initialRefresh,
        deviceLabel = "${Build.MANUFACTURER} ${Build.MODEL}".trim().ifBlank { "Android" },
        onTokensUpdated = { access, refresh ->
            // Commit rotated tokens synchronously on the calling IO thread so a process death cannot lose them.
            tokenStore.saveTokens(access, refresh)
            if (access == null) {
                scope.launch {
                    _state.update { it.copy(user = null, rows = emptyList(), openLobby = null) }
                }
            }
        },
    )

    private val _state = MutableStateFlow(OnlineUiState(serverUrl = initialUrl))
    val state: StateFlow<OnlineUiState> = _state.asStateFlow()

    // Owned by Main dispatcher (`scope`); `openGameId` is volatile for reads from FCM worker threads.
    private val sendMutex = Mutex()
    private val pendingOutbox = ArrayDeque<OnlineVM.Outgoing>()
    private var lastQueuedSeq: Int = 0
    @Volatile
    private var openGameId: String? = null
    private var openGameVersion: Int = -1
    private var openGameStatus: String? = null
    private var openGameActive: String? = null
    private var dirtyGameId: String? = null
    private var openGameJob: Job? = null
    private var gamePushJob: Job? = null
    private var pendingOpenGameId: String? = null
    private var socketJob: Job? = null
    private var pollJob: Job? = null

    private val realtime = RealtimeSocket(
        baseUrlProvider = { client.baseUrl },
        tokenProvider = { client.token },
        onGameUpdate = { gid, ver -> handleGamePush(gid, ver) },
        onUserEvent = { withContext(Dispatchers.Main.immediate) { refresh() } },
        onAuthExpired = { client.refreshSession() },
    )

    init {
        store.onOutbox = { gameId, items -> enqueueOutbox(gameId, items) }
        store.onEngineRecovered = { gameId -> openGame(gameId) }
        PushManager.ensureChannels(appContext)
        PushManager.onNewToken = { tok ->
            scope.launch { registerPushToken(tok) }
        }
        PushManager.onForegroundPush = { kind, gameId ->
            scope.launch { refresh() }
            kind == "chat" && !gameId.isNullOrBlank() && openGameId == gameId && !store.state.value.atHome
        }
    }

    fun startOnLaunch() {
        loadAuthConfig()
        if (!client.token.isNullOrBlank() || !client.refreshToken.isNullOrBlank()) {
            scope.launch {
                runSuspendCatching { client.me() }
                    .onSuccess { user ->
                        _state.update { it.copy(user = user, statusNote = null) }
                        refresh()
                        startRealtime()
                        syncPushToken()
                        consumePendingInvite()
                        consumePendingOpenGame()
                    }
                    .onFailure {
                        _state.update { it.copy(statusNote = "Offline or server unreachable.") }
                    }
            }
        }
    }

    fun loadAuthConfig() {
        scope.launch {
            runSuspendCatching { client.authConfig() }
                .onSuccess { cfg -> _state.update { it.copy(authConfig = cfg) } }
        }
    }

    fun setServerUrl(url: String) {
        val clean = url.trim().trimEnd('/')
        if (clean.isEmpty() || clean == client.baseUrl) return
        if (!BuildConfig.DEBUG && !clean.startsWith("https://")) {
            store.showToast("Server URL must use https://")
            return
        }
        // Best-effort unregister FCM + logout on the previous server before switching endpoints.
        signOut(notifyServer = true)
        client.baseUrl = clean
        prefs.edit().putString(KEY_SERVER_URL, clean).apply()
        _state.update { it.copy(serverUrl = clean, authConfig = AuthConfig(), statusNote = null, emailSentTo = null) }
        loadAuthConfig()
    }

    fun startEmailSignIn(email: String, onSent: () -> Unit = {}) {
        val clean = email.trim().lowercase()
        if (clean.isEmpty()) return
        scope.launch {
            _state.update { it.copy(loading = true, statusNote = null) }
            runSuspendCatching { client.startEmailSignIn(clean) }
                .onSuccess {
                    _state.update { it.copy(loading = false, emailSentTo = clean, statusNote = "Check your email for a 6-digit sign-in code.") }
                    onSent()
                }
                .onFailure { err ->
                    _state.update { it.copy(loading = false, statusNote = err.message) }
                    store.showToast(err.message ?: "Couldn't send sign-in code")
                }
        }
    }

    fun resetEmailStep() {
        _state.update { it.copy(emailSentTo = null, statusNote = null) }
    }

    fun verifyEmailCode(email: String, code: String, onSuccess: () -> Unit = {}) {
        scope.launch {
            _state.update { it.copy(loading = true, statusNote = null) }
            runSuspendCatching { client.verifyEmailCode(email, code) }
                .onSuccess { auth ->
                    persistAuth(auth)
                    onSignedIn(onSuccess)
                }
                .onFailure { err ->
                    if (err is ServerApiException && err.status == 403 && err.suspended) {
                        _state.update { it.copy(loading = false, emailSentTo = null, statusNote = null, suspendedMethod = SuspendedMethod.Email(email.trim().lowercase())) }
                    } else {
                        _state.update { it.copy(loading = false, statusNote = err.message) }
                        store.showToast(err.message ?: "Invalid or expired code")
                    }
                }
        }
    }

    fun startGoogleSignIn(activityContext: Context, onSuccess: () -> Unit = {}) {
        scope.launch {
            _state.update { it.copy(loading = true, statusNote = null) }
            val clientId = _state.value.authConfig.google?.clientId
                ?: runSuspendCatching { client.authConfig() }
                    .onSuccess { cfg -> _state.update { it.copy(authConfig = cfg) } }
                    .getOrNull()?.google?.clientId
            if (clientId.isNullOrBlank()) {
                _state.update { it.copy(loading = false, statusNote = "Google sign-in isn't enabled on this server. Use email code below.") }
                return@launch
            }
            val result = GoogleSignInHelper.signIn(activityContext, clientId)
            result.onSuccess { cred ->
                runSuspendCatching { client.signInWithGoogle(cred.idToken, cred.nonce) }
                    .onSuccess { auth ->
                        persistAuth(auth)
                        onSignedIn(onSuccess)
                    }
                    .onFailure { err ->
                        if (err is ServerApiException && err.status == 403 && err.suspended) {
                            _state.update { it.copy(loading = false, statusNote = null, suspendedMethod = SuspendedMethod.Google) }
                        } else {
                            _state.update { it.copy(loading = false, statusNote = err.message) }
                            store.showToast(err.message ?: "Google sign-in failed")
                        }
                    }
            }.onFailure { err ->
                val userCancelled = err is androidx.credentials.exceptions.GetCredentialCancellationException &&
                    err.message?.contains("reauth", ignoreCase = true) != true
                val msg = when {
                    userCancelled -> null
                    err.message?.contains("reauth", ignoreCase = true) == true ->
                        "Google sign-in isn't available right now — use an emailed code below."
                    err is androidx.credentials.exceptions.NoCredentialException ->
                        "No Google account is available on this device — use emailed code below."
                    err is androidx.credentials.exceptions.GetCredentialUnsupportedException ->
                        "Google sign-in isn't supported on this device — use emailed code below."
                    else -> "Google sign-in unavailable — use emailed code below."
                }
                _state.update { it.copy(loading = false, statusNote = msg) }
                if (msg != null) store.showToast(msg)
            }
        }
    }

    fun updateProfile(
        name: String? = null,
        handle: String? = null,
        notify: Boolean? = null,
        shareAnalytics: Boolean? = null,
        pushTeamChat: Boolean? = null,
        pushGlobalChat: Boolean? = null,
        onSaved: () -> Unit = {},
    ) {
        scope.launch {
            _state.update { it.copy(loading = true, statusNote = null) }
            runSuspendCatching {
                client.updateMe(
                    name = name,
                    handle = handle,
                    notify = notify,
                    shareAnalytics = shareAnalytics,
                    pushTeamChat = pushTeamChat,
                    pushGlobalChat = pushGlobalChat,
                )
            }
                .onSuccess { user ->
                    _state.update { it.copy(user = user, loading = false, statusNote = null) }
                    store.showToast("Profile updated.")
                    onSaved()
                }
                .onFailure { err ->
                    _state.update { it.copy(loading = false, statusNote = err.message) }
                    store.showToast(err.message ?: "Couldn't update profile")
                }
        }
    }

    fun deleteAccount(onDeleted: () -> Unit = {}) {
        scope.launch {
            _state.update { it.copy(loading = true, statusNote = null) }
            runSuspendCatching { client.deleteAccount() }
                .onSuccess {
                    signOut(notifyServer = false)
                    _state.update { it.copy(loading = false) }
                    store.showToast("Account deleted.")
                    onDeleted()
                }
                .onFailure { err ->
                    _state.update { it.copy(loading = false, statusNote = err.message) }
                    store.showToast(err.message ?: "Couldn't delete account")
                }
        }
    }

    fun signOut(notifyServer: Boolean = true) {
        // Capture endpoint and tokens before clearing local state for the async logout request.
        val oldBaseUrl = client.baseUrl
        val oldAccess = client.token
        val oldRefresh = client.refreshToken
        val oldFcm = prefs.getString(KEY_FCM_TOKEN, null)
        if (notifyServer && (!oldAccess.isNullOrBlank() || !oldRefresh.isNullOrBlank())) {
            scope.launch { client.signOutRemote(oldBaseUrl, oldAccess, oldRefresh, oldFcm) }
        }
        socketJob?.cancel()
        socketJob = null
        pollJob?.cancel()
        pollJob = null
        realtime.clearSubscriptions()
        closeActiveGame()
        client.clearSession()
        tokenStore.clearTokens()
        PushManager.setAutoInitEnabled(appContext, false)
        prefs.edit().remove(KEY_FCM_TOKEN).apply()
        _state.update {
            it.copy(
                user = null,
                emailSentTo = null,
                sendFailed = false,
                rows = emptyList(),
                invites = emptyList(),
                friends = FriendsResponse(),
                blockedUsers = emptyList(),
                blockedIds = emptySet(),
                openLobby = null,
            )
        }
    }

    fun dismissSuspended() {
        _state.update { it.copy(suspendedMethod = null, emailSentTo = null, statusNote = null) }
    }

    fun promptJoinCode(code: String) {
        val clean = code.trim()
        if (clean.isEmpty()) return
        _state.update { it.copy(confirmJoinCode = clean) }
    }

    fun dismissJoinPrompt() {
        _state.update { it.copy(confirmJoinCode = null) }
    }

    fun confirmJoinPrompt() {
        val code = _state.value.confirmJoinCode ?: return
        _state.update { it.copy(confirmJoinCode = null) }
        joinByCode(code)
    }

    private fun persistAuth(auth: AuthResponse) {
        val access = auth.effectiveAccessToken
        val refresh = auth.refreshToken.ifBlank { null }
        client.setSession(access, refresh)
        tokenStore.saveTokens(access, refresh)
        _state.update { it.copy(user = auth.user, loading = false, emailSentTo = null, statusNote = null, suspendedMethod = null) }
    }

    private fun onSignedIn(onSuccess: () -> Unit) {
        refresh()
        startRealtime()
        syncPushToken()
        consumePendingInvite()
        consumePendingOpenGame()
        onSuccess()
    }

    fun openGameFromNotification(gameId: String) {
        val clean = gameId.trim()
        if (clean.isEmpty()) return
        if (_state.value.user != null) {
            openGame(clean)
        } else {
            pendingOpenGameId = clean
        }
    }

    fun onNotificationTap(kind: String?, gameId: String?) {
        if (!gameId.isNullOrBlank()) {
            openGameFromNotification(gameId)
        } else if (kind == "friends") {
            refresh()
        }
    }

    fun onAppResumed() {
        if (_state.value.user != null) {
            refresh()
        }
    }

    private fun consumePendingOpenGame() {
        val gid = pendingOpenGameId ?: return
        pendingOpenGameId = null
        openGame(gid)
    }

    private fun syncPushToken() {
        scope.launch {
            val tok = PushManager.fetchFcmToken(appContext) ?: return@launch
            registerPushToken(tok)
        }
    }

    private suspend fun registerPushToken(token: String) {
        if (client.token.isNullOrBlank() || token.isBlank()) return
        runSuspendCatching { client.registerDevice(token) }
            .onSuccess { prefs.edit().putString(KEY_FCM_TOKEN, token).apply() }
    }

    private fun consumePendingInvite() {
        val code = _state.value.pendingInviteCode ?: return
        _state.update { it.copy(pendingInviteCode = null) }
        joinByCode(code)
    }

    fun refresh() {
        if (client.token.isNullOrBlank()) return
        scope.launch {
            _state.update { it.copy(loading = true) }
            runSuspendCatching {
                val games = client.listGames()
                val invites = runSuspendCatching { client.getInvites() }.getOrDefault(emptyList())
                val friends = runSuspendCatching { client.getFriends() }.getOrDefault(FriendsResponse())
                val blocks = runSuspendCatching { client.getBlocks() }.getOrDefault(emptyList())
                Triple(games, invites, friends to blocks)
            }.onSuccess { (games, invites, social) ->
                val (friends, blocks) = social
                val rows = games.map { g ->
                    val isLobby = g.status == "lobby"
                    val finished = g.status == "finished"
                    val yourTurn = g.status == "active" && g.active != null && g.active in g.mine
                    val status = when {
                        isLobby -> "Lobby · waiting for players"
                        finished -> "Finished · ${g.winner ?: "draw"}"
                        yourTurn -> "Your turn · Round ${g.roundInt ?: 1}"
                        else -> "Waiting for ${g.active?.let { store.powerName(it) } ?: "opponent"}"
                    }
                    OnlineRow(g.id, g.name, status, yourTurn, isLobby, finished, null, g.roundInt)
                }.sortedBy { it.rank }
                _state.update {
                    it.copy(
                        loading = false,
                        rows = rows,
                        invites = invites,
                        friends = friends,
                        blockedUsers = blocks,
                        blockedIds = blocks.map { b -> b.id }.toSet(),
                    )
                }
            }.onFailure { err ->
                _state.update { it.copy(loading = false, statusNote = err.message) }
            }
        }
    }

    fun createLobby(
        name: String,
        players: Int,
        hostGroup: Int,
        turnHours: Double,
        toggles: Map<String, Boolean>,
        inviteFriendIds: List<String> = emptyList(),
        onDone: (String) -> Unit = {},
    ) {
        scope.launch {
            runSuspendCatching { client.createLobby(name, players, hostGroup, turnHours, toggles = toggles, inviteFriendIds = inviteFriendIds) }
                .onSuccess { res ->
                    store.showToast("Lobby created · code ${res.inviteCode}")
                    refresh()
                    openGame(res.id)
                    onDone(res.inviteCode)
                }
                .onFailure { store.showToast(it.message ?: "Couldn't create lobby") }
        }
    }

    fun findGame(players: Int = 2) {
        scope.launch {
            runSuspendCatching { client.matchmake(players) }
                .onSuccess { res ->
                    refresh()
                    openGame(res.id)
                    if (!res.started) store.showToast("Opened a public lobby — waiting for opponent…")
                }
                .onFailure { store.showToast(it.message ?: "Matchmaking failed") }
        }
    }

    fun joinByCode(code: String, onJoined: () -> Unit = {}) {
        val clean = code.trim()
        if (clean.isEmpty()) return
        if (_state.value.user == null) {
            _state.update { it.copy(pendingInviteCode = clean) }
            if (client.token.isNullOrBlank() && client.refreshToken.isNullOrBlank()) {
                store.showToast("Sign in to join invite $clean")
            }
            return
        }
        scope.launch {
            runSuspendCatching { client.joinLobbyByCode(clean) }
                .onSuccess { res ->
                    refresh()
                    openGame(res.id)
                    onJoined()
                }
                .onFailure { store.showToast(it.message ?: "Couldn't join game") }
        }
    }

    fun openGame(id: String) {
        openGameJob?.cancel()
        openGameJob = scope.launch {
            runSuspendCatching { client.getGameEnvelope(id) }
                .onSuccess { env ->
                    val prevId = openGameId
                    if (prevId != null && prevId != id) {
                        realtime.unsubscribe(prevId)
                    }
                    openGameId = id
                    openGameVersion = env.detail.version
                    lastQueuedSeq = 0
                    pendingOutbox.clear()
                    realtime.subscribe(id)
                    if (env.detail.state == null || env.detail.status == "lobby") {
                        store.goHome()
                        _state.update { it.copy(openLobby = env.detail) }
                    } else {
                        _state.update { it.copy(openLobby = null) }
                        syncToStore(env, ack = 0, reveal = true)
                    }
                }
                .onFailure { store.showToast(it.message ?: "Couldn't open match") }
        }
    }

    fun startLobbyNow(id: String) {
        scope.launch {
            runSuspendCatching { client.startLobbyNowEnvelope(id) }
                .onSuccess { env ->
                    _state.update { it.copy(openLobby = null) }
                    openGameId = id
                    lastQueuedSeq = 0
                    pendingOutbox.clear()
                    syncToStore(env, ack = 0, reveal = true)
                    refresh()
                }
                .onFailure { store.showToast(it.message ?: "Couldn't start game") }
        }
    }

    fun closeLobbyModal() {
        val lobbyId = _state.value.openLobby?.id
        if (lobbyId != null && openGameId == lobbyId) {
            realtime.unsubscribe(lobbyId)
            openGameId = null
            openGameVersion = -1
        }
        _state.update { it.copy(openLobby = null) }
    }

    fun leaveGame(id: String) {
        scope.launch {
            runSuspendCatching { client.leaveGame(id) }
                .onSuccess {
                    if (openGameId == id) closeActiveGame()
                    if (_state.value.openLobby?.id == id) _state.update { it.copy(openLobby = null) }
                    store.showToast("You left the game.")
                    refresh()
                }
                .onFailure { store.showToast(it.message ?: "Couldn't leave game") }
        }
    }

    fun closeActiveGame() {
        openGameJob?.cancel()
        openGameJob = null
        gamePushJob?.cancel()
        gamePushJob = null
        openGameId?.let { realtime.unsubscribe(it) }
        openGameId = null
        openGameVersion = -1
        lastQueuedSeq = 0
        pendingOutbox.clear()
        _state.update { it.copy(openLobby = null, sendFailed = false) }
    }

    // ---------- safety ----------

    fun blockPower(power: String, alias: String? = null) {
        val gid = openGameId ?: return
        scope.launch {
            runSuspendCatching { client.blockByGamePower(gid, power) }
                .onSuccess {
                    store.showToast("${alias ?: "Player"} blocked.")
                    refresh()
                    runSuspendCatching { client.getGameEnvelope(gid) }.onSuccess { env ->
                        if (openGameId == gid && env.detail.state != null) syncToStore(env, ack = 0, reveal = false)
                    }
                }
                .onFailure { store.showToast(it.message ?: "Couldn't block player") }
        }
    }

    fun unblockUser(userId: String) {
        scope.launch {
            runSuspendCatching { client.unblockUser(userId) }
                .onSuccess {
                    _state.update { cur ->
                        cur.copy(
                            blockedUsers = cur.blockedUsers.filterNot { it.id == userId },
                            blockedIds = cur.blockedIds - userId,
                        )
                    }
                    store.showToast("Player unblocked.")
                    openGameId?.let { gid ->
                        runSuspendCatching { client.getGameEnvelope(gid) }.onSuccess { env ->
                            if (openGameId == gid && env.detail.state != null) syncToStore(env, ack = 0, reveal = false)
                        }
                    }
                }
                .onFailure { store.showToast(it.message ?: "Couldn't unblock player") }
        }
    }

    fun reportMessage(messageId: Int, reason: String = "in-game report") {
        val gid = openGameId ?: return
        scope.launch {
            runSuspendCatching { client.reportChatMessage(gid, messageId, reason) }
                .onSuccess { store.showToast("Report submitted.") }
                .onFailure { store.showToast(it.message ?: "Couldn't submit report") }
        }
    }

    // ---------- friends & invites ----------

    fun addFriend(handle: String) {
        scope.launch {
            runSuspendCatching { client.addFriend(handle) }
                .onSuccess {
                    store.showToast("Friend request sent.")
                    refresh()
                }
                .onFailure { store.showToast(it.message ?: "Couldn't add friend") }
        }
    }

    fun acceptFriend(userId: String) {
        scope.launch {
            runSuspendCatching { client.acceptFriend(userId) }
                .onSuccess { refresh() }
                .onFailure { store.showToast(it.message ?: "Couldn't accept friend") }
        }
    }

    fun removeFriend(userId: String) {
        scope.launch {
            runSuspendCatching { client.removeFriend(userId) }
                .onSuccess { refresh() }
                .onFailure { store.showToast(it.message ?: "Couldn't remove friend") }
        }
    }

    fun inviteFriendToGame(gameId: String, handle: String) {
        scope.launch {
            runSuspendCatching { client.sendGameInvite(gameId, handle, byHandle = true) }
                .onSuccess { store.showToast("Invite sent to @$handle") }
                .onFailure { store.showToast(it.message ?: "Couldn't send invite") }
        }
    }

    fun acceptInvite(inviteId: String) {
        scope.launch {
            runSuspendCatching { client.acceptInvite(inviteId) }
                .onSuccess { res ->
                    refresh()
                    openGame(res.id)
                }
                .onFailure { store.showToast(it.message ?: "Couldn't accept invite") }
        }
    }

    fun declineInvite(inviteId: String) {
        scope.launch {
            runSuspendCatching { client.declineInvite(inviteId) }
                .onSuccess { refresh() }
                .onFailure { store.showToast(it.message ?: "Couldn't decline invite") }
        }
    }

    // ---------- bridge serverView sync & outbox ----------

    private fun syncToStore(env: ServerGameEnvelope, ack: Int, reveal: Boolean) {
        if (env.detail.state == null) return
        openGameVersion = env.detail.version
        openGameStatus = env.detail.status
        openGameActive = env.detail.state.jsonObject["active"]?.jsonPrimitive?.contentOrNull
        val event = jsonObj("kind" to "serverView", "view" to env.raw, "ack" to ack)
        if (reveal) store.openFromOnline(event) else store.send(event)
    }

    private fun enqueueOutbox(gameId: String, items: List<OnlineVM.Outgoing>) {
        if (openGameId != gameId || items.isEmpty()) return
        var added = false
        for (item in items) {
            if (item.seq > lastQueuedSeq) {
                lastQueuedSeq = item.seq
                pendingOutbox.addLast(item)
                added = true
            }
        }
        if (added) drainOutbox()
    }

    fun retryOutbox() {
        if (pendingOutbox.isEmpty()) {
            _state.update { it.copy(sendFailed = false) }
            openGameId?.let { scheduleGamePush(it, delayMs = 0L) }
            return
        }
        _state.update { it.copy(sendFailed = false) }
        drainOutbox()
    }

    private fun drainOutbox() {
        val id = openGameId ?: return
        scope.launch {
            sendMutex.withLock {
                if (pendingOutbox.isEmpty()) return@withLock
                _state.update { it.copy(sending = true, sendFailed = false) }
                var currentItem: OnlineVM.Outgoing? = null
                try {
                    while (pendingOutbox.isNotEmpty()) {
                        if (openGameId != id) {
                            pendingOutbox.clear()
                            return@withLock
                        }
                        val item = pendingOutbox.first()
                        currentItem = item
                        val updated = sendOutboxItemWithRetry(id, item)
                        pendingOutbox.removeFirst()
                        currentItem = null
                        if (updated == null) continue
                        if (openGameId == id) {
                            val prevActive = openGameActive
                            val prevStatus = openGameStatus
                            syncToStore(updated, ack = item.seq, reveal = false)
                            if (openGameActive != prevActive || openGameStatus != prevStatus) {
                                refresh()
                            }
                        }
                    }
                } catch (e: CancellationException) {
                    throw e
                } catch (e: Exception) {
                    val transient = e is IOException || (e is ServerApiException && (e.status == 429 || e.status >= 500))
                    if (transient && currentItem != null && currentItem.requestId.isNotBlank()) {
                        // Keep the idempotent item at the head of the queue so Retry re-sends it safely.
                        _state.update { it.copy(sendFailed = true) }
                        val offline = store.state.value.game?.online?.offline
                        store.showToast(offline?.title ?: "Couldn't reach the server — tap Retry.")
                    } else {
                        pendingOutbox.clear()
                        _state.update { it.copy(sendFailed = false) }
                        store.send(jsonObj("kind" to "serverFailed", "message" to (e.message ?: "Sync error; refreshing")))
                        val recovered = runSuspendCatching { client.getGameEnvelope(id) }.onSuccess { env ->
                            if (openGameId == id && env.detail.state != null) syncToStore(env, ack = 0, reveal = false)
                        }.isSuccess
                        if (!recovered && openGameId == id) {
                            scheduleGamePush(id, delayMs = 2_500L)
                        }
                    }
                } finally {
                    _state.update { it.copy(sending = false) }
                    val pendingGid = dirtyGameId
                    if (pendingGid != null && pendingGid == openGameId && pendingOutbox.isEmpty()) {
                        dirtyGameId = null
                        scheduleGamePush(pendingGid, delayMs = 200L)
                    }
                }
            }
        }
    }

    private suspend fun sendOutboxItemWithRetry(gameId: String, item: OnlineVM.Outgoing): ServerGameEnvelope? {
        suspend fun attempt(): ServerGameEnvelope? = when (item.kind) {
            "action" -> {
                val actionJson = item.action?.let { EngineJson.parseToJsonElement(it) } ?: JsonNull
                val expectJson = item.expect?.let { EngineJson.parseToJsonElement(it) }
                client.sendActionEnvelope(gameId, actionJson, requestId = item.requestId, expect = expectJson)
            }
            "undo" -> client.undoEnvelope(gameId, requestId = item.requestId)
            else -> null
        }
        return try {
            attempt()
        } catch (e: ServerApiException) {
            // Retry once on transient 429/5xx: actions and undos both carry an idempotent requestId.
            if ((e.status == 429 || e.status >= 500) && item.requestId.isNotBlank()) {
                val waitMs = e.retryAfterSec?.let { it * 1_000L } ?: if (e.status == 429) 2_000L else 800L
                delay(waitMs.coerceIn(500L, 15_000L))
                attempt()
            } else {
                throw e
            }
        } catch (e: IOException) {
            if (item.requestId.isNotBlank()) {
                delay(800L)
                attempt()
            } else {
                throw e
            }
        }
    }

    private suspend fun handleGamePush(gid: String, version: Int?) {
        withContext(Dispatchers.Main.immediate) {
            if (openGameId != gid) return@withContext
            if (version != null && version == openGameVersion) return@withContext
            if (pendingOutbox.isNotEmpty()) {
                // Re-fetch once the in-flight outbox finishes draining.
                dirtyGameId = gid
                return@withContext
            }
            scheduleGamePush(gid, delayMs = 250L)
        }
    }

    private fun scheduleGamePush(gid: String, delayMs: Long) {
        gamePushJob?.cancel()
        gamePushJob = scope.launch {
            delay(delayMs)
            if (openGameId != gid || pendingOutbox.isNotEmpty()) return@launch
            runSuspendCatching { client.getGameEnvelope(gid) }.onSuccess { env ->
                if (openGameId != gid || pendingOutbox.isNotEmpty()) return@onSuccess
                val prevStatus = openGameStatus
                val prevActive = openGameActive
                openGameVersion = env.detail.version
                openGameStatus = env.detail.status
                openGameActive = env.detail.state?.jsonObject?.get("active")?.jsonPrimitive?.contentOrNull
                if (env.detail.status == "lobby" || env.detail.state == null) {
                    _state.update { it.copy(openLobby = env.detail) }
                } else {
                    val wasLobby = _state.value.openLobby?.id == gid
                    if (wasLobby) _state.update { it.copy(openLobby = null) }
                    syncToStore(env, ack = 0, reveal = wasLobby)
                }
                // Only refresh home lists when game status or active power changes.
                if (openGameStatus != prevStatus || openGameActive != prevActive) {
                    refresh()
                }
            }
        }
    }

    private fun startRealtime() {
        socketJob?.cancel()
        socketJob = scope.launch { realtime.runLoop() }
        pollJob?.cancel()
        pollJob = scope.launch {
            while (isActive) {
                delay(15_000)
                if (!realtime.isConnected && !client.token.isNullOrBlank()) {
                    val gid = openGameId
                    if (gid != null && pendingOutbox.isEmpty()) {
                        runSuspendCatching { client.getVersion(gid) }.onSuccess { v ->
                            if (v.version != openGameVersion || (v.status != "lobby" && _state.value.openLobby?.id == gid)) {
                                handleGamePush(gid, v.version)
                            }
                        }
                    } else {
                        refresh()
                    }
                }
            }
        }
    }

    fun close() {
        PushManager.onNewToken = null
        PushManager.onForegroundPush = null
        openGameJob?.cancel()
        gamePushJob?.cancel()
        socketJob?.cancel()
        pollJob?.cancel()
        realtime.close()
        scope.cancel()
    }

    companion object {
        private const val KEY_SERVER_URL = "serverUrl"
        private const val KEY_FCM_TOKEN = "fcmToken"
    }
}
