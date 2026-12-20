package com.johntyler.irontide.online

import android.Manifest
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.net.Uri
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat
import androidx.core.content.ContextCompat
import com.google.firebase.FirebaseApp
import com.google.firebase.messaging.FirebaseMessaging
import com.johntyler.irontide.MainActivity
import com.johntyler.irontide.R
import kotlinx.coroutines.suspendCancellableCoroutine
import kotlin.coroutines.resume

/**
 * Manages Android notification channels and Firebase Cloud Messaging token retrieval.
 * No-ops when Firebase is not configured (e.g. local builds without `google-services.json`).
 */
object PushManager {
    const val CHANNEL_TURNS = "irontide_turns"
    const val CHANNEL_CHAT = "irontide_chat"

    @Volatile
    var onNewToken: ((String) -> Unit)? = null

    /**
     * Optional foreground push hook attached by `OnlineService`.
     * Returns `true` to suppress displaying a notification (e.g., chat for the currently open game).
     */
    @Volatile
    var onForegroundPush: ((kind: String?, gameId: String?) -> Boolean)? = null

    fun ensureChannels(context: Context) {
        val nm = context.getSystemService(Context.NOTIFICATION_SERVICE) as? NotificationManager ?: return
        val turns = NotificationChannel(
            CHANNEL_TURNS,
            "Turns & game invites",
            NotificationManager.IMPORTANCE_HIGH,
        ).apply {
            description = "Alerts when it is your turn, you receive a game invite, or a war ends."
        }
        val chat = NotificationChannel(
            CHANNEL_CHAT,
            "In-game chat",
            NotificationManager.IMPORTANCE_DEFAULT,
        ).apply {
            description = "Team and global chat messages from your online wars."
        }
        nm.createNotificationChannels(listOf(turns, chat))
    }

    fun isConfigured(context: Context): Boolean = runCatching {
        FirebaseApp.getApps(context).isNotEmpty() || FirebaseApp.initializeApp(context) != null
    }.getOrDefault(false)

    fun setAutoInitEnabled(context: Context, enabled: Boolean) {
        if (!isConfigured(context)) return
        runCatching { FirebaseMessaging.getInstance().isAutoInitEnabled = enabled }
    }

    suspend fun fetchFcmToken(context: Context): String? {
        if (!isConfigured(context)) return null
        setAutoInitEnabled(context, true)
        return suspendCancellableCoroutine { cont ->
            runCatching {
                FirebaseMessaging.getInstance().token
                    .addOnCompleteListener { task ->
                        if (cont.isActive) {
                            val tok = if (task.isSuccessful) task.result?.takeIf { it.isNotBlank() } else null
                            cont.resume(tok)
                        }
                    }
            }.onFailure {
                if (cont.isActive) cont.resume(null)
            }
        }
    }

    fun showNotification(context: Context, title: String, body: String, kind: String?, gameId: String?) {
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            return
        }
        ensureChannels(context)
        val channelId = if (kind == "chat") CHANNEL_CHAT else CHANNEL_TURNS
        val cleanKind = kind?.takeIf { it.isNotBlank() } ?: "push"
        val tag = if (!gameId.isNullOrBlank()) "$cleanKind:$gameId" else cleanKind
        val intent = Intent(context, MainActivity::class.java).apply {
            flags = Intent.FLAG_ACTIVITY_SINGLE_TOP or Intent.FLAG_ACTIVITY_CLEAR_TOP
            putExtra("kind", cleanKind)
            if (!gameId.isNullOrBlank()) {
                action = Intent.ACTION_VIEW
                data = Uri.parse("irontide://game/${Uri.encode(gameId)}")
                putExtra("game", gameId)
            }
        }
        val pending = PendingIntent.getActivity(
            context,
            tag.hashCode(),
            intent,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
        val notif = NotificationCompat.Builder(context, channelId)
            .setSmallIcon(R.drawable.ic_stat_irontide)
            .setContentTitle(title)
            .setContentText(body)
            .setStyle(NotificationCompat.BigTextStyle().bigText(body))
            .setAutoCancel(true)
            .setPriority(if (kind == "chat") NotificationCompat.PRIORITY_DEFAULT else NotificationCompat.PRIORITY_HIGH)
            .setContentIntent(pending)
            .build()
        runCatching {
            // Match FCM's tag + id=0 scheme so foreground updates replace background notifications cleanly.
            NotificationManagerCompat.from(context).notify(tag, 0, notif)
        }
    }
}
