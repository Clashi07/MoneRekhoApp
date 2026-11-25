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
import androidx.core.content.ContextCompat

/**
 * Rings the alarm. Two paths:
 *
 *  1. [AlarmService] (normal): a foreground service plays alarm.wav on the ALARM audio stream at full volume and
 *     vibrates, so "vibrate" / "silent" ringer modes and a turned-down alarm volume cannot make it quiet. Its
 *     notification ([buildRinging], silent channel [RING_CHANNEL]) carries the full-screen intent that opens
 *     [AlarmActivity] over the lock screen, plus a Stop action.
 *  2. [postInsistent] (fallback, if the service cannot start or the player fails): one HIGH-priority
 *     ALARM-category notification on the "alarm" channel with the sound on the ALARM stream, FLAG_INSISTENT so
 *     it repeats, auto-cancelling after [MAX_RING_MS].
 */
object AlarmNotifier {
  /** Same id the app's JS creates (lib/channels.ts) and the server targets. Has the alarm sound. */
  const val CHANNEL = "alarm"
  /** Silent twin of [CHANNEL] for the service path (the service plays the sound itself). Channel settings are frozen once created. */
  const val RING_CHANNEL = "alarm_ring"
  const val TAG = "monerekho-alarm"
  const val EXTRA_ID = "alarm.id"
  const val EXTRA_TITLE = "alarm.title"
  const val EXTRA_BODY = "alarm.body"
  const val EXTRA_URL = "alarm.url"
  /** Set on the notification's tap target: stop the alarm and open the app / page instead of showing the alarm screen. */
  const val EXTRA_OPEN = "alarm.open"
  private const val MAX_RING_MS = 3 * 60 * 1000L

  /** Creates the channels if the app's JS has not yet (e.g. a push right after install). Existing channels are never changed. */
  fun ensureChannel(ctx: Context) {
    if (Build.VERSION.SDK_INT < 26) return
    val nm = ctx.getSystemService(NotificationManager::class.java) ?: return
    if (nm.getNotificationChannel(CHANNEL) == null) {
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
    if (nm.getNotificationChannel(RING_CHANNEL) == null) {
      val ch = NotificationChannel(RING_CHANNEL, "Ringing alarm", NotificationManager.IMPORTANCE_MAX).apply {
        description = "Shown while the alarm is ringing. The alarm plays its own sound, so this channel is silent."
        setSound(null, null)
        enableVibration(false)
        enableLights(true)
        setBypassDnd(true)
        lockscreenVisibility = Notification.VISIBILITY_PUBLIC
      }
      nm.createNotificationChannel(ch)
    }
  }

  fun ring(ctx: Context, id: String, title: String, body: String, url: String) {
    ensureChannel(ctx)
    AlarmDiag.log(ctx, "RING " + AlarmSound.describe(ctx) + standbyBucket(ctx))
    val start = Intent(ctx, AlarmService::class.java)
      .setAction(AlarmService.ACTION_RING)
      .putExtra(EXTRA_ID, id)
      .putExtra(EXTRA_TITLE, title)
      .putExtra(EXTRA_BODY, body)
      .putExtra(EXTRA_URL, url)
    try {
      ContextCompat.startForegroundService(ctx, start)
    } catch (e: Exception) {
      // Not allowed to start a foreground service right now: fall back to the notification alarm, and play the
      // alarm sound ourselves, because a notification channel's sound is muted by vibrate mode.
      AlarmDiag.log(ctx, "service start refused: ${e.javaClass.simpleName} ${e.message?.take(80)}")
      postInsistent(ctx, id, title, body, url)
      try {
        AlarmSound.start(ctx)
      } catch (_: Exception) {
        // already logged by AlarmSound
      }
    }
  }

  /** App standby bucket (Android 9+): RESTRICTED / RARE apps get background limits that can block a foreground service. */
  private fun standbyBucket(ctx: Context): String =
    try {
      if (Build.VERSION.SDK_INT >= 28) {
        val usm = ctx.getSystemService(Context.USAGE_STATS_SERVICE) as android.app.usage.UsageStatsManager
        " bucket=${usm.appStandbyBucket}"
      } else ""
    } catch (_: Exception) {
      ""
    }

  private fun alarmScreen(ctx: Context, id: String, title: String, body: String, url: String) =
    Intent(ctx, AlarmActivity::class.java)
      .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK or Intent.FLAG_ACTIVITY_CLEAR_TOP)
      .putExtra(EXTRA_ID, id)
      .putExtra(EXTRA_TITLE, title)
      .putExtra(EXTRA_BODY, body)
      .putExtra(EXTRA_URL, url)

  /** The notification the service shows while it rings: silent (the service makes the noise), full-screen intent, Stop action. */
  fun buildRinging(ctx: Context, id: String, title: String, body: String, url: String): Notification {
    ensureChannel(ctx)
    val notifId = id.hashCode()
    val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    val screen = alarmScreen(ctx, id, title, body, url)
    val fullScreen = PendingIntent.getActivity(ctx, notifId, screen, piFlags)
    // Tapping it stops the ringing and opens the page / app (AlarmActivity does both, then finishes).
    val tap = PendingIntent.getActivity(ctx, notifId xor 0x5f5f, alarmScreen(ctx, id, title, body, url).putExtra(EXTRA_OPEN, true), piFlags)
    val stop = PendingIntent.getService(
      ctx,
      notifId xor 0x1234,
      Intent(ctx, AlarmService::class.java).setAction(AlarmService.ACTION_STOP),
      piFlags,
    )
    return NotificationCompat.Builder(ctx, RING_CHANNEL)
      .setSmallIcon(smallIcon(ctx))
      .setContentTitle(title)
      .setContentText(body)
      .setStyle(NotificationCompat.BigTextStyle().bigText(body))
      .setCategory(NotificationCompat.CATEGORY_ALARM)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOnlyAlertOnce(true)
      .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
      .setContentIntent(tap)
      .setDeleteIntent(stop)
      .addAction(android.R.drawable.ic_menu_close_clear_cancel, "Stop alarm", stop)
      .setFullScreenIntent(fullScreen, true)
      .build()
  }

  /** Fallback alarm: the notification itself plays alarm.wav on the ALARM stream and repeats until dismissed. */
  fun postInsistent(ctx: Context, id: String, title: String, body: String, url: String) {
    ensureChannel(ctx)
    val notifId = id.hashCode()
    val piFlags = PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
    val screen = alarmScreen(ctx, id, title, body, url)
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

  /** Ends whatever is ringing for this alarm: the service (sound, vibration, its notification) and the fallback notification. */
  fun cancel(ctx: Context, id: String) {
    AlarmService.stop(ctx)
    AlarmSound.stop(ctx)
    NotificationManagerCompat.from(ctx).cancel(TAG, id.hashCode())
  }

  private val VIBRATION = longArrayOf(0, 800, 400, 800, 400, 800, 400, 800)

  private fun alarmAudio(): AudioAttributes =
    AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_ALARM)
      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
      .build()

  /** res/raw/alarm.wav, copied in by the expo-notifications config plugin (`sounds` in app.config.ts). */
  fun soundUri(ctx: Context): Uri {
    val res = ctx.resources.getIdentifier("alarm", "raw", ctx.packageName)
    return if (res != 0) Uri.parse("android.resource://${ctx.packageName}/$res") else android.provider.Settings.System.DEFAULT_ALARM_ALERT_URI
  }

  private fun smallIcon(ctx: Context): Int {
    val res = ctx.resources.getIdentifier("notification_icon", "drawable", ctx.packageName)
    return if (res != 0) res else android.R.drawable.ic_lock_idle_alarm
  }
}
