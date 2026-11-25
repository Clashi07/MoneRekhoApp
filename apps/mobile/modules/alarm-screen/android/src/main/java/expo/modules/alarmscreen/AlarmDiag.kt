package expo.modules.alarmscreen

import android.content.Context
import java.text.SimpleDateFormat
import java.util.Date
import java.util.Locale

/**
 * A small on-phone log of what the last alarms did (which path ran, ringer mode, alarm volume, errors). Phones differ a
 * lot in how they treat background apps and vibrate mode, so Settings shows this text and it can be read back when an
 * alarm misbehaves. Holds no message text or personal data.
 */
object AlarmDiag {
  private const val PREFS = "monerekho_alarm_diag"
  private const val KEY = "log"
  private const val MAX_CHARS = 3500

  @Synchronized
  fun log(ctx: Context, line: String) {
    try {
      val prefs = ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      val stamp = SimpleDateFormat("MM-dd HH:mm:ss", Locale.US).format(Date())
      val next = "$stamp $line\n" + prefs.getString(KEY, "").orEmpty()
      prefs.edit().putString(KEY, next.take(MAX_CHARS)).apply()
    } catch (_: Exception) {
      // Diagnostics must never break an alarm.
    }
  }

  @Synchronized
  fun read(ctx: Context): String =
    try {
      ctx.applicationContext.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(KEY, "").orEmpty()
    } catch (_: Exception) {
      ""
    }
}
