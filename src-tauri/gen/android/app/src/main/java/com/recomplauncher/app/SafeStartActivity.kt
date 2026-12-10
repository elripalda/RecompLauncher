package com.recomplauncher.app

import android.app.Activity
import android.content.Intent
import android.graphics.Color
import android.graphics.Typeface
import android.graphics.drawable.GradientDrawable
import android.graphics.drawable.StateListDrawable
import android.os.Bundle
import android.provider.Settings
import android.util.TypedValue
import android.view.Gravity
import android.view.View
import android.widget.Button
import android.widget.LinearLayout
import android.widget.ScrollView
import android.widget.TextView

// Safe Start: the launcher is the home screen and its last starts never got going (a crash, a page
// that wouldn't load). Instead of trying again on every Home press, this plain screen offers a way
// out. It's built without the launcher's page or core, so it opens even when they can't, and a
// controller's d-pad and A work on its buttons as on any Android screen. Its words are fixed
// English: the launcher's translations live in its page, which is what isn't starting.
class SafeStartActivity : Activity() {
  private fun dp(v: Int): Int = TypedValue.applyDimension(TypedValue.COMPLEX_UNIT_DIP, v.toFloat(), resources.displayMetrics).toInt()

  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val col = LinearLayout(this)
    col.orientation = LinearLayout.VERTICAL
    col.gravity = Gravity.CENTER_HORIZONTAL
    col.setPadding(dp(32), dp(40), dp(32), dp(40))

    col.addView(text("SAFE START", 13f, Color.parseColor("#34F2E8"), true))
    col.addView(text("Let's get you home", 30f, Color.WHITE, true).also { it.setPadding(0, dp(10), 0, dp(8)) })
    col.addView(text("RecompLauncher closed while starting a few times in a row. Your games and saves are fine.", 16f, Color.parseColor("#A7B3C4"), false).also { it.setPadding(0, 0, 0, dp(28)) })

    val again = button("Try Again", "Start RecompLauncher as normal") {
      HomeMode.resetStarts(this)
      startActivity(Intent(this, MainActivity::class.java).putExtra(HomeMode.EXTRA_HOME, true).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
      finish()
    }
    col.addView(again)
    col.addView(button("Use the Device Home Screen", "Switch back for now. Turn it on again in RecompLauncher's Settings") {
      HomeMode.setOn(this, false)
      HomeMode.openPicker(this)
      finish()
    })
    col.addView(button("Open Android Settings", "Wi-Fi, apps, storage and everything else") {
      startActivity(Intent(Settings.ACTION_SETTINGS).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK))
    })

    val scroll = ScrollView(this)
    scroll.isFillViewport = true
    scroll.setBackgroundColor(Color.parseColor("#0B1220"))
    val holder = LinearLayout(this)
    holder.gravity = Gravity.CENTER
    holder.addView(col, LinearLayout.LayoutParams(dp(560).coerceAtMost(resources.displayMetrics.widthPixels), LinearLayout.LayoutParams.WRAP_CONTENT))
    scroll.addView(holder, LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.MATCH_PARENT))
    setContentView(scroll)
    again.requestFocus()
  }

  // Back here would only show this screen again on the next Home press: it stays.
  @Deprecated("Back stays on this screen")
  override fun onBackPressed() {}

  private fun text(s: String, size: Float, color: Int, bold: Boolean): TextView {
    val v = TextView(this)
    v.text = s
    v.textSize = size
    v.setTextColor(color)
    v.gravity = Gravity.CENTER
    if (bold) v.typeface = Typeface.DEFAULT_BOLD
    return v
  }

  private fun box(fill: String, edge: String, width: Int): GradientDrawable {
    val g = GradientDrawable()
    g.cornerRadius = dp(18).toFloat()
    g.setColor(Color.parseColor(fill))
    g.setStroke(width, Color.parseColor(edge))
    return g
  }

  private fun button(label: String, sub: String, run: () -> Unit): View {
    val b = Button(this)
    b.isAllCaps = false
    b.text = "$label\n$sub"
    b.textSize = 16f
    b.setTextColor(Color.WHITE)
    b.gravity = Gravity.START or Gravity.CENTER_VERTICAL
    b.setPadding(dp(22), dp(14), dp(22), dp(14))
    // The one with focus (a controller's d-pad) gets a white ring, as Big Picture mode's do.
    val bg = StateListDrawable()
    bg.addState(intArrayOf(android.R.attr.state_focused), box("#26F4F8FC", "#F4F8FC", dp(3)))
    bg.addState(intArrayOf(android.R.attr.state_pressed), box("#26F4F8FC", "#34F2E8", dp(2)))
    bg.addState(intArrayOf(), box("#0FF4F8FC", "#1FF4F8FC", dp(1)))
    b.background = bg
    b.stateListAnimator = null
    b.isFocusableInTouchMode = false
    b.setOnClickListener { run() }
    val lp = LinearLayout.LayoutParams(LinearLayout.LayoutParams.MATCH_PARENT, LinearLayout.LayoutParams.WRAP_CONTENT)
    lp.bottomMargin = dp(12)
    b.layoutParams = lp
    return b
  }
}
