package com.recomplauncher.app

import android.app.Activity
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.drawable.Drawable
import android.media.AudioManager
import android.net.Uri
import android.os.BatteryManager
import android.os.Build
import android.provider.Settings
import android.util.Base64
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.ByteArrayOutputStream

@InvokeArg
class HomeOnArgs {
  var on: Boolean = false
}

@InvokeArg
class HomePkgArgs {
  var pkg: String = ""
}

@InvokeArg
class HomePanelArgs {
  var kind: String = ""
  var pkg: String = ""
}

@InvokeArg
class HomeLevelArgs {
  var level: Double = 0.0
}

// Use as Home Screen (HomeMode.kt): the switch, the device's other apps for the Apps page, and the
// Quick Menu's device controls. Called from src-tauri/src/android.rs (android_home).
@TauriPlugin
class HomePlugin(private val activity: Activity) : Plugin(activity) {
  private val pm: PackageManager get() = activity.packageManager
  private val audio: AudioManager? get() = activity.getSystemService(Context.AUDIO_SERVICE) as? AudioManager

  private fun stateOf(): JSObject {
    val ret = JSObject()
    ret.put("supported", HomeMode.supported(activity))
    ret.put("on", HomeMode.isOn(activity))
    ret.put("isDefault", HomeMode.isDefault(activity))
    return ret
  }

  @Command
  fun state(invoke: Invoke) {
    invoke.resolve(stateOf())
  }

  // On: the door opens and Android's own question comes up, unless the launcher is already the one
  // Home opens. Off: the door closes, and Android goes back to the device's own home screen.
  @Command
  fun set(invoke: Invoke) {
    val args = invoke.parseArgs(HomeOnArgs::class.java)
    if (args.on && !HomeMode.supported(activity)) {
      invoke.reject("This device doesn't let apps be its home screen.")
      return
    }
    HomeMode.setOn(activity, args.on)
    activity.runOnUiThread { (activity as? MainActivity)?.refreshBars() }
    if (args.on && !HomeMode.isDefault(activity)) HomeMode.openPicker(activity)
    invoke.resolve(stateOf())
  }

  // Android's page for picking the home app (Quick Menu > Device Home Screen).
  @Command
  fun picker(invoke: Invoke) {
    HomeMode.openPicker(activity)
    invoke.resolve()
  }

  // The page is up: this start counts as a good one (Safe Start counts the ones that never got here).
  @Command
  fun ready(invoke: Invoke) {
    HomeMode.resetStarts(activity)
    invoke.resolve()
  }

  // Every app with an icon on the device, the built-in ones too (Settings, Camera, the Play Store),
  // as {pkg, name, icon}: the icon a small PNG in base64. The launcher itself is left out.
  @Command
  fun apps(invoke: Invoke) {
    Thread {
      try {
        val main = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
        @Suppress("DEPRECATION")
        val found = pm.queryIntentActivities(main, 0)
        val list = JSArray()
        val seen = HashSet<String>()
        for (r in found) {
          val pkg = r.activityInfo?.packageName ?: continue
          if (pkg == activity.packageName || !seen.add(pkg)) continue
          val one = JSObject()
          one.put("pkg", pkg)
          one.put("name", r.loadLabel(pm).toString())
          one.put("icon", png(square(r.loadIcon(pm), 96)))
          list.put(one)
        }
        val out = JSObject()
        out.put("apps", list)
        invoke.resolve(out)
      } catch (e: Exception) {
        invoke.reject(e.message ?: "Couldn't list the apps.")
      }
    }.start()
  }

  @Command
  fun open(invoke: Invoke) {
    val args = invoke.parseArgs(HomePkgArgs::class.java)
    val i = pm.getLaunchIntentForPackage(args.pkg)
    if (i == null) {
      invoke.reject("It isn't installed on this device.")
      return
    }
    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    activity.startActivity(i)
    invoke.resolve()
  }

  // Android's own pages and small pop-up panels. Since Android 10 an app can't turn Wi-Fi on or off
  // itself, so the Quick Menu opens Android's panel for it. appinfo: a game's page with Force Stop
  // (Android 14 and newer don't let one app close another).
  @Command
  fun panel(invoke: Invoke) {
    val args = invoke.parseArgs(HomePanelArgs::class.java)
    val q = Build.VERSION.SDK_INT >= 29
    val i = when (args.kind) {
      "wifi" -> Intent(if (q) Settings.Panel.ACTION_WIFI else Settings.ACTION_WIFI_SETTINGS)
      "bluetooth" -> Intent(Settings.ACTION_BLUETOOTH_SETTINGS)
      "appinfo" -> Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS, Uri.parse("package:" + args.pkg))
      else -> Intent(Settings.ACTION_SETTINGS)
    }
    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    try { activity.startActivity(i) } catch (e: Exception) {
      activity.startActivity(Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    }
    invoke.resolve()
  }

  // For the top bar and the Quick Menu: battery, media volume and the launcher's brightness
  // (-1 while it follows the device's own).
  @Command
  fun status(invoke: Invoke) {
    val ret = JSObject()
    val bm = activity.getSystemService(Context.BATTERY_SERVICE) as? BatteryManager
    if (bm != null) {
      val level = bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY)
      if (level in 0..100) ret.put("battery", level)
      ret.put("charging", bm.isCharging)
    }
    audio?.let {
      ret.put("volume", it.getStreamVolume(AudioManager.STREAM_MUSIC))
      ret.put("volumeMax", it.getStreamMaxVolume(AudioManager.STREAM_MUSIC))
    }
    activity.runOnUiThread {
      ret.put("brightness", activity.window.attributes.screenBrightness.toDouble())
      ret.put("deviceBrightness", deviceBrightness())
      invoke.resolve(ret)
    }
  }

  // Media volume, 0 to its top step. Do Not Disturb can refuse it; the page then shows what it is.
  @Command
  fun volume(invoke: Invoke) {
    val args = invoke.parseArgs(HomeLevelArgs::class.java)
    val a = audio
    if (a == null) {
      invoke.reject("No volume control here.")
      return
    }
    val max = a.getStreamMaxVolume(AudioManager.STREAM_MUSIC)
    val step = args.level.toInt().coerceIn(0, max)
    try { a.setStreamVolume(AudioManager.STREAM_MUSIC, step, 0) } catch (e: SecurityException) { /* Do Not Disturb */ }
    invoke.resolve()
  }

  // The launcher's own screen, 0 to 1. Changing the whole device's brightness needs a permission the
  // player would have to grant on a page of its own, so this stays with the launcher's window.
  @Command
  fun brightness(invoke: Invoke) {
    val args = invoke.parseArgs(HomeLevelArgs::class.java)
    activity.runOnUiThread {
      val w = activity.window
      w.attributes = w.attributes.also { it.screenBrightness = args.level.toFloat().coerceIn(0.02f, 1f) }
      invoke.resolve()
    }
  }

  // Notifications: Big Picture mode hides Android's bars, so they show for a moment and the player
  // can pull Android's own list down from the top.
  @Command
  fun bars(invoke: Invoke) {
    activity.runOnUiThread {
      (activity as? MainActivity)?.peekBars()
      invoke.resolve()
    }
  }

  private fun deviceBrightness(): Double {
    val v = try { Settings.System.getInt(activity.contentResolver, Settings.System.SCREEN_BRIGHTNESS) } catch (e: Exception) { 128 }
    return (v.coerceIn(0, 255) / 255.0)
  }

  private fun square(d: Drawable, size: Int): Bitmap {
    val b = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    d.setBounds(0, 0, size, size)
    d.draw(Canvas(b))
    return b
  }

  private fun png(b: Bitmap): String {
    val out = ByteArrayOutputStream()
    b.compress(Bitmap.CompressFormat.PNG, 100, out)
    return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
  }
}
