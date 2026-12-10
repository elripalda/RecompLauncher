package com.recomplauncher.app

import android.content.Intent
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
import androidx.core.content.ContextCompat
import androidx.core.util.Consumer
import androidx.window.java.layout.WindowInfoTrackerCallbackAdapter
import androidx.window.layout.FoldingFeature
import androidx.window.layout.WindowInfoTracker
import androidx.window.layout.WindowLayoutInfo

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
  // A foldable's folds: how many the screen has open in front of the player (two on a TriFold opened
  // all the way, one on an open Fold), and, while it stands half-open with the fold running across
  // (Flex mode), where that fold is, in the window's pixels (top and bottom). The page asks with
  // ScreenPlugin.insets and is told when they change, like the edges.
  var folds = 0
  var foldAt: IntArray? = null
  private var foldWatch: WindowInfoTrackerCallbackAdapter? = null
  private val foldSeen = Consumer<WindowLayoutInfo> { info ->
    val all = info.displayFeatures.filterIsInstance<FoldingFeature>()
    val half = all.firstOrNull { it.state == FoldingFeature.State.HALF_OPENED && it.orientation == FoldingFeature.Orientation.HORIZONTAL }
    val at = half?.let { intArrayOf(it.bounds.top, it.bounds.bottom) }
    if (all.size != folds || !(at contentEquals foldAt)) {
      folds = all.size
      foldAt = at
      onInsets?.invoke()
    }
  }
  // A handheld's second, smaller screen (the AYN Thor's lower one): the page the launcher sends for it
  // shows there while the launcher is in front (SecondScreen.kt). Made on first use, once the
  // activity can reach Android's services.
  val second: SecondScreen by lazy { SecondScreen(this) }
  // Use as Home Screen (HomeMode.kt): whether the window came to the front from the Home button.
  // The page hears it each time the window comes back (homeBack in ui/home.js): from Home it goes to
  // the player's start page and keeps the game it opened as Now Playing; back any other way (the
  // game closed, or Back out of it) that game is done.
  private var fromHome = false

  override fun onWebViewCreate(webView: WebView) {
    super.onWebViewCreate(webView)
    web = webView
    webView.isFocusableInTouchMode = true
    // Once it's in the window: a view that isn't there yet can't take focus.
    webView.post { webView.requestFocus() }
  }

  override fun onCreate(savedInstanceState: Bundle?) {
    // A fresh start while it's the home screen: counted until the page says it's up (Safe Start).
    if (savedInstanceState == null) HomeMode.countStart(this)
    fromHome = intent?.getBooleanExtra(HomeMode.EXTRA_HOME, false) == true
    enableEdgeToEdge()
    super.onCreate(savedInstanceState)
    // With three buttons at the bottom, Android would put its own grey strip behind them.
    if (Build.VERSION.SDK_INT >= 29) window.isNavigationBarContrastEnforced = false
    showBars()
    watchEdges()
  }

  override fun onNewIntent(intent: Intent) {
    super.onNewIntent(intent)
    setIntent(intent)
    if (intent.getBooleanExtra(HomeMode.EXTRA_HOME, false)) fromHome = true
  }

  override fun onResume() {
    super.onResume()
    val home = fromHome
    fromHome = false
    web?.let { it.post { it.evaluateJavascript("window.homeBack&&window.homeBack($home)", null) } }
  }

  // Quick Menu > Notifications: Android's bars show for a few seconds so its list can be pulled down.
  fun peekBars() {
    val bars = WindowCompat.getInsetsController(window, window.decorView)
    bars.show(WindowInsetsCompat.Type.systemBars())
    window.decorView.postDelayed({ showBars() }, 5000)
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

  // Only while the window is on screen: a phone with no fold never hears anything.
  override fun onStart() {
    super.onStart()
    val w = foldWatch ?: WindowInfoTrackerCallbackAdapter(WindowInfoTracker.getOrCreate(this)).also { foldWatch = it }
    w.addWindowLayoutInfoListener(this, ContextCompat.getMainExecutor(this), foldSeen)
    second.start()
  }

  // A game started (or the player left): the small screen is free for it, and the folds aren't watched.
  override fun onStop() {
    foldWatch?.removeWindowLayoutInfoListener(foldSeen)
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

  // Use as Home Screen turned on or off: the bars follow at once.
  fun refreshBars() = showBars()

  // The phone layout held upright (or on a tablet, either way) shows the clock and the system's
  // bottom strip like any app. A phone held sideways, and Big Picture mode, are full screen: a
  // swipe from the edge shows the bars for a moment.
  private fun showBars() {
    val bars = WindowCompat.getInsetsController(window, window.decorView)
    bars.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
    val cfg = resources.configuration
    val sideways = cfg.orientation == Configuration.ORIENTATION_LANDSCAPE
    val small = cfg.smallestScreenWidthDp < 600
    // While the launcher is the device's home screen it's full screen everywhere, like a console's
    // home: a swipe from the edge still shows the bars for a moment (Quick Menu > Notifications too).
    if (phone && !(sideways && small) && !HomeMode.isOn(this)) {
      bars.isAppearanceLightStatusBars = lightBars
      bars.isAppearanceLightNavigationBars = lightBars
      bars.show(WindowInsetsCompat.Type.systemBars())
    } else {
      bars.hide(WindowInsetsCompat.Type.systemBars())
    }
  }
}
