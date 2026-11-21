package expo.modules.notificationlistener

import android.app.Notification
import android.service.notification.NotificationListenerService
import android.service.notification.StatusBarNotification
import org.json.JSONObject
import java.net.HttpURLConnection
import java.net.URL
import java.security.MessageDigest
import java.util.concurrent.Executors

/**
 * Forwards notifications posted by the apps the user explicitly selected to the hub's ingest endpoint.
 *
 * Privacy guard rails:
 *  - allow-list only: nothing is forwarded unless its package was chosen in the app (default: none)
 *  - skips our own notifications (prevents loops), ongoing/foreground-service and group-summary ones
 *  - never logs notification content
 */
class HubNotificationListenerService : NotificationListenerService() {
  private val executor = Executors.newSingleThreadExecutor()

  /**
   * Android calls onNotificationPosted again whenever an app UPDATES a notification (and some apps post
   * a conversation notification plus a near-identical one). Content seen from the same app within
   * DEDUPE_WINDOW_MS is forwarded once. Bounded LRU, in-memory only (never persists notification text).
   */
  private val recent = object : LinkedHashMap<String, Long>(64, 0.75f, true) {
    override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Long>?) = size > 200
  }

  private fun seenRecently(signature: String): Boolean {
    val now = System.currentTimeMillis()
    synchronized(recent) {
      val last = recent[signature]
      if (last != null && now - last < DEDUPE_WINDOW_MS) return true
      recent[signature] = now
      return false
    }
  }

  override fun onNotificationPosted(sbn: StatusBarNotification) {
    val cfg = ForwardConfig.load(this) ?: return
    val pkg = sbn.packageName
    if (pkg == packageName || pkg !in cfg.packages) return

    val n = sbn.notification ?: return
    if (n.flags and Notification.FLAG_GROUP_SUMMARY != 0) return
    if (sbn.isOngoing) return

    val extras = n.extras ?: return
    val title = extras.getCharSequence(Notification.EXTRA_TITLE)?.toString().orEmpty()
    val text = (extras.getCharSequence(Notification.EXTRA_BIG_TEXT) ?: extras.getCharSequence(Notification.EXTRA_TEXT))
      ?.toString().orEmpty()
    if (title.isBlank() && text.isBlank()) return
    if (seenRecently(sha1("$pkg|$title|$text"))) return

    val label = try {
      packageManager.getApplicationLabel(packageManager.getApplicationInfo(pkg, 0)).toString()
    } catch (e: Exception) {
      pkg
    }

    val payload = JSONObject()
      .put("title", "$label: ${title.ifBlank { "New notification" }}".take(120))
      .put("body", text.take(500))
      .put("priority", "low") // already shown on this phone; keep forwarded copies quiet
      // Stable across re-posts: Notification.when is the event's own timestamp (e.g. the SMS time) and does not
      // change when an app re-posts or updates the notification, unlike sbn.postTime. The server's permanent
      // dedupe therefore drops repeats even across service restarts; a genuinely new message has a new `when`/text.
      .put("dedupeKey", "an:" + sha1("$pkg|${sbn.key}|${n.`when`}|$title|$text"))

    executor.execute { post(cfg, payload.toString()) }
  }

  private fun post(cfg: ForwardConfig.Config, body: String) {
    var conn: HttpURLConnection? = null
    try {
      conn = (URL(cfg.ingestUrl).openConnection() as HttpURLConnection).apply {
        requestMethod = "POST"
        connectTimeout = 8_000
        readTimeout = 8_000
        doOutput = true
        setRequestProperty("Content-Type", "application/json")
        setRequestProperty("Authorization", "Bearer ${cfg.token}")
      }
      conn.outputStream.use { it.write(body.toByteArray(Charsets.UTF_8)) }
      conn.responseCode // force the request; errors are intentionally swallowed (best effort, no retry storm)
    } catch (_: Exception) {
    } finally {
      conn?.disconnect()
    }
  }

  private fun sha1(s: String): String =
    MessageDigest.getInstance("SHA-1").digest(s.toByteArray()).joinToString("") { "%02x".format(it) }

  override fun onDestroy() {
    executor.shutdown()
    super.onDestroy()
  }

  private companion object {
    const val DEDUPE_WINDOW_MS = 2 * 60 * 1000L
  }
}
