package com.recomplauncher.app.inside;

import android.app.Activity;
import android.app.ActivityManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.pm.ActivityInfo;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.res.AssetManager;
import android.content.res.XmlResourceParser;
import android.net.Uri;
import android.os.Build;
import android.os.Process;
import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.Enumeration;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import org.xmlpull.v1.XmlPullParser;

/**
 * TEST BUILD ONLY. Games kept and run inside the launcher instead of being installed as Android
 * apps: the developer's normal APK is put in the launcher's own storage and its code is loaded in a
 * process of its own (GameActivity in the manifest, InsideFactory).
 *
 * A game's folder is files/inside/PACKAGE: game.apk, lib (its native code), data (its saves).
 * Android only loads code from files nobody can write, so the APK and the libraries are read-only.
 */
public final class Inside {
  public static final String EXTRA_PACKAGE = "com.recomplauncher.inside.PACKAGE";
  /** Which of the game's activities a GamePage stands for. */
  static final String EXTRA_ACTIVITY = "com.recomplauncher.inside.ACTIVITY";
  static final String PROCESS_END = ":game";
  private static final String ANDROID_NS = "http://schemas.android.com/apk/res/android";

  private Inside() {}

  /** The games this test build runs inside the launcher: assets/inside.txt, one package a line. */
  public static boolean wants(Context c, String pkg) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R || pkg == null) return false;
    try (BufferedReader r = new BufferedReader(new InputStreamReader(c.getAssets().open("inside.txt")))) {
      for (String line; (line = r.readLine()) != null; ) if (line.trim().equals(pkg)) return true;
    } catch (IOException e) {
      return false;
    }
    return false;
  }

  static File folder(Context c, String pkg) {
    if (!pkg.matches("[A-Za-z][A-Za-z0-9_]*(\\.[A-Za-z][A-Za-z0-9_]*)+")) throw new IllegalArgumentException("Bad package name.");
    return new File(new File(c.getFilesDir(), "inside"), pkg);
  }

  static File apk(Context c, String pkg) {
    return new File(folder(c, pkg), "game.apk");
  }

  static File libs(Context c, String pkg) {
    return new File(folder(c, pkg), "lib");
  }

  public static boolean has(Context c, String pkg) {
    try {
      return apk(c, pkg).isFile();
    } catch (IllegalArgumentException e) {
      return false;
    }
  }

  public static PackageInfo info(Context c, String pkg, int flags) {
    return c.getPackageManager().getPackageArchiveInfo(apk(c, pkg).getPath(), flags);
  }

  /** Puts a checked APK in the game's folder. Its saves (data) stay as they are. */
  public static void install(Context c, File from) throws IOException {
    PackageInfo info = c.getPackageManager().getPackageArchiveInfo(from.getPath(), 0);
    if (info == null) throw new IOException("That file isn't an Android app.");
    String pkg = info.packageName;
    stop(c);
    File dir = folder(c, pkg);
    File fresh = new File(dir, "new");
    wipe(fresh);
    File lib = new File(fresh, "lib");
    if (!lib.mkdirs()) throw new IOException("The game's folder couldn't be made.");
    File apk = new File(fresh, "game.apk");
    try (InputStream in = new FileInputStream(from)) {
      copy(in, apk);
    }
    unpackLibs(apk, lib);
    if (!apk.setReadOnly()) throw new IOException("The game's file couldn't be locked.");
    wipe(apk(c, pkg));
    wipe(libs(c, pkg));
    if (!lib.renameTo(libs(c, pkg)) || !apk.renameTo(apk(c, pkg))) throw new IOException("The game's files couldn't be put in place.");
    wipe(fresh);
  }

  public static void uninstall(Context c, String pkg) {
    stop(c);
    wipe(folder(c, pkg));
    File outside = c.getExternalFilesDir("inside");
    if (outside != null) wipe(new File(outside, pkg));
  }

  /** Opens the game: the one that's already open comes back to the front, another one is closed. */
  public static void open(Activity from, String pkg, Intent extras) {
    // Closed a moment ago but its process not gone yet: a game never starts twice in one process.
    List<ActivityManager.AppTask> open = tasks(from);
    if (pkg.equals(running(from)) && !open.isEmpty()) {
      open.get(0).moveToFront();
      return;
    }
    stop(from);
    Intent i = new Intent(from, GameActivity.class);
    if (extras != null) i.putExtras(extras);
    i.putExtra(EXTRA_PACKAGE, pkg);
    i.setData(Uri.fromParts("package", pkg, null));
    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
    from.startActivity(i);
  }

  /** The game that's open, from the note its process leaves (gone when the process is). */
  private static String running(Context c) {
    ActivityManager am = c.getSystemService(ActivityManager.class);
    for (ActivityManager.RunningAppProcessInfo p : am.getRunningAppProcesses()) {
      if (!p.processName.endsWith(PROCESS_END)) continue;
      File note = new File(c.getCacheDir(), "inside-" + p.pid);
      try (BufferedReader r = new BufferedReader(new InputStreamReader(new FileInputStream(note)))) {
        return r.readLine();
      } catch (IOException e) {
        return null;
      }
    }
    return null;
  }

  static void note(Context c, String pkg) {
    File[] old = c.getCacheDir().listFiles((d, n) -> n.startsWith("inside-"));
    if (old != null) for (File f : old) f.delete();
    try (OutputStream o = new FileOutputStream(new File(c.getCacheDir(), "inside-" + Process.myPid()))) {
      o.write(pkg.getBytes("UTF-8"));
    } catch (IOException e) {
      // Without the note the game is started again instead of brought back.
    }
  }

  private static List<ActivityManager.AppTask> tasks(Context c) {
    List<ActivityManager.AppTask> games = new ArrayList<>();
    for (ActivityManager.AppTask t : c.getSystemService(ActivityManager.class).getAppTasks()) {
      ComponentName at = t.getTaskInfo().baseIntent.getComponent();
      if (at != null && at.getClassName().equals(GameActivity.class.getName())) games.add(t);
    }
    return games;
  }

  private static void stop(Context c) {
    ActivityManager am = c.getSystemService(ActivityManager.class);
    for (ActivityManager.AppTask t : tasks(c)) t.finishAndRemoveTask();
    for (ActivityManager.RunningAppProcessInfo p : am.getRunningAppProcesses()) {
      if (p.processName.endsWith(PROCESS_END)) Process.killProcess(p.pid);
    }
  }

  private static void unpackLibs(File apk, File to) throws IOException {
    String[] abis = Process.is64Bit() ? Build.SUPPORTED_64_BIT_ABIS : Build.SUPPORTED_32_BIT_ABIS;
    try (ZipFile zip = new ZipFile(apk)) {
      Set<String> there = new HashSet<>();
      for (Enumeration<? extends ZipEntry> e = zip.entries(); e.hasMoreElements(); ) {
        String[] part = e.nextElement().getName().split("/");
        if (part.length == 3 && part[0].equals("lib")) there.add(part[1]);
      }
      if (there.isEmpty()) return;
      String abi = null;
      for (String a : abis) if (abi == null && there.contains(a)) abi = a;
      if (abi == null) throw new IOException("This game has no code for this phone's chip.");
      for (Enumeration<? extends ZipEntry> e = zip.entries(); e.hasMoreElements(); ) {
        ZipEntry one = e.nextElement();
        String[] part = one.getName().split("/");
        if (part.length != 3 || !part[0].equals("lib") || !part[1].equals(abi) || !part[2].matches("[A-Za-z0-9_.+-]+\\.so")) continue;
        File f = new File(to, part[2]);
        try (InputStream in = zip.getInputStream(one)) {
          copy(in, f);
        }
        if (!f.setReadOnly()) throw new IOException("The game's code couldn't be locked.");
      }
    }
  }

  private static void copy(InputStream in, File to) throws IOException {
    try (OutputStream out = new FileOutputStream(to)) {
      byte[] b = new byte[1 << 16];
      for (int n; (n = in.read(b)) > 0; ) out.write(b, 0, n);
    }
  }

  private static void wipe(File f) {
    if (java.nio.file.Files.isSymbolicLink(f.toPath())) {
      f.delete();
      return;
    }
    File[] in = f.listFiles();
    if (in != null) for (File x : in) wipe(x);
    f.delete();
  }

  /** The activity the phone's home screen would open: Android doesn't say it for an APK that isn't installed. */
  static ActivityInfo first(PackageInfo info, AssetManager assets) throws Exception {
    String name = null;
    XmlResourceParser x = manifest(assets, info.packageName);
    String at = null;
    boolean main = false;
    boolean home = false;
    for (int t = x.next(); t != XmlPullParser.END_DOCUMENT && name == null; t = x.next()) {
      String tag = x.getName();
      if (t == XmlPullParser.START_TAG && (tag.equals("activity") || tag.equals("activity-alias"))) {
        at = x.getAttributeValue(ANDROID_NS, tag.equals("activity") ? "name" : "targetActivity");
      } else if (t == XmlPullParser.START_TAG && tag.equals("intent-filter")) {
        main = home = false;
      } else if (t == XmlPullParser.START_TAG && tag.equals("action")) {
        main |= Intent.ACTION_MAIN.equals(x.getAttributeValue(ANDROID_NS, "name"));
      } else if (t == XmlPullParser.START_TAG && tag.equals("category")) {
        home |= Intent.CATEGORY_LAUNCHER.equals(x.getAttributeValue(ANDROID_NS, "name"));
      } else if (t == XmlPullParser.END_TAG && tag.equals("intent-filter") && main && home) {
        name = at;
      }
    }
    x.close();
    if (name == null) throw new PackageManager.NameNotFoundException("The game has no activity to open.");
    if (name.startsWith(".")) name = info.packageName + name;
    else if (name.indexOf('.') < 0) name = info.packageName + "." + name;
    for (ActivityInfo a : info.activities) if (a.name.equals(name)) return a;
    throw new PackageManager.NameNotFoundException(name);
  }

  // Android's own manifest is in the same AssetManager: the game's is the one with its package.
  private static XmlResourceParser manifest(AssetManager assets, String pkg) throws Exception {
    for (int cookie = 1; cookie < 32; cookie++) {
      XmlResourceParser x;
      try {
        x = assets.openXmlResourceParser(cookie, "AndroidManifest.xml");
      } catch (IOException | RuntimeException e) {
        continue;
      }
      for (int t = x.next(); t != XmlPullParser.END_DOCUMENT; t = x.next()) {
        if (t != XmlPullParser.START_TAG) continue;
        if (x.getName().equals("manifest") && pkg.equals(x.getAttributeValue(null, "package"))) return x;
        break;
      }
      x.close();
    }
    throw new PackageManager.NameNotFoundException("The game's manifest couldn't be read.");
  }

  static ApplicationInfo place(Context c, ApplicationInfo ai) {
    File dir = folder(c, ai.packageName);
    ai.sourceDir = ai.publicSourceDir = apk(c, ai.packageName).getPath();
    ai.nativeLibraryDir = libs(c, ai.packageName).getPath();
    ai.dataDir = ai.deviceProtectedDataDir = new File(dir, "data").getPath();
    ai.uid = Process.myUid();
    ai.processName = c.getApplicationInfo().processName + PROCESS_END;
    return ai;
  }
}
