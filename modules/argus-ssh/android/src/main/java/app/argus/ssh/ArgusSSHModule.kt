package app.argus.ssh

import android.app.Activity
import android.content.Intent
import android.webkit.MimeTypeMap
import expo.modules.kotlin.Promise
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.functions.Queues
import java.io.File
import java.util.UUID
import kotlinx.coroutines.launch
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import kotlinx.coroutines.withContext

private const val EXPORT_FILE = 27431
private data class Export(val source: File, val promise: Promise)

private object Bridge {
  init { System.loadLibrary("argus_transport") }
  external fun open(options: String): Int
  external fun push(id: Int, command: String): Boolean
  external fun read(id: Int): String?
  external fun close(id: Int)
}

class ArgusSSHModule : Module() {
  private val handles = ConcurrentHashMap.newKeySet<Int>()
  private var pendingExport: Export? = null

  private fun chooseDestination(local: String, promise: Promise) {
    if (pendingExport != null) {
      promise.reject("ERR_EXPORT_BUSY", "请先完成当前保存。", null)
      return
    }
    try {
      val source = File(local).canonicalFile
      val folder = requireNotNull(source.parentFile)
      require(source.isFile && folder.parentFile == File(appContext.cacheDirectory, "ArgusDownloads").canonicalFile)
      UUID.fromString(folder.name)
      val save = Intent(Intent.ACTION_CREATE_DOCUMENT).apply {
        addCategory(Intent.CATEGORY_OPENABLE)
        type = MimeTypeMap.getSingleton().getMimeTypeFromExtension(source.extension.lowercase())
          ?: "application/octet-stream"
        putExtra(Intent.EXTRA_TITLE, source.name)
      }
      pendingExport = Export(source, promise)
      appContext.throwingActivity.startActivityForResult(save, EXPORT_FILE)
    } catch (e: Exception) {
      pendingExport = null
      promise.reject("ERR_EXPORT_PICKER", "无法打开文件保存窗口，请稍后重试。", e)
    }
  }

  override fun definition() = ModuleDefinition {
    Name("ArgusSSH")

    Function("keepSshActive") { active: Boolean ->
      appContext.reactContext?.let { SshSessionService.setActive(it, active) } ?: false
    }
    AsyncFunction("backgroundDelay") Coroutine { milliseconds: Int ->
      delay(milliseconds.coerceIn(0, 30_000).toLong())
    }
    Function("open") { options: String -> Bridge.open(options).also { handles.add(it) } }
    Function("push") { id: Int, command: String -> Bridge.push(id, command) }
    AsyncFunction("read") Coroutine { id: Int ->
      withContext(Dispatchers.IO) { Bridge.read(id) }
    }
    AsyncFunction("exportFile") { local: String, promise: Promise ->
      chooseDestination(local, promise)
    }.runOnQueue(Queues.MAIN)

    OnActivityResult { activity, (requestCode, resultCode, intent) ->
      if (requestCode != EXPORT_FILE) return@OnActivityResult
      val job = pendingExport ?: return@OnActivityResult
      pendingExport = null
      val uri = intent?.data
      if (resultCode != Activity.RESULT_OK || uri == null) {
        job.promise.resolve(false)
        return@OnActivityResult
      }
      val resolver = activity.contentResolver
      appContext.backgroundCoroutineScope.launch(Dispatchers.IO) {
        try {
          require(uri.scheme == "content")
          val count = job.source.inputStream().use { input ->
            requireNotNull(resolver.openOutputStream(uri, "w")).use { output ->
              input.copyTo(output, 128 * 1024)
            }
          }
          check(count == job.source.length())
          job.promise.resolve(true)
        } catch (e: Exception) {
          job.promise.reject("ERR_EXPORT_COPY", "保存未完成，请检查目标位置和可用空间。", e)
        }
      }
    }

    Function("close") { id: Int ->
      handles.remove(id)
      Bridge.close(id)
    }
    OnDestroy {
      appContext.reactContext?.let { SshSessionService.setActive(it, false) }
      pendingExport?.promise?.resolve(false)
      pendingExport = null
      handles.forEach { Bridge.close(it) }
      handles.clear()
    }
  }
}
