package expo.modules.notificationlistener

import android.content.Context

/**
 * What the listener service needs to forward notifications even when the React Native app is not running.
 * Stored in app-private SharedPreferences (sandboxed per app, encrypted at rest by Android file-based
 * encryption). The token only grants "send notifications as this source", nothing more.
 */
object ForwardConfig {
  private const val PREFS = "nh_listener"
  private const val KEY_URL = "ingestUrl"
  private const val KEY_TOKEN = "token"
  private const val KEY_PACKAGES = "packages"

  data class Config(val ingestUrl: String, val token: String, val packages: Set<String>)

  fun save(ctx: Context, ingestUrl: String, token: String, packages: Set<String>) {
    ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
      .putString(KEY_URL, ingestUrl)
      .putString(KEY_TOKEN, token)
      .putStringSet(KEY_PACKAGES, packages)
      .apply()
  }

  fun load(ctx: Context): Config? {
    val p = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
    val url = p.getString(KEY_URL, null) ?: return null
    val token = p.getString(KEY_TOKEN, null) ?: return null
    val pk = p.getStringSet(KEY_PACKAGES, emptySet()) ?: emptySet()
    if (pk.isEmpty()) return null
    return Config(url, token, pk.toSet())
  }

  fun clear(ctx: Context) {
    ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit().clear().apply()
  }
}
