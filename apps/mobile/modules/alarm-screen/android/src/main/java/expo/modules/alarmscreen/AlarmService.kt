package expo.modules.alarmscreen

import android.app.Service
import android.content.Context
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.Handler
import android.os.IBinder
import android.os.Looper
import androidx.core.app.ServiceCompat

/**
 * Foreground (media playback) service that keeps the ringing alarm alive while the app is closed: it shows the
 * alarm notification (full-screen intent + Stop action) and runs [AlarmSound] (looping alarm sound on the ALARM
 * stream at full volume, alarm-profile vibration). Stops on Stop (button / notification action / swipe), when the
 * alarm is opened, or after [MAX_RING_MS]. Started from [AlarmNotifier.ring]; a high-priority FCM push may start a
 * foreground service from the background. If anything fails here the notification alarm takes over, with sound.
 */
class AlarmService : Service() {
  companion object {
    const val ACTION_RING = "expo.modules.alarmscreen.RING"
    const val ACTION_STOP = "expo.modules.alarmscreen.STOP"
    private const val NOTIF_ID = 0x4d52
    private const val MAX_RING_MS = 3 * 60 * 1000L

    fun stop(ctx: Context) {
      ctx.stopService(Intent(ctx, AlarmService::class.java))
    }
  }

  private val handler = Handler(Looper.getMainLooper())
  private val autoStop = Runnable { stopSelf() }

  override fun onBind(intent: Intent?): IBinder? = null

  override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
    if (intent == null || intent.action == ACTION_STOP) {
      AlarmSound.stop(this)
      stopSelf()
      return START_NOT_STICKY
    }
    val id = intent.getStringExtra(AlarmNotifier.EXTRA_ID).orEmpty()
    val title = intent.getStringExtra(AlarmNotifier.EXTRA_TITLE).orEmpty()
    val body = intent.getStringExtra(AlarmNotifier.EXTRA_BODY).orEmpty()
    val url = intent.getStringExtra(AlarmNotifier.EXTRA_URL).orEmpty()

    try {
      val type = if (Build.VERSION.SDK_INT >= 29) ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK else 0
      ServiceCompat.startForeground(this, NOTIF_ID, AlarmNotifier.buildRinging(this, id, title, body, url), type)
      AlarmDiag.log(this, "service: foreground ok")
    } catch (e: Exception) {
      AlarmDiag.log(this, "service: startForeground failed: ${e.javaClass.simpleName} ${e.message?.take(80)}")
      AlarmNotifier.postInsistent(this, id, title, body, url)
      runCatching { AlarmSound.start(this) }
      stopSelf()
      return START_NOT_STICKY
    }

    try {
      AlarmSound.start(this)
    } catch (e: Exception) {
      AlarmDiag.log(this, "service: sound failed, using notification alarm: ${e.javaClass.simpleName}")
      ServiceCompat.stopForeground(this, ServiceCompat.STOP_FOREGROUND_REMOVE)
      AlarmNotifier.postInsistent(this, id, title, body, url)
      stopSelf()
      return START_NOT_STICKY
    }
    handler.removeCallbacks(autoStop)
    handler.postDelayed(autoStop, MAX_RING_MS)
    return START_NOT_STICKY
  }

  override fun onDestroy() {
    handler.removeCallbacks(autoStop)
    AlarmSound.stop(this)
    super.onDestroy()
  }
}
