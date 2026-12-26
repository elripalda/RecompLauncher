package com.recomplauncher.app.inside;

import android.app.Activity;
import android.os.Bundle;
import android.widget.Toast;

/**
 * The name in the launcher's manifest that a game inside the launcher opens as. InsideFactory gives
 * Android the game's own activity in its place, so this one is only seen when the game can't be loaded.
 */
public class GameActivity extends Activity {
  @Override
  protected void onCreate(Bundle saved) {
    super.onCreate(null);
    Toast.makeText(this, "This game couldn't be opened inside RecompLauncher.", Toast.LENGTH_LONG).show();
    finish();
  }
}
