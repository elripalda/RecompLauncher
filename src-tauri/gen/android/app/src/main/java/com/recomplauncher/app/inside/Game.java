package com.recomplauncher.app.inside;

import android.app.Activity;
import android.app.Application;
import android.content.Context;
import android.content.ContextWrapper;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.res.Resources;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.Process;
import android.util.Log;
import android.view.ContextThemeWrapper;
import android.view.WindowManager;
import dalvik.system.PathClassLoader;
import java.io.File;
import java.lang.reflect.Field;
import java.lang.reflect.Method;

/** The one game this process runs: its code, its resources and its folders. */
final class Game implements Application.ActivityLifecycleCallbacks {
  static final String TAG = "RLInside";
  private static Game now;

  final Application launcher;
  final String pkg;
  final ApplicationInfo info;
  final ActivityInfo first;
  final Resources res;
  final ClassLoader code;
  private Application app;

  static Game of(Application launcher, String pkg) throws Exception {
    if (now == null) now = new Game(launcher, pkg);
    if (!now.pkg.equals(pkg)) throw new IllegalStateException("Another game is still open.");
    return now;
  }

  private Game(Application launcher, String pkg) throws Exception {
    this.launcher = launcher;
    this.pkg = pkg;
    PackageInfo p = Inside.info(launcher, pkg, PackageManager.GET_ACTIVITIES | PackageManager.GET_META_DATA);
    if (p == null) throw new PackageManager.NameNotFoundException(pkg);
    info = Inside.place(launcher, p.applicationInfo);
    res = launcher.getPackageManager().getResourcesForApplication(info);
    first = Inside.first(p, res.getAssets());
    first.applicationInfo = info;
    // Its classes see Android's and their own, never the launcher's.
    code = new PathClassLoader(info.sourceDir, info.nativeLibraryDir, Context.class.getClassLoader());
    Thread.currentThread().setContextClassLoader(code);
    launcher.registerActivityLifecycleCallbacks(this);
    Inside.note(launcher, pkg);
    Log.i(TAG, "Loaded " + pkg + " " + p.versionName + ", opens " + first.name + ", made for Android API " + info.targetSdkVersion);
  }

  Activity activity() throws Exception {
    return (Activity) code.loadClass(first.name).getDeclaredConstructor().newInstance();
  }

  private static void set(Class<?> in, String name, Object on, Object to) throws Exception {
    Field f = in.getDeclaredField(name);
    f.setAccessible(true);
    f.set(on, to);
  }

  // The game's own Application, when it has one, made before its first activity like Android does.
  private Application app() throws Exception {
    if (app != null) return app;
    String name = info.className == null ? "android.app.Application" : info.className;
    Application a = (Application) code.loadClass(name).getDeclaredConstructor().newInstance();
    GameContext base = new GameContext(launcher, this);
    app = a;
    Method attach = ContextWrapper.class.getDeclaredMethod("attachBaseContext", Context.class);
    attach.setAccessible(true);
    attach.invoke(a, base);
    // From here on the activity reports to this one, not to the launcher's.
    a.registerActivityLifecycleCallbacks(this);
    a.onCreate();
    return a;
  }

  Application made() {
    return app;
  }

  // Android has attached the activity to the launcher's app: before its onCreate it's given the
  // game's resources, folders and name instead.
  @Override
  public void onActivityPreCreated(Activity a, Bundle saved) {
    if (a.getClass().getClassLoader() != code) return;
    try {
      set(Activity.class, "mApplication", a, app());
      set(ContextWrapper.class, "mBase", a, new GameContext(a.getBaseContext(), this));
      set(ContextThemeWrapper.class, "mResources", a, res);
      Resources.Theme theme = res.newTheme();
      int style = first.getThemeResource();
      theme.applyStyle(style != 0 ? style : android.R.style.Theme_DeviceDefault_NoActionBar_Fullscreen, true);
      a.setTheme(theme);
      a.setRequestedOrientation(first.screenOrientation);
      // Android checks that a window belongs to the app that opens it.
      WindowManager.LayoutParams w = a.getWindow().getAttributes();
      w.packageName = launcher.getPackageName();
      a.getWindow().setAttributes(w);
    } catch (Exception e) {
      throw new IllegalStateException("The game's activity couldn't be set up", e);
    }
  }

  // The game is over: its process goes too, so the next start is a clean one, as with its own app.
  @Override
  public void onActivityDestroyed(Activity a) {
    if (!a.isFinishing()) return;
    Log.i(TAG, "Closed " + pkg);
    new Handler(Looper.getMainLooper()).postDelayed(() -> Process.killProcess(Process.myPid()), 500);
  }

  File data() {
    return new File(info.dataDir);
  }

  @Override public void onActivityCreated(Activity a, Bundle b) {}
  @Override public void onActivityStarted(Activity a) {}
  @Override public void onActivityResumed(Activity a) { Log.i(TAG, "In front " + pkg); }
  @Override public void onActivityPaused(Activity a) {}
  @Override public void onActivityStopped(Activity a) {}
  @Override public void onActivitySaveInstanceState(Activity a, Bundle b) {}
}
