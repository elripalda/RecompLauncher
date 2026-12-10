package com.recomplauncher.app

import android.content.ComponentName
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.os.Build
import android.provider.Settings

// Use as Home Screen: the launcher as the device's home screen, which the player turns on in
// Settings. It's off until then: the "I can be the home screen" door (HomeEntry in the manifest)
// ships switched off, so Android doesn't list the launcher as a home app at all. Turning it on opens
// the door and asks Android's own question; turning it off closes the door, and Android goes back to
// the device's own home screen by itself.
object HomeMode {
  private const val PREFS = "home_mode"
  // Starts that never got as far as the page saying it's up (HomePlugin.ready). Three in a row while
  // it's the home screen and the next Home press opens Safe Start instead (SafeStartActivity).
  private const val PENDING = "pending_starts"
  const val SAFE_AFTER = 3
  // Set on the intent to MainActivity when it came from the Home button or the device starting.
  const val EXTRA_HOME = "rl_home"

  private fun door(ctx: Context) = ComponentName(ctx, "com.recomplauncher.app.HomeEntry")

  // Android TV and Google TV have no home-app picker and block other home screens, so the switch
  // isn't offered there.
  fun supported(ctx: Context): Boolean {
    val pm = ctx.packageManager
    return !pm.hasSystemFeature(PackageManager.FEATURE_LEANBACK) && !pm.hasSystemFeature("android.software.leanback_only")
  }

  fun isOn(ctx: Context): Boolean =
    ctx.packageManager.getComponentEnabledSetting(door(ctx)) == PackageManager.COMPONENT_ENABLED_STATE_ENABLED

  fun setOn(ctx: Context, on: Boolean) {
    val state = if (on) PackageManager.COMPONENT_ENABLED_STATE_ENABLED else PackageManager.COMPONENT_ENABLED_STATE_DEFAULT
    ctx.packageManager.setComponentEnabledSetting(door(ctx), state, PackageManager.DONT_KILL_APP)
    resetStarts(ctx)
  }

  // Whether pressing Home opens the launcher right now (the player picked it in Android's question).
  fun isDefault(ctx: Context): Boolean {
    val home = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME)
    val r = ctx.packageManager.resolveActivity(home, PackageManager.MATCH_DEFAULT_ONLY) ?: return false
    return r.activityInfo?.packageName == ctx.packageName
  }

  // Android's own page for picking the home app. Settings itself when a device has none.
  fun pickerIntent(): Intent {
    val i = Intent(Settings.ACTION_HOME_SETTINGS)
    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    return i
  }

  fun openPicker(ctx: Context) {
    try { ctx.startActivity(pickerIntent()) } catch (e: Exception) {
      val all = if (Build.VERSION.SDK_INT >= 24) Intent(Settings.ACTION_MANAGE_DEFAULT_APPS_SETTINGS) else Intent(Settings.ACTION_SETTINGS)
      all.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
      try { ctx.startActivity(all) } catch (e2: Exception) {
        ctx.startActivity(Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      }
    }
  }

  private fun prefs(ctx: Context) = ctx.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
  fun pendingStarts(ctx: Context): Int = prefs(ctx).getInt(PENDING, 0)
  // Counted only while it's the home screen: a player who never turns it on is never stopped.
  fun countStart(ctx: Context) { if (isOn(ctx)) prefs(ctx).edit().putInt(PENDING, pendingStarts(ctx) + 1).commit() }
  fun resetStarts(ctx: Context) { prefs(ctx).edit().putInt(PENDING, 0).commit() }
}
