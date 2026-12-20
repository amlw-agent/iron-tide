package com.johntyler.irontide

import android.Manifest
import android.app.Application
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.SystemBarStyle
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.activity.result.contract.ActivityResultContracts
import androidx.core.content.ContextCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.lifecycleScope
import androidx.lifecycle.repeatOnLifecycle
import com.johntyler.irontide.engine.EngineHost
import com.johntyler.irontide.engine.GameStore
import com.johntyler.irontide.engine.V8JsRuntime
import com.johntyler.irontide.online.OnlineService
import com.johntyler.irontide.ui.layout.RootScreen
import kotlinx.coroutines.flow.distinctUntilChanged
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

/**
 * Retains the V8 rules engine, GameStore, and OnlineService across Activity recreations
 * so configuration changes never leak a JavaScriptSandbox or drop live WebSocket connections.
 */
class IronTideViewModel(application: Application) : AndroidViewModel(application) {
    private val engine = EngineHost(V8JsRuntime(application)) {
        application.assets.open("generated/engine.js").bufferedReader().use { it.readText() }
    }
    val store = GameStore(application, engine)
    val online = OnlineService(application, store)

    private var booted = false

    fun ensureBooted(demo: String?) {
        if (booted) return
        booted = true
        store.boot(demo = demo)
        online.startOnLaunch()
    }

    override fun onCleared() {
        online.close()
        store.close()
    }
}

class MainActivity : ComponentActivity() {
    private lateinit var vm: IronTideViewModel
    private val notifPermissionLauncher = registerForActivityResult(ActivityResultContracts.RequestPermission()) {}

    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
        )
        WindowCompat.getInsetsController(window, window.decorView).apply {
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            hide(WindowInsetsCompat.Type.navigationBars())
        }

        vm = ViewModelProvider(
            this,
            ViewModelProvider.AndroidViewModelFactory.getInstance(application),
        )[IronTideViewModel::class.java]

        val demo = if (BuildConfig.DEBUG) intent?.getStringExtra("demo") else null
        vm.ensureBooted(demo = demo)
        if (savedInstanceState == null) {
            handleDeepLink(intent)
        }

        // Ask once for Android 13+ notification permission after the player signs in online.
        val appPrefs = getSharedPreferences("irontide_app", Context.MODE_PRIVATE)
        lifecycleScope.launch {
            repeatOnLifecycle(Lifecycle.State.STARTED) {
                vm.online.state.map { it.user != null }.distinctUntilChanged().collect { signedIn ->
                    val alreadyAsked = appPrefs.getBoolean(KEY_ASKED_NOTIFICATIONS, false)
                    if (signedIn && !alreadyAsked &&
                        ContextCompat.checkSelfPermission(this@MainActivity, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED
                    ) {
                        appPrefs.edit().putBoolean(KEY_ASKED_NOTIFICATIONS, true).apply()
                        notifPermissionLauncher.launch(Manifest.permission.POST_NOTIFICATIONS)
                    }
                }
            }
        }

        setContent {
            RootScreen(store = vm.store, online = vm.online)
        }
    }

    override fun onNewIntent(intent: Intent) {
        super.onNewIntent(intent)
        setIntent(intent)
        handleDeepLink(intent)
    }

    override fun onResume() {
        super.onResume()
        vm.online.onAppResumed()
    }

    override fun onPause() {
        super.onPause()
        if (!vm.store.state.value.recovering) vm.store.launchSettled()
    }

    private fun handleDeepLink(intent: Intent?) {
        val extraGame = intent?.getStringExtra("game")?.trim()?.takeIf { UUID_RE.matches(it) }
        val extraKind = intent?.getStringExtra("kind")?.trim()
        if (extraGame != null || extraKind == "friends") {
            vm.online.onNotificationTap(extraKind, extraGame)
            return
        }
        val uri = intent?.data ?: return
        if (uri.scheme == "irontide") {
            val seg = uri.pathSegments.singleOrNull()?.trim() ?: return
            when (uri.host) {
                "join" -> if (INVITE_RE.matches(seg)) vm.online.promptJoinCode(seg)
                "game" -> if (UUID_RE.matches(seg)) vm.online.openGameFromNotification(seg)
            }
        }
    }

    companion object {
        private const val KEY_ASKED_NOTIFICATIONS = "asked_notifications"
        private val UUID_RE = Regex("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
        private val INVITE_RE = Regex("^[A-Za-z0-9_-]{4,32}$")
    }
}
