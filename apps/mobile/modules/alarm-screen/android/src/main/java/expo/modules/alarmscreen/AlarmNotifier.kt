package expo.modules.alarmscreen

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.content.Context
import android.content.Intent
import android.media.AudioAttributes
import android.media.AudioManager
import android.net.Uri
import android.os.Build
import androidx.core.app.NotificationCompat
import androidx.core.app.NotificationManagerCompat

/**
 * Rings the alarm: one HIGH-priority ALARM-category notification on the "alarm" channel (alarm.wav on the
 * ALARM audio stream, so silent mode does not mute it) that
 *   - repeats its sound until it is dismissed or opened (FLAG_INSISTENT),
 *   - carries a full-screen intent, so on a locked / dark screen Android opens [AlarmActivity] over the lock
 *     screen (when the phone is in use it shows as a heads-up instead, still ringing),
 *   - cancels itself after [MAX_RING_MS] so a forgotten alarm cannot ring all day.
 */
object AlarmNotifier {
  /** Same id the app's JS creates (lib/channels.ts) and the server targets. */
  const val CHANNEL = "alarm"
  const val TAG = "monerekho-alarm"
  const val EXTRA_ID = "alarm.id"
  const val EXTRA_TITLE = "alarm.title"
  const val EXTRA_BODY = "alarm.body"
  const val EXTRA_URL = "alarm.url"
  private const val MAX_RING_MS = 3 * 60 * 1000L

  /** Creates the channel if the app's JS has not yet (e.g. a push right after install). Existing channels are never changed. */
  fun ensureChannel(ctx: Context) {
    if (Build.VERSION.SDK_INT < 26) return
    val nm = ctx.getSystemService(NotificationManager::class.java) ?: return
    if (nm.getNotificationChannel(CHANNEL) != null) return
    val ch = NotificationChannel(CHANNEL, "Alarm (lunch menu)", NotificationManager.IMPORTANCE_MAX).apply {
      description = "Rings loudly like an alarm when something urgent arrives, e.g. today's Khabo Ki lunch menu."
      setSound(soundUri(ctx), alarmAudio())
      enableVibration(true)
      vibrationPattern = VIBRATION
      enableLights(true)
      setBypassDnd(true)
      lockscreenVisibility = Notification.VISIBILITY_PUBLIC
    }
    nm.createNotificationChannel(ch)
  }

  fun ring(ctx: Context, id: String, title: String, body: String, url: String) {
    ensureChannel(ctx)
    val notifId = id.hashCode()
    val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE

    val screen = Intent(ctx, AlarmActivity::class.java)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
      .putExtra(EXTRA_ID, id)
      .putExtra(EXTRA_TITLE, title)
      .putExtra(EXTRA_BODY, body)
      .putExtra(EXTRA_URL, url)
    val fullScreen = PendingIntent.getActivity(ctx, notifId, screen, piFlags)
    // Tapping the notification opens the app itself (or the alarm screen if the launcher intent is unavailable).
    val open = ctx.packageManager.getLaunchIntentForPackage(ctx.packageName) ?: screen
    val content = PendingIntent.getActivity(ctx, notifId xor 0x5f5f, open, piFlags)

    val b = NotificationCompat.Builder(ctx, CHANNEL)
      .setSmallIcon(smallIcon(ctx))
      .setContentTitle(title)
      .setContentText(body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(body))
      .setCategory(NotificationCompat.CATEGORY_ALARM)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setAutoCancel(true)
      .setContentIntent(content)
      .setFullScreenIntent(fullScreen, true)
      .setTimeoutAfter(MAX_RING_MS)
    if (Build.VERSION.SDK_INT < 26) {
      // Pre-O has no channels: sound / vibration are per notification.
      b.setSound(soundUri(ctx), AudioManager.STREAM_ALARM).setVibrate(VIBRATION)
    }
    val n = b.build()
    n.flags = n.flags or Notification.FLAG_INSISTENT

    try {
      NotificationManagerCompat.from(ctx).notify(TAG, notifId, n)
    } catch (_: SecurityException) {
      // Notification permission not granted: nothing can be shown.
    }
  }

  fun cancel(ctx: Context, id: String) {
    NotificationManagerCompat.from(ctx).cancel(TAG, id.hashCode())
  }

  private val VIBRATION = longArrayOf(0, 800, 400, 800, 400, 800, 400, 800)

  private fun alarmAudio(): AudioAttributes =
    AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_ALARM)
      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
      .build()

  /** res/raw/alarm.wav, copied in by the expo-notifications config plugin (`sounds` in app.config.ts). */
  private fun soundUri(ctx: Context): Uri {
    val res = ctx.resources.getIdentifier("alarm", "raw", ctx.packageName)
    return if (res != 0) Uri.parse("android.resource://${ctx.packageName}/$res") else android.provider.Settings.System.DEFAULT_ALARM_ALERT_URI
  }

  private fun smallIcon(ctx: Context): Int {
    val res = ctx.resources.getIdentifier("notification_icon", "drawable", ctx.packageName)
    return if (res != 0) res else android.R.drawable.ic_lock_idle_alarm
  }
}
