package app.criol.data

import kotlinx.serialization.json.Json
import java.io.ByteArrayOutputStream
import java.io.DataOutputStream
import java.io.File
import java.nio.ByteBuffer

/**
 * Biblioteca lida das pastas, guardada em `library.bin`.
 *
 * É lida inteira toda vez que o app abre, então o formato é binário e simples: textos que se
 * repetem (artista, álbum, pasta...) ficam uma vez só numa tabela. Antes era `library.json`,
 * que é importado na primeira abertura e apagado depois que o novo estiver gravado.
 */
class LibraryCacheStore(dir: File) {
    private val file = File(dir, "library.bin")
    private val legacyFile = File(dir, "library.json")

    fun load(): LibraryCache {
        runCatching { if (file.exists()) return decode(file.readBytes()) }
        val legacy = runCatching {
            if (legacyFile.exists()) legacyJson.decodeFromString<LibraryCache>(legacyFile.readText()) else null
        }.getOrNull()?.takeIf { it.version == LibraryCache.CACHE_VERSION } ?: return LibraryCache()
        runCatching { save(legacy) }
        return legacy
    }

    fun save(cache: LibraryCache) {
        val tmp = File(file.parentFile, file.name + ".tmp")
        tmp.writeBytes(encode(cache))
        if (!tmp.renameTo(file)) {
            file.delete()
            check(tmp.renameTo(file)) { "Não foi possível gravar ${file.name}" }
        }
        legacyFile.delete()
    }

    companion object {
        private const val MAGIC = 0x43524C42 // "CRLB"
        private const val FORMAT = 1
        private val legacyJson = Json { ignoreUnknownKeys = true }

        fun encode(cache: LibraryCache): ByteArray {
            val table = LinkedHashMap<String, Int>()
            fun ref(s: String) = table.getOrPut(s) { table.size }
            val body = ByteArrayOutputStream(cache.songs.size * 320 + 1024)
            DataOutputStream(body).run {
                writeInt(cache.songs.size)
                for (s in cache.songs) {
                    text(s.id); text(s.uri); text(s.title); text(s.fileName)
                    writeInt(ref(s.rootUri)); writeInt(ref(s.artist)); writeInt(ref(s.albumArtist)); writeInt(ref(s.album))
                    writeInt(ref(s.albumId)); writeInt(ref(s.genre)); writeInt(ref(s.folder)); writeInt(ref(s.mime))
                    writeInt(ref(s.composer)); writeInt(s.lyricsUri?.let(::ref) ?: -1)
                    writeInt(s.year); writeInt(s.track); writeInt(s.disc); writeInt(s.bitrate); writeInt(s.sampleRate)
                    writeLong(s.durationMs); writeLong(s.size); writeLong(s.lastModified); writeLong(s.dateAdded)
                }
                writeInt(cache.artColors.size)
                for ((id, color) in cache.artColors) { writeInt(ref(id)); writeInt(color) }
                writeInt(cache.noArt.size)
                for (id in cache.noArt) writeInt(ref(id))
            }
            val out = ByteArrayOutputStream(body.size() + table.size * 32)
            DataOutputStream(out).run {
                writeInt(MAGIC); writeInt(FORMAT); writeInt(cache.version)
                writeInt(table.size)
                for (s in table.keys) text(s)
                write(body.toByteArray())
            }
            return out.toByteArray()
        }

        /** Falha (exceção) se o arquivo não for deste formato ou estiver cortado. */
        fun decode(bytes: ByteArray): LibraryCache {
            val b = ByteBuffer.wrap(bytes)
            require(b.int == MAGIC && b.int == FORMAT && b.int == LibraryCache.CACHE_VERSION) { "Formato desconhecido" }
            val table = Array(b.int) { b.text() }
            val songs = List(b.int) {
                val id = b.text(); val uri = b.text(); val title = b.text(); val fileName = b.text()
                val rootUri = table[b.int]; val artist = table[b.int]; val albumArtist = table[b.int]; val album = table[b.int]
                val albumId = table[b.int]; val genre = table[b.int]; val folder = table[b.int]; val mime = table[b.int]
                val composer = table[b.int]; val lyricsUri = b.int.let { if (it < 0) null else table[it] }
                val year = b.int; val track = b.int; val disc = b.int; val bitrate = b.int; val sampleRate = b.int
                val durationMs = b.long; val size = b.long; val lastModified = b.long; val dateAdded = b.long
                Song(
                    id = id, uri = uri, rootUri = rootUri, title = title, artist = artist, albumArtist = albumArtist,
                    album = album, albumId = albumId, genre = genre, year = year, track = track, disc = disc,
                    durationMs = durationMs, folder = folder, fileName = fileName, size = size,
                    lastModified = lastModified, dateAdded = dateAdded, mime = mime, bitrate = bitrate,
                    sampleRate = sampleRate, composer = composer, lyricsUri = lyricsUri,
                )
            }
            val colors = HashMap<String, Int>()
            repeat(b.int) { colors[table[b.int]] = b.int }
            val noArt = HashSet<String>()
            repeat(b.int) { noArt += table[b.int] }
            return LibraryCache(songs = songs, artColors = colors, noArt = noArt)
        }

        private fun DataOutputStream.text(s: String) {
            val data = s.toByteArray(Charsets.UTF_8)
            writeInt(data.size)
            write(data)
        }

        private fun ByteBuffer.text(): String {
            val length = int
            require(length in 0..remaining()) { "Arquivo cortado" }
            val s = String(array(), position(), length, Charsets.UTF_8)
            position(position() + length)
            return s
        }
    }
}
