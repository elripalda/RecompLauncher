package com.recomplauncher.app.inside;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.IBinder;
import android.os.UserHandle;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;

/**
 * What an activity of the game starts other activities through. Android doesn't know the game's own
 * activities: one of them is opened as GamePage, which InsideFactory turns back into it. Anything
 * else (a file picker, the browser) goes to Android as it is.
 */
final class Starts extends Instrumentation {
  private final Instrumentation real;
  private final Game game;

  Starts(Instrumentation real, Game game) {
    this.real = real;
    this.game = game;
  }

  static Intent through(Game game, Intent i) {
    // Android's settings page of this app: what the player allows there, they allow the launcher.
    Uri about = i.getData();
    if (about != null && "package".equals(about.getScheme()) && game.pkg.equals(about.getSchemeSpecificPart())) {
      return new Intent(i).setData(Uri.fromParts("package", game.launcher.getPackageName(), null));
    }
    ComponentName to = i.getComponent();
    if (to == null || !to.getPackageName().equals(game.pkg) || game.page(to.getClassName()) == null) return i;
    Intent out = new Intent(i);
    out.setPackage(null);
    out.setComponent(new ComponentName(game.launcher, GamePage.class));
    out.putExtra(Inside.EXTRA_PACKAGE, game.pkg);
    out.putExtra(Inside.EXTRA_ACTIVITY, to.getClassName());
    // Pages of one game stay in its one task, and GamePage is one name for many of them: only what
    // the page may read goes along.
    out.setFlags(i.getFlags() & (Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_WRITE_URI_PERMISSION | Intent.FLAG_ACTIVITY_NO_ANIMATION));
    return out;
  }

  // Android's own methods of these names, which the public SDK doesn't show.
  public ActivityResult execStartActivity(Context who, IBinder thread, IBinder token, Activity from, Intent i, int code, Bundle options) {
    return call(new Class<?>[] { Context.class, IBinder.class, IBinder.class, Activity.class, Intent.class, int.class, Bundle.class }, who, thread, token, from, through(game, i), code, options);
  }

  public ActivityResult execStartActivity(Context who, IBinder thread, IBinder token, String from, Intent i, int code, Bundle options) {
    return call(new Class<?>[] { Context.class, IBinder.class, IBinder.class, String.class, Intent.class, int.class, Bundle.class }, who, thread, token, from, through(game, i), code, options);
  }

  public ActivityResult execStartActivity(Context who, IBinder thread, IBinder token, String from, Intent i, int code, Bundle options, UserHandle user) {
    return call(new Class<?>[] { Context.class, IBinder.class, IBinder.class, String.class, Intent.class, int.class, Bundle.class, UserHandle.class }, who, thread, token, from, through(game, i), code, options, user);
  }

  private ActivityResult call(Class<?>[] types, Object... args) {
    try {
      Method m = Instrumentation.class.getDeclaredMethod("execStartActivity", types);
      return (ActivityResult) m.invoke(real, args);
    } catch (InvocationTargetException e) {
      // No app for this, or not allowed: the game hears what Android said.
      if (e.getCause() instanceof RuntimeException) throw (RuntimeException) e.getCause();
      throw new IllegalStateException(e.getCause());
    } catch (ReflectiveOperationException e) {
      throw new IllegalStateException(e);
    }
  }
}
