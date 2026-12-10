package com.recomplauncher.app

import android.app.Activity
import android.content.Intent
import android.os.Bundle

// Where the Home button and the device starting land once the player made the launcher the home
// screen (HomeEntry in the manifest points here). It draws nothing: it opens the launcher, which
// goes to the page the player picked (the page hears it through MainActivity), or Safe Start when
// the last starts never got going. It's a plain activity, so it opens even when the launcher can't.
class HomeActivity : Activity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    val next = if (HomeMode.pendingStarts(this) >= HomeMode.SAFE_AFTER) {
      Intent(this, SafeStartActivity::class.java)
    } else {
      Intent(this, MainActivity::class.java).putExtra(HomeMode.EXTRA_HOME, true)
    }
    next.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    startActivity(next)
    // No slide between two screens: the launcher is simply there.
    @Suppress("DEPRECATION")
    overridePendingTransition(0, 0)
    finish()
  }
}
