package com.recomplauncher.app

import android.content.Context
import android.content.Intent
import android.database.Cursor
import android.net.Uri
import android.os.Build
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import java.io.File

// Linked save folders: most Android builds keep their saves in their own folders, which Android
// keeps from every other app, the launcher too. Android's folder picker still reaches them in two
// cases, and the player can link a game's folder there once:
//  - the game shares its files in the picker itself (a DocumentsProvider of its own, like Wind
//    Waker HD Recomp's or Dusklight's), on every Android version ("app");
//  - Android 12 and older, where the picker still opens Android/data/<package> ("storage").
// Android keeps the permission across restarts. The launcher keeps a copy of the linked folder in its
// own storage, brought up to date before it looks at the saves (pull) and sent back after it puts a
// copy back (push), the same as a save door (SaveDoors.kt). Called from src-tauri/src/door.rs
// through ApkPlugin.
object SaveLinks {
  private const val PREFS = "save_links"
  private const val PART = ".rl-part"
  private const val STORAGE = "com.android.externalstorage.documents"
  // Saves are small. A folder bigger than this holds the game itself (its disc image, its assets):
  // linking it would copy gigabytes after every session.
  const val MOST_BYTES = 128L * 1024 * 1024
  // One file this big is never a save (a whole memory card is 16 MB): it's the game's own data, like
  // a disc image kept beside the saves. It's left alone: not copied, and never taken away.
  const val BIG_FILE = 64L * 1024 * 1024
  private val SAVE_NAMES = setOf("save", "saves", "savedata", "save data", "savegames", "saved games")

  private class Link(val tree: Uri, val doc: String)

  private fun prefs(c: Context) = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)

  private fun stored(c: Context, pkg: String): Link? {
    val v = prefs(c).getString(pkg, null) ?: return null
    val parts = v.split('\n')
    if (parts.size != 2) return null
    return Link(Uri.parse(parts[0]), parts[1])
  }

  // Android still lets the launcher in: the permission it gave is kept, for reading and writing.
  private fun allowed(c: Context, tree: Uri): Boolean =
    c.contentResolver.persistedUriPermissions.any { it.uri == tree && it.isReadPermission && it.isWritePermission }

  // Which of these games can be linked: "app" when the game shares its files in the picker,
  // "storage" when the picker opens its folder in Android/data (Android 12 and older).
  fun linkable(c: Context, pkgs: Array<String>): Map<String, String> {
    val want = pkgs.toHashSet()
    val out = HashMap<String, String>()
    try {
      val found = c.packageManager.queryIntentContentProviders(Intent(DocumentsContract.PROVIDER_INTERFACE), 0)
      for (r in found) {
        val p = r.providerInfo ?: continue
        if (p.packageName in want && p.exported) out[p.packageName] = "app"
      }
    } catch (e: Exception) {
      // Asked again the next time the Library follows the phone.
    }
    if (Build.VERSION.SDK_INT <= Build.VERSION_CODES.S_V2) {
      for (pkg in want) if (pkg !in out) out[pkg] = "storage"
    }
    return out
  }

  // Which of these games are linked now. A link whose permission is gone (the player took it back,
  // or the game was reinstalled) is forgotten.
  fun linked(c: Context, pkgs: Array<String>): List<String> {
    val out = ArrayList<String>()
    for (pkg in pkgs) {
      val l = stored(c, pkg) ?: continue
      if (allowed(c, l.tree)) out.add(pkg) else prefs(c).edit().remove(pkg).apply()
    }
    return out
  }

  // The picker, opened where the game's folder is when Android allows it.
  fun pickIntent(pkg: String, kind: String): Intent {
    val i = Intent(Intent.ACTION_OPEN_DOCUMENT_TREE)
    i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION or Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION)
    if (kind == "storage" && Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      i.putExtra(DocumentsContract.EXTRA_INITIAL_URI, DocumentsContract.buildDocumentUri(STORAGE, "primary:Android/data/$pkg"))
    }
    return i
  }

  // The folder picked belongs to this game: its own shared files, or its folder in Android/data.
  private fun isGames(c: Context, pkg: String, tree: Uri): Boolean {
    val auth = tree.authority ?: return false
    if (auth == STORAGE) {
      val id = DocumentsContract.getTreeDocumentId(tree)
      val path = id.substringAfter(':', "")
      return path == "Android/data/$pkg" || path.startsWith("Android/data/$pkg/")
    }
    val info = c.packageManager.resolveContentProvider(auth, 0) ?: return false
    return info.packageName == pkg
  }

  // Keeps the folder the player picked. When it's too big to be only saves, its save folder (one
  // named like "save") is taken instead; with none, the link is refused and Android's permission
  // given back.
  fun keep(c: Context, pkg: String, tree: Uri) {
    if (!isGames(c, pkg, tree)) throw IllegalStateException(NOT_GAMES)
    val flags = Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION
    c.contentResolver.takePersistableUriPermission(tree, flags)
    try {
      val top = DocumentsContract.getTreeDocumentId(tree)
      val doc = if (size(c, tree, top) <= MOST_BYTES) top else saveFolderIn(c, tree, top) ?: throw IllegalStateException(TOO_BIG)
      prefs(c).edit().putString(pkg, "$tree\n$doc").apply()
    } catch (e: Exception) {
      try { c.contentResolver.releasePersistableUriPermission(tree, flags) } catch (x: Exception) { /* nothing kept */ }
      throw e
    }
  }

  // The link forgotten and Android's permission given back. The copies already made stay.
  fun drop(c: Context, pkg: String) {
    val l = stored(c, pkg)
    prefs(c).edit().remove(pkg).apply()
    if (l != null && !prefsUse(c, l.tree, pkg)) {
      try {
        c.contentResolver.releasePersistableUriPermission(l.tree, Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_GRANT_WRITE_URI_PERMISSION)
      } catch (e: Exception) { /* already gone */ }
    }
  }

  // Another game's link on the same folder (one app sharing two games) keeps the permission.
  private fun prefsUse(c: Context, tree: Uri, but: String): Boolean =
    prefs(c).all.any { (k, v) -> k != but && (v as? String)?.substringBefore('\n') == tree.toString() }

  // Codes, which door.rs turns into the texts the window shows (and translates).
  const val NOT_GAMES = "LINK_NOT_GAMES"
  const val TOO_BIG = "LINK_TOO_BIG"
  const val GONE = "LINK_GONE"

  private class Entry(val doc: String, val name: String, val dir: Boolean, val size: Long, val time: Long)

  private fun children(c: Context, tree: Uri, doc: String): List<Entry> {
    val uri = DocumentsContract.buildChildDocumentsUriUsingTree(tree, doc)
    val cols = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE, Document.COLUMN_SIZE, Document.COLUMN_LAST_MODIFIED)
    val cur: Cursor = c.contentResolver.query(uri, cols, null, null, null) ?: throw IllegalStateException(GONE)
    val out = ArrayList<Entry>()
    cur.use {
      while (it.moveToNext()) {
        val name = it.getString(1) ?: continue
        if (!plain(name)) continue
        val dir = it.getString(2) == Document.MIME_TYPE_DIR
        out.add(Entry(it.getString(0), name, dir, if (it.isNull(3)) 0 else it.getLong(3), if (it.isNull(4)) 0 else it.getLong(4)))
      }
    }
    return out
  }

  // A name that stays inside the copy.
  private fun plain(name: String) = name.isNotEmpty() && name != "." && name != ".." && !name.contains('/') && !name.contains('\\') && !name.endsWith(PART)

  // How much the folder holds, counted only until it's clearly too much.
  private fun size(c: Context, tree: Uri, doc: String): Long {
    var total = 0L
    val todo = ArrayDeque(listOf(doc))
    while (todo.isNotEmpty() && total <= MOST_BYTES) {
      for (e in children(c, tree, todo.removeFirst())) {
        if (e.dir) todo.add(e.doc) else if (e.size <= BIG_FILE) total += e.size
      }
    }
    return total
  }

  private fun saveFolderIn(c: Context, tree: Uri, doc: String): String? =
    children(c, tree, doc).firstOrNull { it.dir && it.name.lowercase() in SAVE_NAMES && size(c, tree, it.doc) <= MOST_BYTES }?.doc

  private fun link(c: Context, pkg: String): Link {
    val l = stored(c, pkg) ?: throw IllegalStateException(GONE)
    if (!allowed(c, l.tree)) throw IllegalStateException(GONE)
    return l
  }

  // Every file in the linked folder, by its path in it.
  private fun remote(c: Context, l: Link): Map<String, Entry> {
    val out = HashMap<String, Entry>()
    var total = 0L
    fun walk(doc: String, at: String) {
      for (e in children(c, l.tree, doc)) {
        val path = if (at.isEmpty()) e.name else "$at/${e.name}"
        if (e.dir) walk(e.doc, path) else if (e.size <= BIG_FILE) { out[path] = e; total += e.size }
        if (total > MOST_BYTES) throw IllegalStateException(TOO_BIG)
      }
    }
    walk(l.doc, "")
    return out
  }

  // Every file in the launcher's copy, by its path in it.
  private fun local(dir: File): Map<String, File> {
    val out = HashMap<String, File>()
    val top = dir.canonicalFile
    if (!top.isDirectory) return out
    top.walkTopDown().filter { it.isFile && !it.name.endsWith(PART) }.forEach {
      out[it.relativeTo(top).invariantSeparatorsPath] = it
    }
    return out
  }

  // The launcher's copy made the same as the linked folder. A file unchanged since the last time
  // (same size and time) isn't read again.
  fun pull(c: Context, pkg: String, dir: File) {
    val l = link(c, pkg)
    val there = remote(c, l)
    dir.mkdirs()
    for ((path, f) in there) {
      val dest = File(dir, path)
      if (dest.isFile && dest.length() == f.size && f.time > 0 && dest.lastModified() == f.time) continue
      dest.parentFile?.mkdirs()
      val tmp = File(dest.path + PART)
      val input = c.contentResolver.openInputStream(DocumentsContract.buildDocumentUriUsingTree(l.tree, f.doc)) ?: throw IllegalStateException(GONE)
      input.use { i -> tmp.outputStream().use { o -> i.copyTo(o) } }
      if (!tmp.renameTo(dest)) throw IllegalStateException("Couldn't keep $path.")
      if (f.time > 0) dest.setLastModified(f.time)
    }
    for ((path, f) in local(dir)) {
      if (path !in there) f.delete()
    }
    dir.walkBottomUp().filter { it.isDirectory && it != dir }.forEach { d -> if (d.list()?.isEmpty() == true) d.delete() }
  }

  private fun same(c: Context, uri: Uri, size: Long, f: File): Boolean {
    if (size != f.length()) return false
    val theirs = c.contentResolver.openInputStream(uri) ?: return false
    theirs.use { a ->
      f.inputStream().use { b ->
        val x = ByteArray(64 * 1024)
        val y = ByteArray(64 * 1024)
        while (true) {
          val n = a.readNBytesCompat(x)
          val m = b.readNBytesCompat(y)
          if (n != m) return false
          if (n <= 0) return true
          for (i in 0 until n) if (x[i] != y[i]) return false
        }
      }
    }
  }

  // Fills the buffer as far as the stream goes: a read can stop short of the end of a file.
  private fun java.io.InputStream.readNBytesCompat(buf: ByteArray): Int {
    var got = 0
    while (got < buf.size) {
      val n = read(buf, got, buf.size - got)
      if (n < 0) break
      got += n
    }
    return got
  }

  // The linked folder made the same as the launcher's copy: each file written in full, then the
  // files the copy doesn't have taken away. Folders are made as needed.
  fun push(c: Context, pkg: String, dir: File) {
    val l = link(c, pkg)
    val mine = local(dir)
    val there = remote(c, l)
    val dirs = HashMap<String, String>()
    dirs[""] = l.doc
    fun folder(path: String): String {
      dirs[path]?.let { return it }
      val parent = folder(path.substringBeforeLast('/', ""))
      val name = path.substringAfterLast('/')
      val have = children(c, l.tree, parent).firstOrNull { it.dir && it.name == name }?.doc
      val made = have ?: DocumentsContract.createDocument(c.contentResolver, DocumentsContract.buildDocumentUriUsingTree(l.tree, parent), Document.MIME_TYPE_DIR, name)
        ?.let { DocumentsContract.getDocumentId(it) } ?: throw IllegalStateException("The game didn't make the folder $path.")
      dirs[path] = made
      return made
    }
    for ((path, f) in mine) {
      // A file the game already has as it is isn't written again: some games share files they
      // only let others read.
      val have = there[path]?.let { DocumentsContract.buildDocumentUriUsingTree(l.tree, it.doc) }
      if (have != null && same(c, have, there.getValue(path).size, f)) continue
      val target = have
        ?: DocumentsContract.createDocument(c.contentResolver, DocumentsContract.buildDocumentUriUsingTree(l.tree, folder(path.substringBeforeLast('/', ""))), "application/octet-stream", path.substringAfterLast('/'))
        ?: throw IllegalStateException("The game didn't take $path.")
      val out = c.contentResolver.openOutputStream(target, "wt") ?: throw IllegalStateException("The game didn't open $path.")
      out.use { o -> f.inputStream().use { i -> i.copyTo(o) } }
    }
    for ((path, e) in there) {
      if (path in mine) continue
      if (!DocumentsContract.deleteDocument(c.contentResolver, DocumentsContract.buildDocumentUriUsingTree(l.tree, e.doc))) {
        throw IllegalStateException("The game didn't take away $path.")
      }
    }
  }
}
