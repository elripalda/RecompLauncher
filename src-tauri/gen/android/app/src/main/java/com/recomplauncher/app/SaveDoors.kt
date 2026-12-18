package com.recomplauncher.app

import android.content.Context
import android.net.Uri
import android.os.Bundle
import java.io.File

// Save doors: a game that keeps its saves in its own private folders, which Android keeps from
// every other app, can carry docs/android/RecompSaveDoor.java. It answers only RecompLauncher and
// reads and writes the save folders the game names. The launcher keeps a copy of those folders in
// its own storage (one folder per save folder: 0, 1, ...), brings it up to date before it looks at
// the saves (pull) and sends it back after it puts a copy back (push), so the rest of cloud saves
// works on plain files as everywhere else. Called from src-tauri/src/door.rs through ApkPlugin.
object SaveDoors {
  private const val SUFFIX = ".recompsaves"
  private const val PART = ".rl-part"
  private const val MOST_PLACES = 16

  private fun authority(pkg: String) = pkg + SUFFIX

  private fun base(pkg: String): Uri = Uri.Builder().scheme("content").authority(authority(pkg)).build()

  private fun uri(pkg: String, path: String): Uri {
    val b = base(pkg).buildUpon()
    for (part in path.split('/')) b.appendPath(part)
    return b.build()
  }

  // The game's own door, and nobody else's: an authority is the app's that declares it, so one
  // claimed by another app is never asked.
  private fun hasDoor(c: Context, pkg: String): Boolean {
    val info = c.packageManager.resolveContentProvider(authority(pkg), 0) ?: return false
    return info.packageName == pkg && info.exported
  }

  private fun ask(c: Context, pkg: String, method: String, arg: String? = null, extras: Bundle? = null): Bundle {
    return c.contentResolver.call(base(pkg), method, arg, extras) ?: throw IllegalStateException("The game didn't answer.")
  }

  // Which of these games have a door, with how many save folders each.
  fun find(c: Context, pkgs: Array<String>): Map<String, Int> {
    val out = HashMap<String, Int>()
    for (pkg in pkgs) {
      try {
        if (!hasDoor(c, pkg)) continue
        val n = ask(c, pkg, "info").getInt("places", 0)
        if (n in 1..MOST_PLACES) out[pkg] = n
      } catch (e: Exception) {
        // A door that refuses (an unofficial launcher build) or fails is no door.
      }
    }
    return out
  }

  private class Listed(val size: Long, val time: Long)

  private fun list(c: Context, pkg: String): Map<String, Listed> {
    val b = ask(c, pkg, "list")
    b.getString("error")?.let { throw IllegalStateException(it) }
    val files = b.getStringArray("files") ?: throw IllegalStateException("The game didn't list its saves.")
    val sizes = b.getLongArray("sizes") ?: LongArray(0)
    val times = b.getLongArray("times") ?: LongArray(0)
    if (sizes.size != files.size || times.size != files.size) throw IllegalStateException("The game's list of saves didn't add up.")
    val out = HashMap<String, Listed>()
    for (i in files.indices) {
      if (plain(files[i])) out[files[i]] = Listed(sizes[i], times[i])
    }
    return out
  }

  // "0/slot1.sav": a folder number, then plain names. Nothing that climbs out of the copy.
  private fun plain(path: String): Boolean {
    val parts = path.split('/')
    if (parts.size < 2 || parts[0].toIntOrNull() == null) return false
    return parts.all { it.isNotEmpty() && it != "." && it != ".." && !it.contains('\\') }
  }

  // Every file in the launcher's copy, by its path in it.
  private fun local(dir: File): Map<String, File> {
    val out = HashMap<String, File>()
    val top = dir.canonicalFile
    top.walkTopDown().filter { it.isFile && !it.name.endsWith(PART) }.forEach {
      out[it.relativeTo(top).invariantSeparatorsPath] = it
    }
    return out
  }

  // The launcher's copy made the same as the game's saves. A file unchanged since the last time
  // (same size and time) isn't read again.
  fun pull(c: Context, pkg: String, dir: File) {
    val there = list(c, pkg)
    dir.mkdirs()
    for ((path, f) in there) {
      val dest = File(dir, path)
      if (dest.isFile && dest.length() == f.size && dest.lastModified() == f.time) continue
      dest.parentFile?.mkdirs()
      val tmp = File(dest.path + PART)
      val input = c.contentResolver.openInputStream(uri(pkg, path)) ?: throw IllegalStateException("The game didn't open $path.")
      input.use { i -> tmp.outputStream().use { o -> i.copyTo(o) } }
      if (!tmp.renameTo(dest)) throw IllegalStateException("Couldn't keep $path.")
      dest.setLastModified(f.time)
    }
    for ((path, f) in local(dir)) {
      if (path !in there) f.delete()
    }
    pruneEmpty(dir)
  }

  // The game's saves made the same as the launcher's copy: each file written under a temporary
  // name and moved into place, then the saves the copy doesn't have taken away.
  fun push(c: Context, pkg: String, dir: File) {
    val mine = local(dir)
    for ((path, f) in mine) {
      if (!plain(path)) continue
      val tmp = "$path$PART"
      val out = c.contentResolver.openOutputStream(uri(pkg, tmp), "wt") ?: throw IllegalStateException("The game didn't open $path.")
      out.use { o -> f.inputStream().use { i -> i.copyTo(o) } }
      val moved = Bundle()
      moved.putString("to", path)
      if (!ask(c, pkg, "move", tmp, moved).getBoolean("ok")) throw IllegalStateException("The game didn't keep $path.")
    }
    for (path in list(c, pkg).keys) {
      if (path in mine) continue
      if (!ask(c, pkg, "delete", path).getBoolean("ok")) throw IllegalStateException("The game didn't take away $path.")
    }
  }

  private fun pruneEmpty(dir: File) {
    dir.walkBottomUp().filter { it.isDirectory && it != dir }.forEach { d ->
      if (d.list()?.isEmpty() == true) d.delete()
    }
  }
}
