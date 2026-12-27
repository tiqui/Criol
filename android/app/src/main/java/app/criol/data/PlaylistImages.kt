package app.criol.data

import android.content.Context
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withContext
import java.io.ByteArrayOutputStream
import java.io.File

/** Leitura de imagens escolhidas pelo usuário (foto, banner, capa de playlist). */
object ImageFiles {
    class TooLargeException(val max: Int) : Exception("GIF maior que ${max / (1024 * 1024)} MB")

    fun isGif(bytes: ByteArray): Boolean =
        bytes.size >= 4 && bytes[0] == 'G'.code.toByte() && bytes[1] == 'I'.code.toByte() &&
            bytes[2] == 'F'.code.toByte() && bytes[3] == '8'.code.toByte()

    fun isGif(context: Context, uri: Uri): Boolean =
        context.contentResolver.getType(uri) == "image/gif" ||
            runCatching {
                context.contentResolver.openInputStream(uri)?.use { s -> ByteArray(4).also { s.read(it) } }
            }.getOrNull()?.let { isGif(it) } == true

    /** Lê o arquivo inteiro, desistindo se passar de [max] bytes. */
    fun readLimited(context: Context, uri: Uri, max: Int): ByteArray =
        context.contentResolver.openInputStream(uri)?.use { s ->
            val out = ByteArrayOutputStream()
            val buf = ByteArray(64 * 1024)
            while (true) {
                val n = s.read(buf)
                if (n < 0) break
                out.write(buf, 0, n)
                if (out.size() > max) throw TooLargeException(max)
            }
            out.toByteArray()
        } ?: error("Não foi possível ler a imagem")

    /** Recorta no centro um quadrado e reduz para [side]×[side], em JPEG. */
    fun squareJpeg(context: Context, uri: Uri, side: Int, quality: Int = 90): ByteArray {
        val source = ImageDecoder.createSource(context.contentResolver, uri)
        val bitmap = ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            val min = minOf(info.size.width, info.size.height)
            if (min > side * 2) {
                val scale = side * 2f / min
                decoder.setTargetSize((info.size.width * scale).toInt(), (info.size.height * scale).toInt())
            }
        }
        val s = minOf(bitmap.width, bitmap.height)
        val square = Bitmap.createBitmap(bitmap, (bitmap.width - s) / 2, (bitmap.height - s) / 2, s, s)
        val scaled = if (s > side) Bitmap.createScaledBitmap(square, side, side, true) else square
        return ByteArrayOutputStream().also { scaled.compress(Bitmap.CompressFormat.JPEG, quality, it) }.toByteArray()
    }
}

/**
 * Imagem escolhida para cada playlist, guardada como arquivo em `playlist_images/` (o nome leva
 * o id da playlist e a hora, para não pegar cache antigo). Sem imagem, a playlist usa o mosaico.
 */
object PlaylistImages {
    const val MAX_GIF = 2 * 1024 * 1024
    private lateinit var dir: File
    private val _paths = MutableStateFlow<Map<String, String>>(emptyMap())
    val paths: StateFlow<Map<String, String>> = _paths.asStateFlow()

    fun init(context: Context) {
        dir = File(context.filesDir, "playlist_images").apply { mkdirs() }
        _paths.value = scan()
    }

    private fun scan(): Map<String, String> =
        (dir.listFiles() ?: emptyArray()).filter { it.isFile && it.name.contains('_') }
            .groupBy { it.name.substringBeforeLast('_') }
            .mapValues { (_, files) -> files.maxBy { it.lastModified() }.path }

    suspend fun set(context: Context, playlistId: String, uri: Uri) = withContext(Dispatchers.IO) {
        val gif = ImageFiles.isGif(context, uri)
        val bytes = if (gif) ImageFiles.readLimited(context, uri, MAX_GIF) else ImageFiles.squareJpeg(context, uri, 600)
        val file = File(dir, "${playlistId}_${System.currentTimeMillis()}.${if (gif) "gif" else "jpg"}")
        file.writeBytes(bytes)
        val old = _paths.value[playlistId]
        _paths.update { it + (playlistId to file.path) }
        if (old != null && old != file.path) File(old).delete()
    }

    fun remove(playlistId: String) {
        val old = _paths.value[playlistId] ?: return
        _paths.update { it - playlistId }
        File(old).delete()
    }
}
