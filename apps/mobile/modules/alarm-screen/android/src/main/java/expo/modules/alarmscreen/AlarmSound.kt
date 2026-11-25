package expo.modules.alarmscreen

import android.app.NotificationManager
import android.content.Context
import android.media.AudioAttributes
import android.media.AudioFocusRequest
import android.media.AudioManager
import android.media.MediaPlayer
import android.os.Build
import android.os.Handler
import android.os.Looper
import android.os.PowerManager
import android.os.VibrationEffect
import android.os.Vibrator
import android.os.VibratorManager
import android.provider.Settings

/**
 * The noise of the alarm, shared by [AlarmService] (normal path) and the notification fallback:
 *   - alarm.wav loops on the ALARM audio stream, which the ringer switch (normal / vibrate / silent) normally ignores;
 *   - the ALARM volume is raised to max and restored afterwards;
 *   - if a phone's vibrate / silent mode DOES mute the alarm stream (some makers change which streams the ringer
 *     switch affects) or the stream is muted, the ringer is put to normal for the ring and put back afterwards;
 *   - the phone vibrates with ALARM attributes;
 *   - stops on [stop], or by itself after [MAX_RING_MS].
 * Every step is written to [AlarmDiag] so a silent phone can be explained.
 */
object AlarmSound {
  private const val MAX_RING_MS = 3 * 60 * 1000L
  private val VIBRATION = longArrayOf(0, 800, 400, 800, 400)

  private val handler = Handler(Looper.getMainLooper())
  private var autoStop: Runnable? = null
  private var player: MediaPlayer? = null
  private var focus: AudioFocusRequest? = null
  private var volumeBefore = -1
  private var ringerBefore = -1

  private fun attrs(): AudioAttributes =
    AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build()

  private fun ringerName(m: Int) = when (m) {
    AudioManager.RINGER_MODE_NORMAL -> "normal"
    AudioManager.RINGER_MODE_VIBRATE -> "vibrate"
    AudioManager.RINGER_MODE_SILENT -> "silent"
    else -> "?$m"
  }

  /** One line about the phone's sound state, logged before every ring. */
  fun describe(ctx: Context): String {
    val audio = ctx.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    val parts = mutableListOf<String>()
    try {
      parts += "${Build.MANUFACTURER} ${Build.MODEL} android${Build.VERSION.SDK_INT}"
      parts += "ringer=${ringerName(audio.ringerMode)}"
      parts += "alarmVol=${audio.getStreamVolume(AudioManager.STREAM_ALARM)}/${audio.getStreamMaxVolume(AudioManager.STREAM_ALARM)}"
      parts += "alarmMuted=${audio.isStreamMute(AudioManager.STREAM_ALARM)}"
      val affected = Settings.System.getInt(ctx.contentResolver, "mode_ringer_streams_affected", -1)
      parts += "ringerAffectsAlarm=${if (affected < 0) "?" else ((affected shr AudioManager.STREAM_ALARM) and 1) == 1}"
      val nm = ctx.getSystemService(NotificationManager::class.java)
      parts += "dnd=${nm?.currentInterruptionFilter}"
      val pm = ctx.getSystemService(Context.POWER_SERVICE) as PowerManager
      parts += "batteryUnrestricted=${pm.isIgnoringBatteryOptimizations(ctx.packageName)}"
    } catch (e: Exception) {
      parts += "describe failed: ${e.javaClass.simpleName}"
    }
    return parts.joinToString(" ")
  }

  /** Starts the sound + vibration. Throws if the sound cannot play, so the caller can fall back. */
  @Synchronized
  fun start(ctx: Context) {
    val app = ctx.applicationContext
    releasePlayer()
    val audio = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager

    // Make the alarm stream audible: unmute, and leave vibrate / silent only if that mode does not mute it.
    try {
      if (audio.isStreamMute(AudioManager.STREAM_ALARM)) audio.adjustStreamVolume(AudioManager.STREAM_ALARM, AudioManager.ADJUST_UNMUTE, 0)
    } catch (e: Exception) {
      AlarmDiag.log(app, "unmute failed: ${e.javaClass.simpleName}")
    }
    try {
      val affected = Settings.System.getInt(app.contentResolver, "mode_ringer_streams_affected", 0)
      val alarmAffected = ((affected shr AudioManager.STREAM_ALARM) and 1) == 1
      if (alarmAffected && audio.ringerMode != AudioManager.RINGER_MODE_NORMAL && ringerBefore < 0) {
        ringerBefore = audio.ringerMode
        audio.ringerMode = AudioManager.RINGER_MODE_NORMAL
        AlarmDiag.log(app, "ringer ${ringerName(ringerBefore)} mutes the alarm stream here: set to normal for the ring")
      }
    } catch (e: Exception) {
      ringerBefore = -1
      AlarmDiag.log(app, "ringer change refused: ${e.javaClass.simpleName}")
    }

    // Loud: ALARM stream to max (once; a second alarm while ringing must not save "max" as the original).
    if (volumeBefore < 0) {
      try {
        volumeBefore = audio.getStreamVolume(AudioManager.STREAM_ALARM)
        audio.setStreamVolume(AudioManager.STREAM_ALARM, audio.getStreamMaxVolume(AudioManager.STREAM_ALARM), 0)
      } catch (e: Exception) {
        volumeBefore = -1
        AlarmDiag.log(app, "volume change refused: ${e.javaClass.simpleName}")
      }
    }

    // Quiet whatever else is playing (music, video) for the duration.
    try {
      if (Build.VERSION.SDK_INT >= 26) {
        focus = AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
          .setAudioAttributes(attrs())
          .setOnAudioFocusChangeListener { }
          .build()
        audio.requestAudioFocus(focus!!)
      } else {
        @Suppress("DEPRECATION")
        audio.requestAudioFocus(null, AudioManager.STREAM_ALARM, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_EXCLUSIVE)
      }
    } catch (_: Exception) {
    }

    val mp = MediaPlayer()
    try {
      mp.setAudioAttributes(attrs())
      mp.setDataSource(app, AlarmNotifier.soundUri(app))
      mp.setWakeMode(app, PowerManager.PARTIAL_WAKE_LOCK)
      mp.isLooping = true
      mp.setVolume(1f, 1f)
      mp.prepare()
      mp.start()
    } catch (e: Exception) {
      mp.release()
      AlarmDiag.log(app, "sound failed: ${e.javaClass.simpleName} ${e.message?.take(80)}")
      throw e
    }
    player = mp
    AlarmDiag.log(
      app,
      "sound playing=${mp.isPlaying} alarmVol=${audio.getStreamVolume(AudioManager.STREAM_ALARM)} ringer=${ringerName(audio.ringerMode)} alarmMuted=${audio.isStreamMute(AudioManager.STREAM_ALARM)}",
    )

    try {
      val vibrator =
        if (Build.VERSION.SDK_INT >= 31) (app.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager).defaultVibrator
        else app.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
      if (vibrator.hasVibrator()) {
        @Suppress("DEPRECATION")
        if (Build.VERSION.SDK_INT >= 26) vibrator.vibrate(VibrationEffect.createWaveform(VIBRATION, 0), attrs())
        else vibrator.vibrate(VIBRATION, 0, attrs())
      }
    } catch (_: Exception) {
      // Vibration is a bonus; the sound is already playing.
    }

    autoStop?.let { handler.removeCallbacks(it) }
    val stopper = Runnable { stop(app) }
    autoStop = stopper
    handler.postDelayed(stopper, MAX_RING_MS)
  }

  private fun releasePlayer() {
    player?.let {
      try {
        it.stop()
      } catch (_: Exception) {
      }
      it.release()
    }
    player = null
  }

  /** Stops sound and vibration and puts the volume and ringer mode back. Safe to call when nothing is ringing. */
  @Synchronized
  fun stop(ctx: Context) {
    val app = ctx.applicationContext
    autoStop?.let { handler.removeCallbacks(it) }
    autoStop = null
    val wasRinging = player != null
    releasePlayer()
    try {
      val vibrator =
        if (Build.VERSION.SDK_INT >= 31) (app.getSystemService(Context.VIBRATOR_MANAGER_SERVICE) as VibratorManager).defaultVibrator
        else app.getSystemService(Context.VIBRATOR_SERVICE) as Vibrator
      vibrator.cancel()
    } catch (_: Exception) {
    }
    val audio = app.getSystemService(Context.AUDIO_SERVICE) as AudioManager
    try {
      @Suppress("DEPRECATION")
      if (Build.VERSION.SDK_INT >= 26) focus?.let { audio.abandonAudioFocusRequest(it) } else audio.abandonAudioFocus(null)
    } catch (_: Exception) {
    }
    focus = null
    if (volumeBefore >= 0) {
      try {
        audio.setStreamVolume(AudioManager.STREAM_ALARM, volumeBefore, 0)
      } catch (_: Exception) {
      }
      volumeBefore = -1
    }
    if (ringerBefore >= 0) {
      try {
        audio.ringerMode = ringerBefore
      } catch (_: Exception) {
      }
      ringerBefore = -1
    }
    if (wasRinging) AlarmDiag.log(app, "stopped")
  }
}
