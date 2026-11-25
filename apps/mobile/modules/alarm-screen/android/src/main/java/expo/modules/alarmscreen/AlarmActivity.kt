package expo.modules.alarmscreen

import android.app.Activity
import android.app.KeyguardManager
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.net.Uri
import android.os.Build
import android.os.Bundle
import android.util.TypedValue
import android.view.Gravity
import android.view.ViewGroup
import android.view.WindowManager
import android.widget.Button
import android.widget.LinearLayout
import android.widget.TextView

/**
 * Full-screen alarm shown over the lock screen. Plain native views: no JS, so it appears instantly even when
 * the app process was just started by the push. Stop / opening the page / swiping the notification all end the ringing.
 */
class AlarmActivity : Activity() {
  private var alarmId = ""

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    if (Build.VERSION.SDK_INT >= 27) {
      setShowWhenLocked(true)
      setTurnScreenOn(true)
    } else {
      @Suppress("DEPRECATION")
      window.addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED or WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON)
    }
    window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)
    if (!handleOpen(intent)) render(intent)
  }

  /** A second alarm while this one is still showing replaces its text. */
  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    if (!handleOpen(intent)) render(intent)
  }

  /** The ringing notification was tapped: stop the alarm and go straight to the page / app (no alarm screen). */
  private fun handleOpen(i: Intent): Boolean {
    if (!i.getBooleanExtra(AlarmNotifier.EXTRA_OPEN, false)) return false
    alarmId = i.getStringExtra(AlarmNotifier.EXTRA_ID).orEmpty()
    openTarget(i.getStringExtra(AlarmNotifier.EXTRA_URL).orEmpty())
    return true
  }

  private fun openTarget(url: String) {
    val canOpenUrl = Uri.parse(url).scheme == "https"
    val target = if (canOpenUrl) Intent(Intent.ACTION_VIEW, Uri.parse(url)) else packageManager.getLaunchIntentForPackage(packageName)
    stop()
    // Ask to unlock first: the page / app is behind the lock screen.
    if (Build.VERSION.SDK_INT >= 26) getSystemService(KeyguardManager::class.java)?.requestDismissKeyguard(this, null)
    target?.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)?.let { startActivity(it) }
    finish()
  }

  private fun dp(v: Int) = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

  private fun render(i: Intent) {
    alarmId = i.getStringExtra(AlarmNotifier.EXTRA_ID).orEmpty()
    val title = i.getStringExtra(AlarmNotifier.EXTRA_TITLE).orEmpty().ifBlank { "MoneRekho alarm" }
    val body = i.getStringExtra(AlarmNotifier.EXTRA_BODY).orEmpty()
    val url = i.getStringExtra(AlarmNotifier.EXTRA_URL).orEmpty()
    val canOpenUrl = Uri.parse(url).scheme == "https"

    fun text(s: String, sp: Float, color: Int, bold: Boolean = false) = TextView(this).apply {
      this.text = s
      setTextSize(TypedValue.COMPLEX_UNIT_SP, sp)
      setTextColor(color)
      gravity = Gravity.CENTER
      if (bold) setTypeface(typeface, Typeface.BOLD)
    }

    fun button(label: String, fill: Int, onClick: () -> Unit) = Button(this).apply {
      this.text = label
      isAllCaps = false
      setTextSize(TypedValue.COMPLEX_UNIT_SP, 20f)
      setTextColor(Color.WHITE)
      background = GradientDrawable().apply { setColor(fill); cornerRadius = dp(16).toFloat() }
      setOnClickListener { onClick() }
      layoutParams = LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(64)).apply { topMargin = dp(16) }
    }

    val root = LinearLayout(this).apply {
      orientation = LinearLayout.VERTICAL
      gravity = Gravity.CENTER
      setBackgroundColor(Color.parseColor("#111827"))
      setPadding(dp(28), dp(28), dp(28), dp(28))
    }
    root.addView(text("⏰", 72f, Color.WHITE))
    root.addView(text(title, 28f, Color.WHITE, bold = true).apply { setPadding(0, dp(16), 0, dp(8)) })
    if (body.isNotBlank()) root.addView(text(body, 18f, Color.parseColor("#D1D5DB")).apply { setPadding(0, 0, 0, dp(24)) })
    root.addView(button("Stop alarm", Color.parseColor("#DC2626")) { stopAndClose() })
    root.addView(
      button(if (canOpenUrl) "Open Khabo Ki" else "Open MoneRekho", Color.parseColor("#4F46E5")) { openTarget(url) },
    )
    setContentView(root)
  }

  private fun stop() {
    if (alarmId.isNotEmpty()) AlarmNotifier.cancel(applicationContext, alarmId)
  }

  private fun stopAndClose() {
    stop()
    finish()
  }
}
