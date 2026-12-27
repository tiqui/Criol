package app.criol.playback

import android.content.Context
import android.net.Uri
import app.criol.data.Settings
import java.io.FileInputStream
import kotlin.math.pow

/**
 * Volume igual entre as músicas (ReplayGain). O Android não entrega essas tags, então o Criol
 * procura o texto "REPLAYGAIN_..." no começo e no fim do arquivo (ID3/TXXX do MP3, comentários
 * do FLAC/OGG/Opus, átomos do M4A e APE), uma vez por música, quando ela vai tocar.
 */
object ReplayGain {
    data class Info(val trackGain: Float? = null, val albumGain: Float? = null, val trackPeak: Float? = null, val albumPeak: Float? = null)

    private const val HEAD = 512 * 1024
    private const val TAIL = 128 * 1024

    private val cache = object : LinkedHashMap<String, Info>(64, 0.75f, true) {
        override fun removeEldestEntry(eldest: MutableMap.MutableEntry<String, Info>?) = size > 400
    }

    /** Tags da música (lidas do arquivo na primeira vez). */
    fun info(context: Context, songId: String, uri: String): Info {
        synchronized(cache) { cache[songId]?.let { return it } }
        val read = runCatching { read(context, Uri.parse(uri)) }.getOrDefault(Info())
        synchronized(cache) { cache[songId] = read }
        return read
    }

    private fun read(context: Context, uri: Uri): Info {
        val pfd = context.contentResolver.openFileDescriptor(uri, "r") ?: return Info()
        pfd.use { fd ->
            FileInputStream(fd.fileDescriptor).use { stream ->
                val channel = stream.channel
                val size = channel.size()
                val head = ByteArray(minOf(size, HEAD.toLong()).toInt())
                channel.position(0)
                readFully(stream, head)
                val tail = if (size > HEAD) {
                    val n = minOf(TAIL.toLong(), size - HEAD).toInt()
                    ByteArray(n).also {
                        channel.position(size - n)
                        readFully(stream, it)
                    }
                } else {
                    ByteArray(0)
                }
                return parse(head + tail)
            }
        }
    }

    private fun readFully(stream: FileInputStream, into: ByteArray) {
        var off = 0
        while (off < into.size) {
            val n = stream.read(into, off, into.size - off)
            if (n <= 0) break
            off += n
        }
    }

    /** Acha as quatro tags nos bytes (texto comum ou UTF-16, como o ID3 às vezes grava). */
    fun parse(bytes: ByteArray): Info {
        val ascii = String(bytes, Charsets.ISO_8859_1)
        val packed = ByteArray(bytes.size)
        var n = 0
        for (b in bytes) if (b != 0.toByte()) packed[n++] = b
        val folded = String(packed, 0, n, Charsets.ISO_8859_1)
        fun find(key: String, needsDb: Boolean): Float? = value(ascii, key, needsDb) ?: value(folded, key, needsDb)
        return Info(
            trackGain = find("REPLAYGAIN_TRACK_GAIN", true),
            albumGain = find("REPLAYGAIN_ALBUM_GAIN", true),
            trackPeak = find("REPLAYGAIN_TRACK_PEAK", false)?.takeIf { it > 0f },
            albumPeak = find("REPLAYGAIN_ALBUM_PEAK", false)?.takeIf { it > 0f },
        )
    }

    private val GAIN = Regex("""^[^0-9+\-.]{0,48}?([+-]?\d+(?:\.\d+)?)\s*dB""", RegexOption.IGNORE_CASE)
    private val NUMBER = Regex("""^[^0-9+\-.]{0,48}?([+-]?\d+(?:\.\d+)?)""")

    private fun value(text: String, key: String, needsDb: Boolean): Float? {
        var from = 0
        while (true) {
            val at = text.indexOf(key, from, ignoreCase = true)
            if (at < 0) return null
            val rest = text.substring(at + key.length, minOf(text.length, at + key.length + 96))
            val match = (if (needsDb) GAIN else NUMBER).find(rest)
            match?.groupValues?.get(1)?.toFloatOrNull()?.takeIf { it.isFinite() && kotlin.math.abs(it) < 60f }?.let { return it }
            from = at + key.length
        }
    }

    /** Multiplicador de volume da música (1 = sem mudança), pelas configurações. */
    fun factor(info: Info?, settings: Settings): Float {
        if (settings.replayGainMode == "off" || info == null) return 1f
        val album = settings.replayGainMode == "album"
        val gain = if (album) info.albumGain ?: info.trackGain else info.trackGain ?: info.albumGain
        val peak = if (album) info.albumPeak ?: info.trackPeak else info.trackPeak ?: info.albumPeak
        val db = (gain ?: settings.replayGainFallback.toFloat()) + settings.replayGainPreamp
        var f = 10f.pow(db / 20f)
        if (settings.replayGainClip && peak != null && gain != null) f = minOf(f, 1f / peak)
        return f.coerceIn(0.01f, 3.98f)
    }
}
