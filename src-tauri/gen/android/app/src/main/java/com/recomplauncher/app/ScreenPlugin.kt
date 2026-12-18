package com.recomplauncher.app

import android.app.Activity
import android.app.ActivityManager
import android.content.Context
import android.content.pm.ActivityInfo
import android.os.Build
import android.view.HapticFeedbackConstants
import android.view.InputDevice
import android.view.OrientationEventListener
import android.view.WindowManager
import android.webkit.WebView
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import org.json.JSONObject

@InvokeArg
class OrientationArgs {
  var landscape: Boolean = false
}

@InvokeArg
class EdgesArgs {
  var phone: Boolean = false
  var light: Boolean = false
}

@InvokeArg
class SecondArgs {
  var html: String? = null
  var body: String? = null
  var off: Boolean = false
}

@InvokeArg
class HapticArgs {
  var kind: String = "tap"
}

// The launcher's own window: which way it turns, what it draws under, a tick under the finger,
// and going to the background. Called from src-tauri/src/android.rs.
@TauriPlugin
class ScreenPlugin(private val activity: Activity) : Plugin(activity) {
  private val main: MainActivity? get() = activity as? MainActivity
  private var page: WebView? = null

  // When the room at the edges changes (the phone turned, the bars came or went), the page is
  // told to ask for the new sizes: the phone layout, or Big Picture mode (tv.js).
  override fun load(webView: WebView) {
    page = webView
    main?.onInsets = {
      webView.post { webView.evaluateJavascript("window.phoneInsets&&window.phoneInsets();window.tvInsets&&window.tvInsets()", null) }
    }
    // A handheld's second screen (SecondScreen.kt): a tap on a game there, and the screen coming or going.
    main?.second?.onTap = { what ->
      webView.post { webView.evaluateJavascript("window.secondTap&&window.secondTap(" + JSONObject.quote(what) + ")", null) }
    }
    main?.second?.onScreen = { has ->
      webView.post { webView.evaluateJavascript("window.secondScreen&&window.secondScreen(" + has + ")", null) }
    }
  }

  // Big Picture mode is drawn sideways and turns only between the two sideways ways. The phone
  // layout follows the phone, as the player's rotation lock says.
  @Command
  fun orientation(invoke: Invoke) {
    val args = invoke.parseArgs(OrientationArgs::class.java)
    activity.runOnUiThread {
      // The page puts a dark cover up before it asks, so the turn is a plain fade between two dark
      // screens instead of the spinning snapshot of a half-drawn page.
      val w = activity.window
      w.attributes = w.attributes.also { it.rotationAnimation = WindowManager.LayoutParams.ROTATION_ANIMATION_CROSSFADE }
      if (args.landscape) activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE else release()
      // Turning the phone by hand afterwards rotates as usual.
      w.decorView.postDelayed({ w.attributes = w.attributes.also { it.rotationAnimation = WindowManager.LayoutParams.ROTATION_ANIMATION_ROTATE } }, 2000)
      invoke.resolve()
    }
  }

  // Back to the phone layout, which turns with the phone. Android only turns a window when the phone
  // itself turns, so a phone lying flat (or held upright all along) stayed sideways after Big
  // Picture mode until it was turned. The phone's own tilt says how to start: sideways if it's held
  // sideways, upright otherwise (flat counts as upright), then it turns with the phone again.
  private fun release() {
    val free = ActivityInfo.SCREEN_ORIENTATION_FULL_USER
    if (activity.resources.configuration.smallestScreenWidthDp >= 600) {
      activity.requestedOrientation = free
      return
    }
    var done = false
    var tilt: OrientationEventListener? = null
    val settle = { held: Int ->
      if (!done) {
        done = true
        tilt?.disable()
        val sideways = held in 45..135 || held in 225..315
        if (sideways) {
          activity.requestedOrientation = free
        } else {
          activity.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
          activity.window.decorView.postDelayed({ if (activity.requestedOrientation == ActivityInfo.SCREEN_ORIENTATION_PORTRAIT) activity.requestedOrientation = free }, 1200)
        }
      }
    }
    val l = object : OrientationEventListener(activity) {
      override fun onOrientationChanged(o: Int) { activity.runOnUiThread { settle(o) } }
    }
    tilt = l
    if (l.canDetectOrientation()) {
      l.enable()
      activity.window.decorView.postDelayed({ settle(OrientationEventListener.ORIENTATION_UNKNOWN) }, 300)
    } else {
      settle(OrientationEventListener.ORIENTATION_UNKNOWN)
    }
  }

  // The phone layout draws under the clock bar and beside the camera hole; Big Picture mode hides
  // the bars. Both keep their words and buttons clear of the hole themselves.
  @Command
  fun edges(invoke: Invoke) {
    val args = invoke.parseArgs(EdgesArgs::class.java)
    activity.runOnUiThread {
      main?.useEdges(args.phone, args.light)
      invoke.resolve()
    }
  }

  // The room the system takes at each edge, in the page's own pixels.
  @Command
  fun insets(invoke: Invoke) {
    activity.runOnUiThread {
      val px = main?.edgeInsets() ?: intArrayOf(0, 0, 0, 0)
      val density = activity.resources.displayMetrics.density
      val ret = JSObject()
      ret.put("top", (px[0] / density).toDouble())
      ret.put("right", (px[1] / density).toDouble())
      ret.put("bottom", (px[2] / density).toDouble())
      ret.put("left", (px[3] / density).toDouble())
      // A foldable's folds, and where a half-open one folds (Flex mode), from the top of the window.
      ret.put("folds", main?.folds ?: 0)
      val fold = main?.foldAt
      ret.put("foldTop", if (fold != null) (fold[0] / density).toDouble() else 0.0)
      ret.put("foldBottom", if (fold != null) (fold[1] / density).toDouble() else 0.0)
      invoke.resolve(ret)
    }
  }

  // What kind of screen this is: the smaller side in dp (600 and up is a tablet), and whether a
  // controller is built in (a handheld like a Retroid or an Odin), which a plugged-in or Bluetooth
  // one is not. And how much the phone has to give: its memory in MB, whether Android counts it as
  // a low-memory phone, and its processor cores, so the phone layout can go easy on older phones.
  // And its Android and processor types, for which games it can run.
  @Command
  fun device(invoke: Invoke) {
    val ret = JSObject()
    ret.put("sw", activity.resources.configuration.smallestScreenWidthDp)
    val am = activity.getSystemService(Context.ACTIVITY_SERVICE) as? ActivityManager
    if (am != null) {
      val mem = ActivityManager.MemoryInfo()
      am.getMemoryInfo(mem)
      ret.put("ram", mem.totalMem / (1024 * 1024))
      ret.put("low", am.isLowRamDevice)
    }
    ret.put("cores", Runtime.getRuntime().availableProcessors())
    var pad = false
    for (id in InputDevice.getDeviceIds()) {
      val d = InputDevice.getDevice(id) ?: continue
      val gamepad = d.sources and InputDevice.SOURCE_GAMEPAD == InputDevice.SOURCE_GAMEPAD
      val stick = d.sources and InputDevice.SOURCE_JOYSTICK == InputDevice.SOURCE_JOYSTICK
      val external = if (Build.VERSION.SDK_INT >= 29) d.isExternal else true
      if (gamepad && stick && !external && !d.isVirtual) pad = true
    }
    ret.put("pad", pad)
    // Which games this phone can run: its Android (API level) and the processor types it runs
    // apps for, best first (catalog.rs android_needs).
    ret.put("sdk", Build.VERSION.SDK_INT)
    ret.put("abis", Build.SUPPORTED_ABIS.joinToString(","))
    invoke.resolve(ret)
  }

  // The page for a handheld's second, smaller screen (ui/second.js builds it): sent once, then what it
  // shows whenever that changes, or off to take it down. Answers whether there is such a screen,
  // whether the page is on it, and whether Android still has the page (not after the window was made
  // again: then it's sent again).
  @Command
  fun second(invoke: Invoke) {
    val args = invoke.parseArgs(SecondArgs::class.java)
    activity.runOnUiThread {
      val s = main?.second
      s?.set(args.html, args.body, args.off)
      val ret = JSObject()
      ret.put("screen", s?.hasScreen() == true)
      ret.put("shown", s?.shown() == true)
      ret.put("page", s?.hasPage() == true)
      invoke.resolve(ret)
    }
  }

  // A tick under the finger (or in the hand, with a controller). Each kind has its own feel where the
  // phone has it (Android 14 added finer ones), else the nearest older one. Android itself leaves it
  // out when the player turned touch feedback off.
  @Command
  fun haptic(invoke: Invoke) {
    val args = invoke.parseArgs(HapticArgs::class.java)
    val kind = hapticOf(args.kind, Build.VERSION.SDK_INT)
    activity.runOnUiThread {
      (page ?: activity.window.decorView).performHapticFeedback(kind)
      invoke.resolve()
    }
  }

  // tick: the highlight moves. tab: another section. open/back: a page opens or closes. on/off: a
  // switch. ok: Play, a download done. bump: nothing more that way. tap: anything else.
  private fun hapticOf(kind: String, sdk: Int): Int = when (kind) {
    "tick" -> if (sdk >= 34) HapticFeedbackConstants.SEGMENT_FREQUENT_TICK else HapticFeedbackConstants.CLOCK_TICK
    "tab" -> if (sdk >= 34) HapticFeedbackConstants.SEGMENT_TICK else HapticFeedbackConstants.CLOCK_TICK
    "open" -> if (sdk >= 34) HapticFeedbackConstants.GESTURE_THRESHOLD_ACTIVATE else HapticFeedbackConstants.CONTEXT_CLICK
    "back" -> if (sdk >= 34) HapticFeedbackConstants.GESTURE_THRESHOLD_DEACTIVATE else HapticFeedbackConstants.CLOCK_TICK
    "on" -> if (sdk >= 34) HapticFeedbackConstants.TOGGLE_ON else HapticFeedbackConstants.VIRTUAL_KEY
    "off" -> if (sdk >= 34) HapticFeedbackConstants.TOGGLE_OFF else HapticFeedbackConstants.VIRTUAL_KEY
    "ok" -> if (sdk >= 30) HapticFeedbackConstants.CONFIRM else HapticFeedbackConstants.VIRTUAL_KEY
    "bump" -> if (sdk >= 30) HapticFeedbackConstants.REJECT else HapticFeedbackConstants.LONG_PRESS
    else -> HapticFeedbackConstants.VIRTUAL_KEY
  }

  // Back on the phone layout's Home: the launcher goes to the background, as other apps do.
  @Command
  fun toBack(invoke: Invoke) {
    activity.runOnUiThread {
      activity.moveTaskToBack(true)
      invoke.resolve()
    }
  }
}
