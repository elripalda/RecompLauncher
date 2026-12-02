package com.recomplauncher.app

import android.content.Context
import android.database.Cursor
import android.database.MatrixCursor
import android.os.CancellationSignal
import android.os.ParcelFileDescriptor
import android.provider.DocumentsContract
import android.provider.DocumentsContract.Document
import android.provider.DocumentsContract.Root
import android.provider.DocumentsProvider
import android.webkit.MimeTypeMap
import org.json.JSONArray
import java.io.File
import java.io.FileNotFoundException

// Easy Setup: the player's own copies of their games, as the launcher found them in shared storage
// (src-tauri/src/phone_copies.rs), in Android's file picker. A game that asks for its file (Ship of
// Harkinian asking for a ROM, say) shows RecompLauncher in the picker's menu, and the player's copy
// is in it. Only the files the launcher found are listed and can be opened, read-only, straight
// from where they are. Only Android's own picker can ask (MANAGE_DOCUMENTS); a game gets the one
// file the player picked.
class CopiesProvider : DocumentsProvider() {
  companion object {
    private const val FILE = "game-copies.json"
    private const val ROOT = "copies"
    private const val TOP = "top"
    private const val ONE = "c:"
    private val ROOT_COLS = arrayOf(Root.COLUMN_ROOT_ID, Root.COLUMN_DOCUMENT_ID, Root.COLUMN_TITLE, Root.COLUMN_FLAGS, Root.COLUMN_ICON)
    private val DOC_COLS = arrayOf(Document.COLUMN_DOCUMENT_ID, Document.COLUMN_DISPLAY_NAME, Document.COLUMN_MIME_TYPE, Document.COLUMN_FLAGS, Document.COLUMN_SIZE, Document.COLUMN_LAST_MODIFIED)

    private fun authority(c: Context) = c.packageName + ".copies"

    // Keeps the launcher's newest list ({path, name, size} each) and tells the picker it changed.
    fun offer(c: Context, json: String) {
      JSONArray(json)
      val f = File(c.filesDir, FILE)
      val tmp = File(c.filesDir, "$FILE.tmp")
      tmp.writeText(json)
      if (!tmp.renameTo(f)) {
        f.writeText(json)
        tmp.delete()
      }
      c.contentResolver.notifyChange(DocumentsContract.buildRootsUri(authority(c)), null)
    }
  }

  private class Copy(val path: String, val name: String)

  override fun onCreate(): Boolean = true

  // The copies still where the launcher found them.
  private fun list(): List<Copy> {
    val c = context ?: return emptyList()
    return try {
      val a = JSONArray(File(c.filesDir, FILE).readText())
      (0 until a.length()).mapNotNull { i ->
        val o = a.optJSONObject(i) ?: return@mapNotNull null
        val p = o.optString("path")
        if (p.isEmpty() || !File(p).isFile) null else Copy(p, o.optString("name").ifEmpty { File(p).name })
      }
    } catch (e: Exception) {
      emptyList()
    }
  }

  private fun idOf(c: Copy) = ONE + c.path
  private fun find(id: String): Copy? = if (id.startsWith(ONE)) list().firstOrNull { idOf(it) == id } else null

  private fun mime(name: String): String {
    val ext = name.substringAfterLast('.', "").lowercase()
    return MimeTypeMap.getSingleton().getMimeTypeFromExtension(ext) ?: "application/octet-stream"
  }

  private fun addTop(cur: MatrixCursor) {
    cur.newRow()
      .add(Document.COLUMN_DOCUMENT_ID, TOP)
      .add(Document.COLUMN_DISPLAY_NAME, "RecompLauncher")
      .add(Document.COLUMN_MIME_TYPE, Document.MIME_TYPE_DIR)
      .add(Document.COLUMN_FLAGS, 0)
  }

  private fun addCopy(cur: MatrixCursor, c: Copy) {
    val f = File(c.path)
    cur.newRow()
      .add(Document.COLUMN_DOCUMENT_ID, idOf(c))
      .add(Document.COLUMN_DISPLAY_NAME, c.name)
      .add(Document.COLUMN_MIME_TYPE, mime(c.name))
      .add(Document.COLUMN_FLAGS, 0)
      .add(Document.COLUMN_SIZE, f.length())
      .add(Document.COLUMN_LAST_MODIFIED, f.lastModified())
  }

  // One root while there's a copy to offer, none before: no empty RecompLauncher in the picker.
  override fun queryRoots(projection: Array<out String>?): Cursor {
    val cur = MatrixCursor(projection ?: ROOT_COLS)
    if (list().isEmpty()) return cur
    cur.newRow()
      .add(Root.COLUMN_ROOT_ID, ROOT)
      .add(Root.COLUMN_DOCUMENT_ID, TOP)
      .add(Root.COLUMN_TITLE, "RecompLauncher")
      .add(Root.COLUMN_FLAGS, Root.FLAG_LOCAL_ONLY or Root.FLAG_SUPPORTS_IS_CHILD)
      .add(Root.COLUMN_ICON, R.mipmap.ic_launcher)
    return cur
  }

  override fun queryDocument(documentId: String, projection: Array<out String>?): Cursor {
    val cur = MatrixCursor(projection ?: DOC_COLS)
    if (documentId == TOP) {
      addTop(cur)
    } else {
      addCopy(cur, find(documentId) ?: throw FileNotFoundException(documentId))
    }
    return cur
  }

  override fun queryChildDocuments(parentDocumentId: String, projection: Array<out String>?, sortOrder: String?): Cursor {
    val cur = MatrixCursor(projection ?: DOC_COLS)
    if (parentDocumentId == TOP) list().forEach { addCopy(cur, it) }
    context?.let { cur.setNotificationUri(it.contentResolver, DocumentsContract.buildChildDocumentsUri(authority(it), TOP)) }
    return cur
  }

  override fun isChildDocument(parentDocumentId: String, documentId: String): Boolean =
    parentDocumentId == TOP && find(documentId) != null

  // Read-only, from where the file is: nothing is copied.
  override fun openDocument(documentId: String, mode: String, signal: CancellationSignal?): ParcelFileDescriptor {
    if (mode.contains('w') || mode.contains('t') || mode.contains('a')) throw SecurityException("Your copies are read-only.")
    val c = find(documentId) ?: throw FileNotFoundException(documentId)
    return ParcelFileDescriptor.open(File(c.path), ParcelFileDescriptor.MODE_READ_ONLY)
  }
}
