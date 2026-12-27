package com.recomplauncher.app.inside;

import android.app.Activity;
import android.app.AppComponentFactory;
import android.app.Application;
import android.content.Intent;
import android.util.Log;

/**
 * Android asks this for every activity it's about to make. When it's GameActivity, the answer is the
 * game's own activity, loaded from its APK (Game). Everything else is as usual.
 */
public class InsideFactory extends AppComponentFactory {
  private Application app;

  @Override
  public Application instantiateApplication(ClassLoader cl, String name) throws InstantiationException, IllegalAccessException, ClassNotFoundException {
    app = super.instantiateApplication(cl, name);
    return app;
  }

  @Override
  public Activity instantiateActivity(ClassLoader cl, String name, Intent intent) throws InstantiationException, IllegalAccessException, ClassNotFoundException {
    boolean page = name.equals(GamePage.class.getName());
    if (!page && !name.equals(GameActivity.class.getName()) || intent == null) return super.instantiateActivity(cl, name, intent);
    try {
      Game game = Game.of(app, intent.getStringExtra(Inside.EXTRA_PACKAGE));
      return game.activity(page ? intent.getStringExtra(Inside.EXTRA_ACTIVITY) : game.first.name);
    } catch (Throwable e) {
      Log.e(Game.TAG, "The game couldn't be loaded", e);
      return super.instantiateActivity(cl, name, intent);
    }
  }
}
