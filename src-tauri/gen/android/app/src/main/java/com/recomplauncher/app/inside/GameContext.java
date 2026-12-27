package com.recomplauncher.app.inside;

import android.Manifest;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.ContextWrapper;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.ApplicationInfo;
import android.content.pm.PackageManager;
import android.content.res.AssetManager;
import android.content.res.Configuration;
import android.content.res.Resources;
import android.database.DatabaseErrorHandler;
import android.database.sqlite.SQLiteDatabase;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.os.Handler;
import android.os.Process;
import android.view.Display;
import android.view.LayoutInflater;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileNotFoundException;
import java.io.FileOutputStream;

/** What the game asks Android about itself: its own name, files and folders, not the launcher's. */
final class GameContext extends ContextWrapper {
  private final Game game;
  private Resources.Theme theme;

  GameContext(Context base, Game game) {
    super(base);
    this.game = game;
  }

  private static File made(File f) {
    f.mkdirs();
    return f;
  }

  private File in(String name) {
    return made(new File(game.data(), name));
  }

  private File outside(String kind) {
    File base = getBaseContext().getExternalFilesDir("inside");
    return base == null ? null : made(new File(new File(base, game.pkg), kind));
  }

  @Override public Resources getResources() { return game.res; }
  @Override public AssetManager getAssets() { return game.res.getAssets(); }
  @Override public ClassLoader getClassLoader() { return game.code; }
  @Override public String getPackageName() { return game.pkg; }
  @Override public ApplicationInfo getApplicationInfo() { return game.info; }
  @Override public String getPackageCodePath() { return game.info.sourceDir; }
  @Override public String getPackageResourcePath() { return game.info.sourceDir; }

  @Override public Context getApplicationContext() {
    return game.made() != null ? game.made() : this;
  }

  @Override public Resources.Theme getTheme() {
    if (theme == null) {
      theme = game.res.newTheme();
      if (game.info.theme != 0) theme.applyStyle(game.info.theme, true);
    }
    return theme;
  }

  @Override public void setTheme(int id) { getTheme().applyStyle(id, true); }

  @Override public Object getSystemService(String name) {
    Object s = super.getSystemService(name);
    return LAYOUT_INFLATER_SERVICE.equals(name) ? ((LayoutInflater) s).cloneInContext(this) : s;
  }

  @Override public Context createConfigurationContext(Configuration c) { return this; }
  @Override public Context createDisplayContext(Display d) { return new GameContext(super.createDisplayContext(d), game); }

  @Override public File getDataDir() { return made(game.data()); }
  @Override public File getFilesDir() { return in("files"); }
  @Override public File getCacheDir() { return in("cache"); }
  @Override public File getCodeCacheDir() { return in("code_cache"); }
  @Override public File getNoBackupFilesDir() { return in("no_backup"); }
  @Override public File getDir(String name, int mode) { return in("app_" + name); }
  @Override public File getFileStreamPath(String name) { return new File(getFilesDir(), name); }
  @Override public String[] fileList() { return getFilesDir().list(); }
  @Override public boolean deleteFile(String name) { return getFileStreamPath(name).delete(); }
  @Override public FileInputStream openFileInput(String name) throws FileNotFoundException { return new FileInputStream(getFileStreamPath(name)); }

  @Override public FileOutputStream openFileOutput(String name, int mode) throws FileNotFoundException {
    return new FileOutputStream(getFileStreamPath(name), (mode & MODE_APPEND) != 0);
  }

  @Override public File getExternalFilesDir(String type) { return outside(type == null ? "files" : "files/" + type); }
  @Override public File[] getExternalFilesDirs(String type) { return new File[] { getExternalFilesDir(type) }; }
  @Override public File getExternalCacheDir() { return outside("cache"); }
  @Override public File[] getExternalCacheDirs() { return new File[] { getExternalCacheDir() }; }
  @Override public File getObbDir() { return outside("obb"); }
  @Override public File[] getObbDirs() { return new File[] { getObbDir() }; }

  @Override public File getDatabasePath(String name) { return new File(in("databases"), name); }
  @Override public String[] databaseList() { return in("databases").list(); }
  @Override public boolean deleteDatabase(String name) { return SQLiteDatabase.deleteDatabase(getDatabasePath(name)); }

  @Override public SQLiteDatabase openOrCreateDatabase(String name, int mode, SQLiteDatabase.CursorFactory f) {
    return SQLiteDatabase.openOrCreateDatabase(getDatabasePath(name), f);
  }

  @Override public SQLiteDatabase openOrCreateDatabase(String name, int mode, SQLiteDatabase.CursorFactory f, DatabaseErrorHandler h) {
    return SQLiteDatabase.openOrCreateDatabase(getDatabasePath(name).getPath(), f, h);
  }

  @Override public SharedPreferences getSharedPreferences(String name, int mode) {
    return getBaseContext().getSharedPreferences("inside." + game.pkg + "." + name, MODE_PRIVATE);
  }

  @Override public boolean deleteSharedPreferences(String name) {
    return getBaseContext().deleteSharedPreferences("inside." + game.pkg + "." + name);
  }

  // Older games ask for the two storage permissions, which Android no longer gives an app as new as
  // the launcher. All files access, when the player has allowed it, is more than both.
  @Override public int checkPermission(String name, int pid, int uid) {
    return files(name, uid) ? PackageManager.PERMISSION_GRANTED : super.checkPermission(name, pid, uid);
  }

  @Override public int checkSelfPermission(String name) {
    return files(name, Process.myUid()) ? PackageManager.PERMISSION_GRANTED : super.checkSelfPermission(name);
  }

  private static boolean files(String name, int uid) {
    return uid == Process.myUid() && Environment.isExternalStorageManager()
        && (Manifest.permission.READ_EXTERNAL_STORAGE.equals(name) || Manifest.permission.WRITE_EXTERNAL_STORAGE.equals(name));
  }

  @Override public void startActivity(Intent i) { super.startActivity(apart(i)); }
  @Override public void startActivity(Intent i, Bundle options) { super.startActivity(apart(i), options); }

  // Opened from outside a page (the game's Application), Android wants a page to say it's a new one.
  private Intent apart(Intent i) {
    Intent out = Starts.through(game, i);
    return out == i ? i : out.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
  }

  // Android goes by the newest version the launcher is made for, not the game: from Android 14 on a
  // receiver has to say whether other apps may reach it, which older games don't.
  @Override public Intent registerReceiver(BroadcastReceiver r, IntentFilter f) { return registerReceiver(r, f, 0); }

  @Override public Intent registerReceiver(BroadcastReceiver r, IntentFilter f, int flags) {
    return super.registerReceiver(r, f, said(flags));
  }

  @Override public Intent registerReceiver(BroadcastReceiver r, IntentFilter f, String permission, Handler h) {
    return super.registerReceiver(r, f, permission, h, said(0));
  }

  @Override public Intent registerReceiver(BroadcastReceiver r, IntentFilter f, String permission, Handler h, int flags) {
    return super.registerReceiver(r, f, permission, h, said(flags));
  }

  private static int said(int flags) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || (flags & (RECEIVER_EXPORTED | RECEIVER_NOT_EXPORTED)) != 0) return flags;
    return flags | RECEIVER_NOT_EXPORTED;
  }
}
