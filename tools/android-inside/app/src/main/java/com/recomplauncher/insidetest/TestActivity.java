package com.recomplauncher.insidetest;

import android.app.Activity;
import android.content.Intent;
import android.os.Bundle;
import android.util.Log;
import android.widget.TextView;
import com.recomplauncher.app.inside.Inside;
import java.io.File;

/** Stands in for the launcher: `--es apk FILE` puts a game in, `--es play PACKAGE` opens it. */
public class TestActivity extends Activity {
  private TextView text;

  @Override
  protected void onCreate(Bundle b) {
    super.onCreate(b);
    text = new TextView(this);
    text.setTextSize(24);
    text.setText("\n\n  LAUNCHER");
    setContentView(text);
    handle(getIntent());
  }

  @Override
  protected void onNewIntent(Intent i) {
    super.onNewIntent(i);
    handle(i);
  }

  private void handle(Intent i) {
    String apk = i.getStringExtra("apk");
    String play = i.getStringExtra("play");
    if (play != null) Inside.open(this, play, null);
    if (apk == null) return;
    new Thread(() -> {
      try {
        Inside.install(this, new File(apk));
        Log.i("RLInside", "TEST installed");
      } catch (Exception e) {
        Log.e("RLInside", "TEST install failed", e);
      }
    }).start();
  }
}
