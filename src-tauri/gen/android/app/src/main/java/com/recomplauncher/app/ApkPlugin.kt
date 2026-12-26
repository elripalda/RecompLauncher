package com.recomplauncher.app

import android.app.Activity
import android.app.PendingIntent
import android.content.BroadcastReceiver
import android.content.Context
import android.content.Intent
import android.content.IntentFilter
import android.content.pm.ApplicationInfo
import android.content.pm.PackageInfo
import android.content.pm.PackageInstaller
import android.content.pm.PackageManager
import android.Manifest
import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Shader
import android.graphics.drawable.Drawable
import android.net.Uri
import android.os.Build
import android.os.Environment
import android.os.Handler
import android.os.Looper
import android.provider.Settings
import android.util.Base64
import androidx.activity.result.ActivityResult
import app.tauri.annotation.ActivityCallback
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSArray
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.io.ByteArrayOutputStream
import java.io.File
import java.security.MessageDigest
import java.util.concurrent.atomic.AtomicReference

@InvokeArg
class ApkFileArgs {
  lateinit var path: String
}

@InvokeArg
class PackageArgs {
  lateinit var pkg: String
}

@InvokeArg
class OpenArgs {
  lateinit var pkg: String
  var session: String? = null
}

@InvokeArg
class PackagesArgs {
  var pkgs: Array<String> = arrayOf()
}

@InvokeArg
class DoorArgs {
  lateinit var pkg: String
  lateinit var dir: String
}

@InvokeArg
class TextArgs {
  var text: String = ""
}

// The games' own apps: what's in a downloaded APK, installing and updating it through Android's
// installer, opening it, uninstalling it, and which are installed. Called from src-tauri/src/android.rs.
@TauriPlugin
class ApkPlugin(private val activity: Activity) : Plugin(activity) {
  private val pm: PackageManager get() = activity.packageManager

  private fun sha256(bytes: ByteArray): String =
    MessageDigest.getInstance("SHA-256").digest(bytes).joinToString("") { "%02x".format(it) }

  // The certificates an app is signed with, as SHA-256 hex. Android 9 and later give them in
  // signingInfo (every key the app has rotated through, or all of its signers); the older
  // signatures list is read when signingInfo is empty.
  @Suppress("DEPRECATION")
  private fun signers(info: PackageInfo?): List<String> {
    if (info == null) return emptyList()
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
      val s = info.signingInfo
      val list = if (s == null) null else if (s.hasMultipleSigners()) s.apkContentsSigners else s.signingCertificateHistory
      if (!list.isNullOrEmpty()) return list.map { sha256(it.toByteArray()) }
    }
    return info.signatures?.map { sha256(it.toByteArray()) } ?: emptyList()
  }

  // For an installed app: Android 9 and later fill signingInfo with GET_SIGNING_CERTIFICATES.
  private fun flags(): Int =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) PackageManager.GET_SIGNING_CERTIFICATES
    else @Suppress("DEPRECATION") PackageManager.GET_SIGNATURES

  // For a downloaded APK file: Android 9 and 10 only read a file's certificates when GET_SIGNATURES
  // is asked for, so GET_SIGNING_CERTIFICATES alone came back with no signer and every checked game
  // was turned down as "signed by someone else" on those phones. Asking for both reads them on
  // every version (and fills signingInfo too).
  @Suppress("DEPRECATION")
  private fun archiveFlags(): Int =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) PackageManager.GET_SIGNING_CERTIFICATES or PackageManager.GET_SIGNATURES
    else PackageManager.GET_SIGNATURES

  private fun versionCode(info: PackageInfo): Long =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) info.longVersionCode
    else @Suppress("DEPRECATION") info.versionCode.toLong()

  private fun installedInfo(pkg: String): PackageInfo? =
    try { pm.getPackageInfo(pkg, flags()) } catch (e: PackageManager.NameNotFoundException) { null }

  // What a downloaded APK is: its package, version and signing certificates.
  // Reading a whole APK takes a moment: off the screen's thread, like everything that asks the
  // package manager about more than one app.
  @Command
  fun read(invoke: Invoke) {
    val args = invoke.parseArgs(ApkFileArgs::class.java)
    offScreen(invoke) {
      val info = pm.getPackageArchiveInfo(args.path, archiveFlags())
      if (info == null) {
        invoke.reject("That file isn't an Android app.")
        return@offScreen
      }
      val out = JSObject()
      out.put("pkg", info.packageName)
      out.put("versionCode", versionCode(info))
      out.put("versionName", info.versionName ?: "")
      out.put("sigs", signers(info).joinToString(","))
      invoke.resolve(out)
    }
  }

  // Which of these are installed: package -> {versionCode, versionName, updated, sigs}.
  // The catalog lists hundreds of games: the device's apps are listed once and only the ones it has
  // are looked up (with their signatures), off the screen's thread. Asked one by one on it, the
  // phone couldn't draw a frame until every one had answered, so the start-up wall stood still.
  @Command
  fun installed(invoke: Invoke) {
    val args = invoke.parseArgs(PackagesArgs::class.java)
    offScreen(invoke) {
      val want = args.pkgs.toHashSet()
      val here = try {
        pm.getInstalledPackages(0).map { it.packageName }.filter { it in want }
      } catch (e: Exception) {
        args.pkgs.toList()
      }
      val out = JSObject()
      for (pkg in here) {
        val info = installedInfo(pkg) ?: continue
        val one = JSObject()
        one.put("versionCode", versionCode(info))
        one.put("versionName", info.versionName ?: "")
        // When it was last installed or updated: whether an install went through without the launcher.
        one.put("updated", info.lastUpdateTime)
        one.put("sigs", signers(info).joinToString(","))
        out.put(pkg, one)
      }
      invoke.resolve(out)
    }
  }

  // Save doors (SaveDoors.kt): which of these games have one, with how many save folders each.
  @Command
  fun doors(invoke: Invoke) {
    val args = invoke.parseArgs(PackagesArgs::class.java)
    offScreen(invoke) {
      val out = JSObject()
      for ((pkg, n) in SaveDoors.find(activity, args.pkgs)) out.put(pkg, n)
      invoke.resolve(out)
    }
  }

  // The launcher's copy of a game's saves brought up to date through its door.
  @Command
  fun doorPull(invoke: Invoke) {
    val args = invoke.parseArgs(DoorArgs::class.java)
    offScreen(invoke) {
      SaveDoors.pull(activity, args.pkg, File(args.dir))
      invoke.resolve(JSObject())
    }
  }

  // The launcher's copy of a game's saves sent back through its door.
  @Command
  fun doorPush(invoke: Invoke) {
    val args = invoke.parseArgs(DoorArgs::class.java)
    offScreen(invoke) {
      SaveDoors.push(activity, args.pkg, File(args.dir))
      invoke.resolve(JSObject())
    }
  }

  // Runs the work on its own thread; a failure is the command's answer, never a crash.
  private fun offScreen(invoke: Invoke, work: () -> Unit) {
    Thread {
      try { work() } catch (e: Exception) { invoke.reject(e.message ?: "Android couldn't answer.") }
    }.start()
  }

  // Whether the launcher may install apps yet, without opening anything (first-time setup and the
  // Install button ask before a download starts).
  @Command
  fun installAllowed(invoke: Invoke) {
    val out = JSObject()
    out.put("ok", Build.VERSION.SDK_INT < Build.VERSION_CODES.O || pm.canRequestPackageInstalls())
    invoke.resolve(out)
  }

  // Android asks once whether the launcher may install apps; until then its settings page opens.
  @Command
  fun canInstall(invoke: Invoke) {
    val ok = Build.VERSION.SDK_INT < Build.VERSION_CODES.O || pm.canRequestPackageInstalls()
    if (!ok) {
      val i = Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + activity.packageName))
      activity.startActivity(i)
    }
    val out = JSObject()
    out.put("ok", ok)
    invoke.resolve(out)
  }

  // Cloud saves: a game that keeps its saves in the phone's shared storage can be backed up once
  // the player allows All files access (Android 11 and newer; storage access before that). The
  // games' private folders and Android/data stay out of reach either way. Also tells the phone's
  // name, shown beside each save copy.
  private fun filesGranted(): Boolean =
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) Environment.isExternalStorageManager()
    else activity.checkSelfPermission(Manifest.permission.WRITE_EXTERNAL_STORAGE) == PackageManager.PERMISSION_GRANTED

  @Command
  fun filesAccess(invoke: Invoke) {
    val out = JSObject()
    out.put("granted", filesGranted())
    @Suppress("DEPRECATION")
    out.put("root", Environment.getExternalStorageDirectory().absolutePath)
    out.put("device", listOf(Build.MANUFACTURER, Build.MODEL).filter { !it.isNullOrBlank() }.joinToString(" "))
    invoke.resolve(out)
  }

  // Opens Android's All files access page for the launcher (or asks for storage access on Android
  // 10 and older). The window checks again when the player comes back.
  @Command
  fun askFilesAccess(invoke: Invoke) {
    if (!filesGranted()) {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
        val i = Intent(Settings.ACTION_MANAGE_APP_ALL_FILES_ACCESS_PERMISSION, Uri.parse("package:" + activity.packageName))
        try { activity.startActivity(i) } catch (e: Exception) { activity.startActivity(Intent(Settings.ACTION_MANAGE_ALL_FILES_ACCESS_PERMISSION)) }
      } else {
        activity.requestPermissions(arrayOf(Manifest.permission.READ_EXTERNAL_STORAGE, Manifest.permission.WRITE_EXTERNAL_STORAGE), 4711)
      }
    }
    val out = JSObject()
    out.put("granted", filesGranted())
    invoke.resolve(out)
  }

  // Easy Setup: the player's own copies of their games, as the launcher found them in shared storage
  // (a JSON list of {path, name, size}). Android's file picker offers them under RecompLauncher
  // (CopiesProvider), so a game that asks for its file gets the copy from there.
  @Command
  fun offerCopies(invoke: Invoke) {
    val args = invoke.parseArgs(TextArgs::class.java)
    try {
      CopiesProvider.offer(activity, args.text)
      invoke.resolve()
    } catch (e: Exception) {
      invoke.reject(e.message ?: "The list couldn't be kept.")
    }
  }

  // Installs (or updates) the APK through Android's own installer, which asks the player to
  // confirm. Resolves when Android says how it went.
  @Command
  fun install(invoke: Invoke) {
    val args = invoke.parseArgs(ApkFileArgs::class.java)
    // Copying a big game into the installer takes a while: never on the screen's thread.
    Thread {
      dropLeftovers()
      installFile(invoke, File(args.path))
    }.start()
  }

  // What the launcher gave Android and never got an answer for (it was closed meanwhile). There's
  // one install at a time (ask_turn.rs), so any that's still there is an old one: its question goes,
  // and so does its copy of the game. One the player said yes to is left to finish.
  private fun dropLeftovers() {
    try {
      val installer = pm.packageInstaller
      if (installer.mySessions.isEmpty()) return
      Thread.sleep(YES_SHOWS)
      for (s in installer.mySessions) {
        if (!saidYes(s)) try { installer.abandonSession(s.sessionId) } catch (e: Exception) { /* already gone */ }
      }
    } catch (e: Exception) { /* nothing to let go of */ }
  }

  // Whether the player said yes and Android is installing it. Android counts 80% when it has the
  // whole file, stays there while it asks, and only goes on after the yes (the same from Android 8
  // to 16). Letting go of one then would undo a yes: newer Androids stop even while they check it.
  private fun saidYes(s: PackageInstaller.SessionInfo) = s.progress > 0.82f

  // Android notes the yes a moment before it goes on. Whoever lets go of an install waits this long
  // first, so a yes given just before shows.
  private val YES_SHOWS = 1500L

  // The install Android is asking about: its session, and how to end it without Android's answer.
  private class Asking(val session: Int, val end: () -> Unit)
  private val asking = AtomicReference<Asking?>(null)

  // Calls off the question Android has open (or lost). Android answers that it was cancelled; when
  // it says nothing and has let go of the install, it's over all the same. One the player said yes
  // to is left to finish, and its answer is waited for.
  @Command
  fun cancelInstall(invoke: Invoke) {
    val a = asking.get()
    if (a != null) {
      val installer = pm.packageInstaller
      val screen = Handler(Looper.getMainLooper())
      screen.postDelayed({
        val now = installer.getSessionInfo(a.session)
        if (now == null || !saidYes(now)) {
          try { installer.abandonSession(a.session) } catch (e: Exception) { /* already gone */ }
        }
        // An answer can still be on its way when the install is gone: it gets its time to arrive first.
        screen.postDelayed({
          if (installer.getSessionInfo(a.session) == null) screen.postDelayed({ a.end() }, 2000)
        }, 2000)
      }, YES_SHOWS)
    }
    invoke.resolve()
  }

  private fun installFile(invoke: Invoke, file: File) {
    val installer = pm.packageInstaller
    // The copy handed to Android, until it's asked: one that fails on the way is given back, or
    // Android keeps it (as big as the game) for days.
    var mine = 0
    try {
      val params = PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL)
      params.setSize(file.length())
      val id = installer.createSession(params)
      mine = id
      val session = installer.openSession(id)
      file.inputStream().use { input ->
        session.openWrite("game.apk", 0, file.length()).use { out ->
          input.copyTo(out, 1 shl 16)
          session.fsync(out)
        }
      }
      val action = activity.packageName + ".INSTALL_RESULT." + id
      // Android's answer comes to the app itself, not to its screen: the screen can be rebuilt while
      // Android's installer is in front, and the answer still has to arrive and be let go of.
      val app = activity.applicationContext
      val receiver = object : BroadcastReceiver() {
        private var over = false
        private fun finish(end: () -> Unit) {
          if (over) return
          over = true
          try { app.unregisterReceiver(this) } catch (e: IllegalArgumentException) { /* already let go */ }
          // An old one that ends late leaves the next install's question alone.
          asking.updateAndGet { if (it?.session == id) null else it }
          end()
        }
        fun calledOff() = finish { invoke.reject("CANCELLED") }
        override fun onReceive(ctx: Context, intent: Intent) {
          // Whatever goes wrong here is a message on the game's page, never the launcher closing.
          try {
            when (val status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, PackageInstaller.STATUS_FAILURE)) {
              PackageInstaller.STATUS_PENDING_USER_ACTION -> {
                @Suppress("DEPRECATION")
                val confirm = intent.getParcelableExtra<Intent>(Intent.EXTRA_INTENT)
                if (confirm != null) {
                  confirm.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
                  (if (activity.isDestroyed) app else activity).startActivity(confirm)
                }
              }
              PackageInstaller.STATUS_SUCCESS -> finish { invoke.resolve() }
              else -> {
                val msg = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE) ?: ""
                finish {
                  invoke.reject(when (status) {
                    PackageInstaller.STATUS_FAILURE_ABORTED -> "CANCELLED"
                    PackageInstaller.STATUS_FAILURE_CONFLICT -> "A different copy of this game is installed (signed by someone else). Uninstall it first, then install this one."
                    PackageInstaller.STATUS_FAILURE_INCOMPATIBLE -> "This game doesn't run on this device."
                    PackageInstaller.STATUS_FAILURE_STORAGE -> "There isn't enough space on this device."
                    PackageInstaller.STATUS_FAILURE_BLOCKED -> "Android blocked the install."
                    else -> "Android couldn't install it. $msg".trim()
                  })
                }
              }
            }
          } catch (e: Exception) {
            finish { invoke.reject("Android couldn't install it: ${e.message}") }
          }
        }
      }
      val filter = IntentFilter(action)
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        app.registerReceiver(receiver, filter, Context.RECEIVER_NOT_EXPORTED)
      } else {
        @Suppress("UnspecifiedRegisterReceiverFlag")
        app.registerReceiver(receiver, filter)
      }
      asking.set(Asking(id) { receiver.calledOff() })
      val pending = PendingIntent.getBroadcast(
        activity, id, Intent(action).setPackage(activity.packageName),
        PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_MUTABLE
      )
      session.commit(pending.intentSender)
      mine = 0
      session.close()
    } catch (e: Exception) {
      if (mine != 0) try { installer.abandonSession(mine) } catch (x: Exception) { /* already gone */ }
      invoke.reject("Android couldn't install it: ${e.message}")
    }
  }

  // Opens an installed game. RECOMPLAUNCHER says it was opened from here, as a PC game's
  // variables do; RL_SESSION is its Recomp Achievements channel, when there is one.
  @Command
  fun open(invoke: Invoke) {
    val args = invoke.parseArgs(OpenArgs::class.java)
    val i = pm.getLaunchIntentForPackage(args.pkg) ?: pm.getLeanbackLaunchIntentForPackage(args.pkg)
    if (i == null) {
      invoke.reject("It isn't installed on this device.")
      return
    }
    i.putExtra("RECOMPLAUNCHER", "1")
    args.session?.let { i.putExtra("RL_SESSION", it) }
    i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)
    activity.startActivity(i)
    invoke.resolve()
  }

  // Android's own Uninstall question for the game, answered once Android is done with it.
  @Command
  fun uninstall(invoke: Invoke) {
    val args = invoke.parseArgs(PackageArgs::class.java)
    @Suppress("DEPRECATION")
    val i = Intent(Intent.ACTION_UNINSTALL_PACKAGE, Uri.parse("package:" + args.pkg))
    // Android's screen stays until the app is gone, instead of closing at the player's yes.
    i.putExtra(Intent.EXTRA_RETURN_RESULT, true)
    startActivityForResult(invoke, i, "uninstalled")
  }

  // Whether the game went is asked of Android: the result's number isn't the same on every phone.
  @ActivityCallback
  fun uninstalled(invoke: Invoke, @Suppress("UNUSED_PARAMETER") result: ActivityResult) {
    val args = invoke.parseArgs(PackageArgs::class.java)
    if (installedInfo(args.pkg) == null) invoke.resolve() else invoke.reject("CANCELLED")
  }

  // Bring Your Own Recomps: every app with an icon on the phone's home screen, as {pkg, name, icon}
  // (the icon a small PNG in base64), the system's own apps and the launcher left out.
  @Command
  fun apps(invoke: Invoke) {
    offScreen(invoke) {
      val main = Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_LAUNCHER)
      @Suppress("DEPRECATION")
      val found = pm.queryIntentActivities(main, 0)
      val list = JSArray()
      val seen = HashSet<String>()
      for (r in found) {
        val ai = r.activityInfo?.applicationInfo ?: continue
        val pkg = ai.packageName
        if (pkg == activity.packageName || !seen.add(pkg)) continue
        val system = (ai.flags and ApplicationInfo.FLAG_SYSTEM) != 0 && (ai.flags and ApplicationInfo.FLAG_UPDATED_SYSTEM_APP) == 0
        if (system) continue
        val one = JSObject()
        one.put("pkg", pkg)
        one.put("name", r.loadLabel(pm).toString())
        // Says it's a game (Android 8 and newer), or flagged as one the older way.
        @Suppress("DEPRECATION")
        val game = (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && ai.category == ApplicationInfo.CATEGORY_GAME) || (ai.flags and ApplicationInfo.FLAG_IS_GAME) != 0
        one.put("game", game)
        one.put("icon", png(square(r.loadIcon(pm), 96)))
        list.put(one)
      }
      val out = JSObject()
      out.put("apps", list)
      invoke.resolve(out)
    }
  }

  // An app's name, its icon (192 px) and a cover drawn from it (the icon on a background of its own
  // colours, the shape of a game box), for an app the player adds to the Library.
  @Command
  fun appArt(invoke: Invoke) {
    val args = invoke.parseArgs(PackageArgs::class.java)
    offScreen(invoke) {
      val ai = try { pm.getApplicationInfo(args.pkg, 0) } catch (e: PackageManager.NameNotFoundException) { null }
      if (ai == null) {
        invoke.reject("It isn't installed on this device.")
        return@offScreen
      }
      val icon = square(pm.getApplicationIcon(ai), 192)
      val out = JSObject()
      out.put("name", pm.getApplicationLabel(ai).toString())
      out.put("icon", png(icon))
      out.put("cover", png(cover(icon)))
      invoke.resolve(out)
    }
  }

  private fun square(d: Drawable, size: Int): Bitmap {
    val b = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
    d.setBounds(0, 0, size, size)
    d.draw(Canvas(b))
    return b
  }

  // 400 x 600: the icon in the middle, over a dark wash of its own average colour.
  private fun cover(icon: Bitmap): Bitmap {
    val w = 400
    val h = 600
    val avg = Bitmap.createScaledBitmap(icon, 1, 1, true).getPixel(0, 0)
    val top = Color.rgb(Color.red(avg) * 2 / 3, Color.green(avg) * 2 / 3, Color.blue(avg) * 2 / 3)
    val bottom = Color.rgb(Color.red(avg) / 5, Color.green(avg) / 5, Color.blue(avg) / 5)
    val b = Bitmap.createBitmap(w, h, Bitmap.Config.ARGB_8888)
    val c = Canvas(b)
    val wash = Paint()
    wash.shader = LinearGradient(0f, 0f, 0f, h.toFloat(), top, bottom, Shader.TileMode.CLAMP)
    c.drawRect(0f, 0f, w.toFloat(), h.toFloat(), wash)
    val side = 224
    val left = ((w - side) / 2).toFloat()
    val y = ((h - side) / 2 - 20).toFloat()
    c.drawBitmap(Bitmap.createScaledBitmap(icon, side, side, true), left, y, Paint(Paint.FILTER_BITMAP_FLAG))
    return b
  }

  private fun png(b: Bitmap): String {
    val out = ByteArrayOutputStream()
    b.compress(Bitmap.CompressFormat.PNG, 100, out)
    return Base64.encodeToString(out.toByteArray(), Base64.NO_WRAP)
  }
}
