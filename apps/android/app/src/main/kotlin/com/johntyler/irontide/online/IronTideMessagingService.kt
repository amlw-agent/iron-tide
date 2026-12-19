package com.johntyler.irontide.online

import com.google.firebase.messaging.FirebaseMessagingService
import com.google.firebase.messaging.RemoteMessage

/**
 * Receives Firebase Cloud Messaging pushes from `apps/server/src/push.ts` and forwards
 * refreshed FCM tokens to `OnlineService` for `POST /me/devices`.
 */
class IronTideMessagingService : FirebaseMessagingService() {
    override fun onNewToken(token: String) {
        PushManager.onNewToken?.invoke(token)
    }

    override fun onMessageReceived(message: RemoteMessage) {
        val data = message.data
        val kind = data["kind"]
        val gameId = data["game"]
        val suppress = PushManager.onForegroundPush?.invoke(kind, gameId) == true
        if (suppress) return
        val title = data["title"] ?: message.notification?.title ?: "Iron Tide"
        val body = data["body"] ?: message.notification?.body ?: return
        PushManager.showNotification(applicationContext, title, body, kind, gameId)
    }
}
