package com.recomplauncher.app

import android.app.Activity
import android.app.Presentation
import android.content.Context
import android.graphics.Color
import android.graphics.drawable.ColorDrawable
import android.hardware.display.DisplayManager
import android.os.Build
import android.os.Bundle
import android.os.Handler
import android.os.Looper
import android.view.Display
import android.view.View
import android.view.WindowManager
import android.webkit.JavascriptInterface
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import org.json.JSONObject

// A handheld's second, smaller screen (the AYN Thor's lower screen, the Ayaneo Pocket DS's). While the
// launcher is open on the big screen, the small one shows a page the launcher builds (ui/second.js):
// the player's card, Continue Playing and their games as covers. A tap there is passed to the
// launcher, which opens the game up top.
//
// Only a screen smaller than the one the launcher is on is used, so a TV or a cast screen never gets
// it. Its window can't take focus: the controller's buttons keep going to the launcher up top, and a
// tap down there doesn't move them. It closes when the launcher goes to the back (a game started), so
// the small screen is free while the game runs, and comes back with the launcher.
class SecondScreen(private val activity: Activity) {
  // A tap on a game down there ("open:<id>" or "play:<id>"), and whether there is a small screen.
  var onTap: ((String) -> Unit)? = null
  var onScreen: ((Boolean) -> Unit)? = null

  private val displays = activity.getSystemService(Context.DISPLAY_SERVICE) as DisplayManager
  private val main = Handler(Looper.getMainLooper())
  // The page (its look, fonts and script) comes once; what it shows comes again whenever it changes.
  private var html: String? = null
  private var body: String? = null
  private var started = false
  private var room: Room? = null
  private var had: Boolean? = null

  private val watch = object : DisplayManager.DisplayListener {
    override fun onDisplayAdded(id: Int) = check()
    override fun onDisplayRemoved(id: Int) = check()
    override fun onDisplayChanged(id: Int) = check()
  }

  fun start() {
    if (started) return
    started = true
    displays.registerDisplayListener(watch, main)
    check()
  }

  fun stop() {
    if (!started) return
    started = false
    displays.unregisterDisplayListener(watch)
    close()
  }

  // From the launcher (ScreenPlugin.second): the page, what it shows now, or off to take it down.
  fun set(html: String?, body: String?, off: Boolean) {
    if (off) {
      this.html = null
      this.body = null
      close()
      return
    }
    if (body != null) this.body = body
    if (html != null && html != this.html) {
      this.html = html
      close()
    }
    val r = room
    if (r == null) check() else if (body != null) r.draw()
  }

  fun hasScreen(): Boolean = screen() != null
  fun shown(): Boolean = room != null
  fun hasPage(): Boolean = html != null

  // The small screen: one an app may show a page on, switched on, and smaller than the launcher's own.
  private fun screen(): Display? {
    @Suppress("DEPRECATION")
    val here: Display = (if (Build.VERSION.SDK_INT >= 30) activity.display else activity.windowManager.defaultDisplay) ?: return null
    val big = area(here)
    return displays.getDisplays(DisplayManager.DISPLAY_CATEGORY_PRESENTATION)
      .filter { it.displayId != here.displayId && it.isValid && it.state != Display.STATE_OFF && area(it) in 1 until big }
      .minByOrNull { area(it) }
  }

  private fun area(d: Display): Long {
    val m = d.mode
    return m.physicalWidth.toLong() * m.physicalHeight
  }

  // A screen came or went (the Thor's lower screen turned on or off): the launcher is told, and the
  // page goes up on it or comes down.
  private fun check() {
    val d = screen()
    val has = d != null
    if (has != had) {
      had = has
      onScreen?.invoke(has)
    }
    if (!started) return
    val r = room
    if (r != null && (d == null || r.display.displayId != d.displayId)) close()
    if (d != null && room == null && html != null) open(d)
  }

  private fun open(d: Display) {
    val r = Room(d)
    r.setOnDismissListener { if (room === r) room = null }
    try {
      r.show()
    } catch (e: WindowManager.InvalidDisplayException) {
      // The screen went away between the check and now.
      return
    }
    room = r
  }

  private fun close() {
    val r = room ?: return
    room = null
    r.dismiss()
  }

  // The page's window on the small screen.
  private inner class Room(d: Display) : Presentation(activity, d) {
    private var page: WebView? = null
    private var ready = false

    override fun onCreate(savedInstanceState: Bundle?) {
      super.onCreate(savedInstanceState)
      window?.apply {
        addFlags(WindowManager.LayoutParams.FLAG_NOT_FOCUSABLE)
        clearFlags(WindowManager.LayoutParams.FLAG_DIM_BEHIND)
        setBackgroundDrawable(ColorDrawable(Color.BLACK))
      }
      val w = WebView(context)
      w.setBackgroundColor(Color.rgb(8, 12, 20))
      w.isVerticalScrollBarEnabled = false
      w.isHorizontalScrollBarEnabled = false
      w.overScrollMode = View.OVER_SCROLL_NEVER
      w.settings.javaScriptEnabled = true
      w.settings.allowFileAccess = false
      // The page is ours alone: nothing in it may take it somewhere else.
      w.webViewClient = object : WebViewClient() {
        override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean = true
        override fun onPageFinished(view: WebView, url: String?) {
          ready = true
          draw()
        }
      }
      w.addJavascriptInterface(Bridge(this), "RL")
      setContentView(w)
      page = w
      w.loadDataWithBaseURL("https://recomplauncher.com/", html ?: "", "text/html", "utf-8", null)
    }

    fun draw() {
      val w = page ?: return
      val b = body ?: return
      if (!ready) return
      w.evaluateJavascript("window.rlDraw&&window.rlDraw(" + JSONObject.quote(b) + ")", null)
    }

    override fun onStop() {
      page?.let {
        it.removeJavascriptInterface("RL")
        it.destroy()
      }
      page = null
      ready = false
      super.onStop()
    }
  }

  // What the page may call: a tap on a game. It comes on the page's own thread, so it's passed on
  // from the main one, and only while that same page is still up (not one taken down since, nor the
  // page on a screen that took its place).
  private inner class Bridge(private val from: Room) {
    @JavascriptInterface
    fun tap(what: String) {
      main.post { if (room === from) onTap?.invoke(what) }
    }
  }
}
