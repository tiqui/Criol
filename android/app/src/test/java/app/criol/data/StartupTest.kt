package app.criol.data

import app.criol.data.ScanPolicy.Audio
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotEquals
import org.junit.Assert.assertThrows
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import java.nio.file.Files

/** Abrir o app: quando varrer as pastas e como a biblioteca é guardada. */
class StartupTest {
    private val hour = 60 * 60 * 1000L

    private fun scan(
        audio: Audio,
        since: Long = hour,
        hasLibrary: Boolean = true,
        sameFolders: Boolean = true,
        deviceUnchanged: Boolean = false,
    ) = ScanPolicy.shouldScan(hasLibrary, sameFolders, deviceUnchanged, since) { audio }

    @Test
    fun fotoNovaNoCelularNaoFazVarrerAsPastas() {
        assertFalse(scan(Audio.UNCHANGED))
        assertTrue(scan(Audio.CHANGED))
        assertTrue(scan(Audio.UNRECORDED))
    }

    @Test
    fun varreDeTemposEmTemposMesmoSemMusicaNova() {
        assertTrue(scan(Audio.UNCHANGED, since = 25 * hour)) // letras, capas, .nomedia
        assertFalse(scan(Audio.UNAVAILABLE, since = 5 * hour))
        assertTrue(scan(Audio.UNAVAILABLE, since = 7 * hour))
        assertTrue(scan(Audio.UNCHANGED, since = -hour)) // relógio voltou
    }

    @Test
    fun semBibliotecaOuComPastasTrocadasVarreSempre() {
        assertTrue(scan(Audio.UNCHANGED, hasLibrary = false, deviceUnchanged = true))
        assertTrue(scan(Audio.UNCHANGED, sameFolders = false, deviceUnchanged = true))
    }

    @Test
    fun aparelhoSemMudancaNemConsultaOIndice() {
        assertFalse(ScanPolicy.shouldScan(true, true, true, 48 * hour) { error("não devia consultar") })
    }

    private fun snapshot(vararg files: Triple<String, Long, Long>, folder: String = "primary:Music") =
        AudioSnapshot.Builder(listOf(AudioSnapshot.prefixFor(folder))).apply { files.forEach { add(it.first, it.second, it.third) } }.build()

    @Test
    fun impressaoDigitalSoMudaComAsMusicasDasPastas() {
        val a = Triple("primary:music/a.mp3", 10L, 1L)
        val b = Triple("primary:music/x/b.mp3", 20L, 2L)
        val base = snapshot(a, b).fingerprint
        assertEquals(base, snapshot(b, a).fingerprint)
        assertEquals(base, snapshot(a, b, Triple("primary:whatsapp/audio.opus", 5L, 9L)).fingerprint)
        assertEquals(base, snapshot(a, b, Triple("primary:music2/c.mp3", 5L, 9L)).fingerprint)
        assertNotEquals(base, snapshot(a).fingerprint) // apagada
        assertNotEquals(base, snapshot(a, b, Triple("primary:music/c.mp3", 5L, 9L)).fingerprint) // nova
        assertNotEquals(base, snapshot(a, b.copy(third = 3L)).fingerprint) // alterada
        assertNotEquals(base, snapshot(a, b.copy(first = "primary:music/y/b.mp3")).fingerprint) // movida
        assertEquals(snapshot(a, folder = "primary:").fingerprint, snapshot(a).fingerprint)
    }

    @Test
    fun indiceQueNaoConheceAsMusicasNaoServe() {
        val s = snapshot(Triple("primary:music/a.mp3", 1L, 1L))
        assertTrue(s.covers(listOf("primary:music/a.mp3")))
        assertFalse(s.covers(listOf("primary:music/a.mp3", "primary:music/oculta/b.mp3")))
        assertFalse(s.covers(listOf(null)))
        assertFalse(s.covers(emptyList()))
    }

    private fun song(i: Int) = Song(
        id = "id$i", uri = "content://arvore/primary%3AMusic/document/Faixa%20$i.flac", rootUri = "content://arvore", title = "Canção nº $i 🎵",
        artist = "Artista ${i % 300}", albumArtist = if (i % 3 == 0) "" else "Artista ${i % 300}", album = "Álbum ${i % 700}",
        albumId = "al${i % 700}", genre = "MPB; Samba", year = 1970 + i % 50, track = i % 20, disc = 1, durationMs = 200_000L + i,
        folder = "Music/Artista ${i % 300}/Álbum ${i % 700}", fileName = "Faixa $i.flac", size = 30_000_000L + i,
        lastModified = 1_700_000_000_000L + i, dateAdded = 1_700_000_000_000L + i, mime = "audio/flac", bitrate = 900_000,
        sampleRate = 44_100, composer = "", lyricsUri = if (i % 2 == 0) "content://letra/$i" else null,
    )

    private fun cache(n: Int) = LibraryCache(
        songs = List(n, ::song), artColors = mapOf("al1" to 0xFF112233.toInt(), "al2" to -1), noArt = setOf("al3"),
    )

    private fun tempDir(): File = Files.createTempDirectory("criol").toFile()

    @Test
    fun bibliotecaVaiEVoltaIgual() {
        val dir = tempDir()
        val store = LibraryCacheStore(dir)
        assertEquals(LibraryCache(), store.load())
        store.save(cache(50))
        assertEquals(cache(50), LibraryCacheStore(dir).load())
        store.save(cache(3))
        assertEquals(cache(3), LibraryCacheStore(dir).load())
    }

    @Test
    fun aproveitaABibliotecaDaVersaoAnterior() {
        val dir = tempDir()
        val old = File(dir, "library.json")
        // O formato antigo tinha também as marcas da varredura, que hoje ficam em outro lugar.
        old.writeText(Json { encodeDefaults = true }.encodeToString(cache(20)).dropLast(1) + ""","scannedAt":5,"generations":{"external":9},"scanKey":"x"}""")
        assertEquals(cache(20), LibraryCacheStore(dir).load())
        assertFalse(old.exists())
        assertEquals(cache(20), LibraryCacheStore(dir).load())
    }

    @Test
    fun arquivoEstragadoNaoDerrubaOApp() {
        val bytes = LibraryCacheStore.encode(cache(10))
        assertThrows(Exception::class.java) { LibraryCacheStore.decode(bytes.copyOf(bytes.size / 2)) }
        val dir = tempDir()
        File(dir, "library.bin").writeBytes(bytes.copyOf(bytes.size / 2))
        assertEquals(LibraryCache(), LibraryCacheStore(dir).load())
    }
}
