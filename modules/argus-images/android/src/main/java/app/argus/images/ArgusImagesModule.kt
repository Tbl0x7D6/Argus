package app.argus.images

import android.content.ClipData
import android.content.ClipboardManager
import android.content.Context
import android.graphics.Bitmap
import android.net.Uri
import android.util.Base64
import android.view.View
import android.widget.EditText
import androidx.core.view.ViewCompat
import com.bumptech.glide.Glide
import com.bumptech.glide.load.engine.DiskCacheStrategy
import expo.modules.kotlin.AppContext
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import expo.modules.kotlin.viewevent.EventDispatcher
import expo.modules.kotlin.views.ExpoView
import java.io.ByteArrayOutputStream
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

private const val MAX_BYTES = 8 * 1024 * 1024

// Decode locally at a bounded size, applying EXIF orientation without forwarding
// the camera's metadata. Don't cache a clipboard item or reuse a stale URI.
private fun imageData(context: Context, uri: Uri): ByteArray {
  val glide = Glide.with(context.applicationContext)
  val request = glide.asBitmap().load(uri).disallowHardwareConfig().centerInside()
    .diskCacheStrategy(DiskCacheStrategy.NONE).skipMemoryCache(true).submit(3072, 3072)
  try {
    val bitmap = request.get()
    val output = ByteArrayOutputStream()
    if (bitmap.hasAlpha() || context.contentResolver.getType(uri) == "image/png" ||
      uri.lastPathSegment?.endsWith(".png", ignoreCase = true) == true) {
      bitmap.compress(Bitmap.CompressFormat.PNG, 100, output)
    }
    if (output.size() == 0 || output.size() > MAX_BYTES) {
      output.reset()
      check(bitmap.compress(Bitmap.CompressFormat.JPEG, 90, output))
    }
    return output.toByteArray()
  } finally {
    glide.clear(request)
  }
}

// Decode in clipboard order, bounding the whole batch before crossing the bridge.
private fun readClip(context: Context, clip: ClipData?): Map<String, Any> {
  val images = mutableListOf<String>()
  if (clip == null || !clip.description.hasMimeType("image/*")) return mapOf("data" to images)
  var bytes = 0
  for (i in 0 until clip.itemCount) {
    val uri = clip.getItemAt(i).uri?.takeIf { it.scheme == "content" } ?: continue
    if (images.size == 12) return mapOf("error" to "count")
    val data = try {
      imageData(context, uri)
    } catch (_: Exception) {
      return mapOf("error" to "read")
    }
    bytes += data.size
    if (bytes > MAX_BYTES) return mapOf("error" to "size")
    images.add(Base64.encodeToString(data, Base64.NO_WRAP))
  }
  return mapOf("data" to images)
}

class ArgusImagesModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("ArgusImages")

    AsyncFunction("readPhoto") Coroutine { value: String ->
      withContext(Dispatchers.IO) {
        val uri = Uri.parse(value)
        require(uri.scheme == "file")
        val file = File(requireNotNull(uri.path)).canonicalFile
        require(file.isFile && file.startsWith(appContext.cacheDirectory.canonicalFile))
        val data = imageData(requireNotNull(appContext.reactContext), Uri.fromFile(file))
        Base64.encodeToString(data, Base64.NO_WRAP)
      }
    }

    AsyncFunction("readClipboardImages") Coroutine { ->
      withContext(Dispatchers.IO) {
        val context = requireNotNull(appContext.reactContext)
        val clipboard = context.getSystemService(ClipboardManager::class.java)
        val hasImages = clipboard.primaryClipDescription?.hasMimeType("image/*") == true
        readClip(context, if (hasImages) clipboard.primaryClip else null)
      }
    }

    View(ImagePasteView::class) {
      Events("onImagePaste")
    }
  }
}

class ImagePasteView(context: Context, appContext: AppContext) : ExpoView(context, appContext) {
  private val onImagePaste by EventDispatcher()

  // React Native owns the multiline editor's measurements and position.
  // LinearLayout would otherwise shrink its hit area to the placeholder.
  override fun onMeasure(widthMeasureSpec: Int, heightMeasureSpec: Int) {
    setMeasuredDimension(MeasureSpec.getSize(widthMeasureSpec), MeasureSpec.getSize(heightMeasureSpec))
  }

  override fun onLayout(changed: Boolean, left: Int, top: Int, right: Int, bottom: Int) = Unit

  override fun onViewAdded(child: View) {
    super.onViewAdded(child)
    if (child !is EditText) return
    ViewCompat.setOnReceiveContentListener(child, arrayOf("image/*")) { _, content ->
      if (!child.isEnabled || !content.clip.description.hasMimeType("image/*")) {
        return@setOnReceiveContentListener content
      }
      // Keep the grant alive while reading keyboard images. Pass any text
      // straight back to the editor for its normal paste and undo behavior.
      val parts = content.partition { it.uri?.scheme == "content" }
      val images = parts.first ?: return@setOnReceiveContentListener content
      if (parts.second == null && child.hasSelection()) {
        child.setSelection(maxOf(child.selectionStart, child.selectionEnd))
      }
      onImagePaste(mapOf("pending" to true))
      appContext.mainQueue.launch {
        val result = withContext(Dispatchers.IO) { readClip(context, images.clip) }
        if (child.parent === this@ImagePasteView) onImagePaste(result)
      }
      parts.second
    }
  }

  override fun onViewRemoved(child: View) {
    if (child is EditText) ViewCompat.setOnReceiveContentListener(child, null, null)
    super.onViewRemoved(child)
  }
}
