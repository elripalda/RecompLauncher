package com.recomplauncher.app.inside;

import android.content.ComponentName;
import android.content.pm.ComponentInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.util.Log;
import java.lang.reflect.Field;
import java.lang.reflect.InvocationHandler;
import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Method;
import java.lang.reflect.Proxy;

/**
 * Android's list of apps as the game sees it: the game isn't installed, so questions about its own
 * package are answered from its APK. Every other question goes to Android. Only in the game's process.
 */
final class Packages implements InvocationHandler {
  private final Object real;
  private final PackageInfo own;

  private Packages(Object real, PackageInfo own) {
    this.real = real;
    this.own = own;
  }

  static void use(PackageManager now, PackageInfo own) {
    try {
      Class<?> thread = Class.forName("android.app.ActivityThread");
      Method get = thread.getDeclaredMethod("getPackageManager");
      Object real = get.invoke(null);
      Class<?> type = Class.forName("android.content.pm.IPackageManager");
      Object ours = Proxy.newProxyInstance(Packages.class.getClassLoader(), new Class<?>[] { type }, new Packages(real, own));
      Field all = thread.getDeclaredField("sPackageManager");
      all.setAccessible(true);
      all.set(null, ours);
      Field one = now.getClass().getDeclaredField("mPM");
      one.setAccessible(true);
      one.set(now, ours);
    } catch (ReflectiveOperationException | RuntimeException e) {
      Log.w(Game.TAG, "The game can't ask Android about itself", e);
    }
  }

  @Override
  public Object invoke(Object proxy, Method m, Object[] args) throws Throwable {
    Object first = args == null || args.length == 0 ? null : args[0];
    if (own.packageName.equals(first)) {
      if (m.getName().equals("getPackageInfo")) return own;
      if (m.getName().equals("getApplicationInfo")) return own.applicationInfo;
      if (m.getName().equals("getInstallerPackageName")) return null;
    }
    if (first instanceof ComponentName && own.packageName.equals(((ComponentName) first).getPackageName())) {
      String name = ((ComponentName) first).getClassName();
      if (m.getName().equals("getActivityInfo")) return find(own.activities, name);
      if (m.getName().equals("getServiceInfo")) return find(own.services, name);
      if (m.getName().equals("getProviderInfo")) return find(own.providers, name);
      if (m.getName().equals("getReceiverInfo")) return find(own.receivers, name);
      if (m.getName().equals("getComponentEnabledSetting")) return PackageManager.COMPONENT_ENABLED_STATE_DEFAULT;
      if (m.getName().equals("setComponentEnabledSetting")) return null;
    }
    try {
      return m.invoke(real, args);
    } catch (InvocationTargetException e) {
      throw e.getCause();
    }
  }

  static <T extends ComponentInfo> T find(T[] in, String name) {
    if (in != null) for (T one : in) if (one.name.equals(name)) return one;
    return null;
  }
}
