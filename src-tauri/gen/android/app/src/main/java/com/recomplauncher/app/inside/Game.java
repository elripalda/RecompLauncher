package com.recomplauncher.app.inside;

import android.app.Activity;
import android.app.Application;
import android.app.Instrumentation;
import android.content.ComponentName;
import android.content.ContentProvider;
import android.content.Context;
import android.content.ContextWrapper;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.pm.ComponentInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.ProviderInfo;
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
  private final PackageInfo all;
  private Application app;
  private int open;

  static Game of(Application launcher, String pkg) throws Exception {
    if (now == null) now = new Game(launcher, pkg);
    if (!now.pkg.equals(pkg)) throw new IllegalStateException("Another game is still open.");
    return now;
  }

  private Game(Application launcher, String pkg) throws Exception {
    this.launcher = launcher;
    this.pkg = pkg;
    PackageInfo p = Inside.info(launcher, pkg, PackageManager.GET_ACTIVITIES | PackageManager.GET_SERVICES | PackageManager.GET_PROVIDERS
        | PackageManager.GET_RECEIVERS | PackageManager.GET_META_DATA | PackageManager.GET_PERMISSIONS | PackageManager.GET_SIGNING_CERTIFICATES);
    if (p == null) throw new PackageManager.NameNotFoundException(pkg);
    all = p;
    info = Inside.place(launcher, p.applicationInfo);
    for (ComponentInfo[] some : new ComponentInfo[][] { p.activities, p.services, p.providers, p.receivers }) {
      if (some != null) for (ComponentInfo one : some) one.applicationInfo = info;
    }
    res = launcher.getPackageManager().getResourcesForApplication(info);
    first = Inside.first(p, res.getAssets());
    // Its classes see Android's and their own, never the launcher's.
    code = new PathClassLoader(info.sourceDir, info.nativeLibraryDir, Context.class.getClassLoader());
    Thread.currentThread().setContextClassLoader(code);
    launcher.registerActivityLifecycleCallbacks(this);
    Packages.use(launcher.getPackageManager(), p);
    Inside.note(launcher, pkg);
    Log.i(TAG, "Loaded " + pkg + " " + p.versionName + ", opens " + first.name + ", made for Android API " + info.targetSdkVersion);
  }

  ActivityInfo page(String name) {
    return Packages.find(all.activities, name);
  }

  Activity activity(String name) throws Exception {
    // As Android does it: the app and what it gets ready come before the class of any page.
    app();
    Log.i(TAG, "Opens " + name);
    return (Activity) code.loadClass(name).getDeclaredConstructor().newInstance();
  }

  private static void set(Class<?> in, String name, Object on, Object to) throws Exception {
    Field f = in.getDeclaredField(name);
    f.setAccessible(true);
    f.set(on, to);
  }

  private static Object get(Class<?> in, String name, Object on) throws Exception {
    Field f = in.getDeclaredField(name);
    f.setAccessible(true);
    return f.get(on);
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
    providers();
    a.onCreate();
    return a;
  }

  // Many libraries get themselves ready in a provider, which Android makes before the app starts.
  private void providers() {
    if (all.providers == null) return;
    for (ProviderInfo one : all.providers) {
      if (one.processName != null && one.processName.contains(":")) continue;
      try {
        ((ContentProvider) code.loadClass(one.name).getDeclaredConstructor().newInstance()).attachInfo(app, one);
      } catch (Throwable e) {
        Log.w(TAG, "Left out " + one.name, e);
      }
    }
  }

  Application made() {
    return app;
  }

  // Android has attached the activity to the launcher's app: before its onCreate it's given the
  // game's resources, folders and name instead.
  @Override
  public void onActivityPreCreated(Activity a, Bundle saved) {
    if (a.getClass().getClassLoader() != code) return;
    ActivityInfo page = page(a.getClass().getName());
    if (page == null) page = first;
    Intent asked = a.getIntent();
    asked.setExtrasClassLoader(code);
    boolean start = !asked.hasExtra(Inside.EXTRA_ACTIVITY);
    asked.removeExtra(Inside.EXTRA_ACTIVITY);
    asked.removeExtra(Inside.EXTRA_PACKAGE);
    asked.setComponent(new ComponentName(pkg, page.name));
    if (start) asked.setAction(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER).setData(null);
    try {
      set(Activity.class, "mApplication", a, app());
      set(ContextWrapper.class, "mBase", a, new GameContext(a.getBaseContext(), this));
      set(ContextThemeWrapper.class, "mResources", a, res);
      set(Activity.class, "mInstrumentation", a, new Starts((Instrumentation) get(Activity.class, "mInstrumentation", a), this));
      Resources.Theme theme = res.newTheme();
      int style = page.getThemeResource();
      theme.applyStyle(style != 0 ? style : android.R.style.Theme_DeviceDefault_NoActionBar_Fullscreen, true);
      a.setTheme(theme);
      a.setRequestedOrientation(page.screenOrientation);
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
    open--;
    if (open > 0 || !a.isFinishing()) return;
    Log.i(TAG, "Closed " + pkg);
    // One page can close just before the next opens.
    new Handler(Looper.getMainLooper()).postDelayed(() -> { if (open <= 0) Process.killProcess(Process.myPid()); }, 1500);
  }

  File data() {
    return new File(info.dataDir);
  }

  @Override public void onActivityCreated(Activity a, Bundle b) { open++; }
  @Override public void onActivityStarted(Activity a) {}
  @Override public void onActivityResumed(Activity a) { Log.i(TAG, "In front " + pkg); }
  @Override public void onActivityPaused(Activity a) {}
  @Override public void onActivityStopped(Activity a) {}
  @Override public void onActivitySaveInstanceState(Activity a, Bundle b) {}
}
