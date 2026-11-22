package expo.modules.alarmscreen

import com.google.firebase.messaging.RemoteMessage
import expo.modules.notifications.service.ExpoFirebaseMessagingService

/**
 * The app's FCM entry point. The server sends alarms (alarm_mode = "screen") as DATA-ONLY high-priority
 * messages so this runs even when the app is closed. Everything else (normal pushes, sealed pushes,
 * token refresh) goes to expo-notifications' service unchanged.
 */
class AlarmMessagingService : ExpoFirebaseMessagingService() {
  override fun onMessageReceived(remoteMessage: RemoteMessage) {
    val d = remoteMessage.data
    if (d["alarm"] != "1" || remoteMessage.notification != null) {
      super.onMessageReceived(remoteMessage)
      return
    }
    val sealed = d.containsKey("sealed")
    AlarmNotifier.ring(
      applicationContext,
      id = d["id"] ?: System.nanoTime().toString(),
      // A sealed (end-to-end encrypted) alarm cannot be read here: show a generic alarm, never guess.
      title = if (sealed) "⏰ MoneRekho alarm" else d["title"].orEmpty().ifBlank { "MoneRekho alarm" },
      body = if (sealed) "Open the app to read it." else d["body"].orEmpty(),
      url = if (sealed) "" else d["url"].orEmpty(),
    )
  }
}
