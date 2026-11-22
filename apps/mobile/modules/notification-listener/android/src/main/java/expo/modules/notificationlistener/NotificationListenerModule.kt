package expo.modules.notificationlistener

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.provider.Settings
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.net.URL

class NotificationListenerModule : Module() {
  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()

  override fun definition() = ModuleDefinition {
    Name("NotificationListener")

    /** Is the listener service part of this build? (The "lite" build omits it so Play Protect lets it be sideloaded.) */
    Function("isAvailable") {
      try {
        context.packageManager.getServiceInfo(ComponentName(context, HubNotificationListenerService::class.java), 0)
        true
      } catch (_: PackageManager.NameNotFoundException) {
        false
      }
    }

    /** Has the user granted "Notification access" to this app? (Only they can, in system settings.) */
    Function("isAccessGranted") {
      val enabled = Settings.Secure.getString(context.contentResolver, "enabled_notification_listeners").orEmpty()
      enabled.split(":").any { it.startsWith("${context.packageName}/") }
    }

    Function("openAccessSettings") {
      val intent = Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      context.startActivity(intent)
    }

    /** Persist where to forward to and which apps to forward. An empty package list disables forwarding. */
    Function("configure") { ingestUrl: String, token: String, packages: List<String> ->
      val url = URL(ingestUrl)
      val local = url.host == "localhost" || url.host == "10.0.2.2" // emulator loopback, dev only
      require(url.protocol == "https" || (url.protocol == "http" && local)) { "ingest URL must be https" }
      require(token.length >= 10) { "invalid token" }
      ForwardConfig.save(context, ingestUrl, token, packages.toSet())
    }

    Function("clear") { ForwardConfig.clear(context) }

    Function("getConfiguredPackages") {
      ForwardConfig.load(context)?.packages?.toList() ?: emptyList<String>()
    }

    /** Launchable apps the user can pick from. */
    AsyncFunction("getInstalledApps") {
      val pm = context.packageManager
      val launcher = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
      pm.queryIntentActivities(launcher, 0)
        .map { it.activityInfo.packageName to it.loadLabel(pm).toString() }
        .filter { it.first != context.packageName }
        .distinctBy { it.first }
        .sortedBy { it.second.lowercase() }
        .map { mapOf("packageName" to it.first, "label" to it.second) }
    }
  }
}
