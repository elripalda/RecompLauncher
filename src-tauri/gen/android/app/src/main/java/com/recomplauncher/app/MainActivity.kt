package com.recomplauncher.app

import android.content.res.Configuration
import android.graphics.Color
import android.os.Build
import android.os.Bundle
import android.view.View
import android.webkit.WebView
import androidx.activity.enableEdgeToEdge
import androidx.core.view.ViewCompat
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat

class MainActivity : TauriActivity() {
  // The phone layout draws under the clock bar and beside the camera hole itself, and fades what
  // scrolls under them. Big Picture mode is full screen like a console. Both reach under the camera
  // hole and keep their words and buttons clear of it themselves, so no black strip runs down that side.
  private var phone = false
  // Dark icons on the bars, for the phone layout's light theme.
  private var lightBars = false
  // Called when the room at the edges changes (ScreenPlugin tells the page).
  var onInsets: (() -> Unit)? = null
  // The page. Android gives a view focus only on the first touch, and a controller's buttons and
  // stick reach only the view with focus, so a player who picked up a controller first (a handheld,
  // a phone in a grip) got nothing until they touched the screen. The page takes focus as soon as
  // it's made, and again whenever the window comes back to the front.
  private var web: WebView? = null
  // A handheld's second, smaller screen (the AYN Thor's lower one): the page the launcher sends for it
  // shows there while the launcher is in front (SecondScreen.kt). Made on first use, once the
  // activity can reach Android's services.
  val second: SecondScreen by lazy { SecondScreen(this) }

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    web = webView
    webView.isFocusableInTouchMode = true
    // Once it's in the window: a view that isn't there yet can't take focus.
    webView.post { webView.requestFocus() }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    // With three buttons at the bottom, Android would put its own grey strip behind them.
    if (Build.VERSION.SDK_INT >= 29) window.isNavigationBarContrastEnforced = false
    showBars()
    watchEdges()
  }

  fun useEdges(phone: Boolean, light: Boolean) {
    this.phone = phone
    lightBars = light
    showBars()
    ViewCompat.requestApplyInsets(findViewById(android.R.id.content))
  }

  // What the system draws over the window at each edge right now: top, right, bottom, left.
  fun edgeInsets(): IntArray {
    val all = ViewCompat.getRootWindowInsets(window.decorView) ?: return intArrayOf(0, 0, 0, 0)
    val i = all.getInsets(WindowInsetsCompat.Type.systemBars() or WindowInsetsCompat.Type.displayCutout())
    return intArrayOf(i.top, i.right, i.bottom, i.left)
  }

  // The page gets the whole window in either layout and is told when the room at the edges changes;
  // it asks for the sizes (edgeInsets) and keeps clear of the hole and the bars itself.
  private fun watchEdges() {
    window.decorView.setBackgroundColor(Color.BLACK)
    val content = findViewById<View>(android.R.id.content)
    ViewCompat.setOnApplyWindowInsetsListener(content) { v, insets ->
      v.setPadding(0, 0, 0, 0)
      onInsets?.invoke()
      insets
    }
  }

  override fun onStart() {
    super.onStart()
    second.start()
  }

  // A game started (or the player left): the small screen is free for it.
  override fun onStop() {
    second.stop()
    super.onStop()
  }

  override fun onWindowFocusChanged(hasFocus: Boolean) {
    super.onWindowFocusChanged(hasFocus)
    if (hasFocus) {
      showBars()
      web?.let { if (!it.hasFocus()) it.requestFocus() }
    }
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    showBars()
  }

  // The phone layout held upright (or on a tablet, either way) shows the clock and the system's
  // bottom strip like any app. A phone held sideways, and Big Picture mode, are full screen: a
  // swipe from the edge shows the bars for a moment.
  private fun showBars() {
    val bars = WindowCompat.getInsetsController(window, window.decorView)
    bars.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    val cfg = resources.configuration
    val sideways = cfg.orientation == Configuration.ORIENTATION_LANDSCAPE
    val small = cfg.smallestScreenWidthDp < 600
    if (phone && !(sideways && small)) {
      bars.isAppearanceLightStatusBars = lightBars
      bars.isAppearanceLightNavigationBars = lightBars
      bars.show(WindowInsetsCompat.Type.systemBars())
    } else {
      bars.hide(WindowInsetsCompat.Type.systemBars())
    }
  }
}
