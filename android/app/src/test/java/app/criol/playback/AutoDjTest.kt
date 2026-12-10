package app.criol.playback

import app.criol.data.Library
import app.criol.data.Song
import app.criol.data.UserData
import app.criol.insights.ListenEntry
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.io.File
import kotlin.random.Random

class AutoDjTest {
    private var n = 0

    private fun song(artist: String, album: String, genre: String, year: Int = 2000): Song {
        n++
        return Song(
            id = "s$n", uri = "content://x/$n", rootUri = "r", title = "Faixa $n", artist = artist,
            albumArtist = artist, album = album, albumId = "$artist|$album", genre = genre, year = year,
            track = n, disc = 1, durationMs = 180_000, folder = "Music/$artist/$album", fileName = "$n.mp3",
            size = 1, lastModified = 1, dateAdded = 1, mime = "audio/mpeg", bitrate = 320_000,
        )
    }

    private fun dj(library: Library, queue: List<Song>, seed: Int) = AutoDj(library, UserData(), emptyList(), queue, random = Random(seed))

    private val songs = buildList {
        repeat(4) { add(song("Cartola", "Verde", "Samba", 1976)) }
        repeat(4) { add(song("Clara Nunes", "Alvorecer", "Samba", 1974)) }
        repeat(4) { add(song("Paulinho da Viola", "Nervos", "Samba; MPB", 1973)) }
        repeat(4) { add(song("Metallica", "Black", "Metal", 1991)) }
        repeat(4) { add(song("Slayer", "Reign", "Metal", 1986)) }
    }
    private val lib = Library.build(songs, emptyMap(), File("art"))

    @Test
    fun similarSongsPreferSameGenreAndAvoidQueue() {
        val current = songs.first()
        val queue = setOf(current.id, songs[1].id)
        val opt = AutoDj.Options(count = 5, onlySimilar = true)
        repeat(20) { seed ->
            val picked = dj(lib, songs.filter { it.id in queue }, seed).pickSongs(opt)
            assertEquals(5, picked.size)
            assertTrue(picked.all { it.genre.contains("Samba") })
            assertTrue(picked.none { it.id in queue })
            assertEquals(picked.size, picked.map { it.id }.distinct().size)
            // No máximo 2 por álbum para variar.
            assertTrue(picked.groupBy { it.albumId }.values.all { it.size <= 2 })
        }
    }

    @Test
    fun fillsWhenThereIsNothingSimilarLeft() {
        val current = songs.first()
        val queue = songs.filter { it.genre.contains("Samba") }.map { it.id }.toSet()
        val picked = dj(lib, songs.filter { it.id in queue }, 1).pickSongs(AutoDj.Options(count = 3))
        assertEquals(3, picked.size)
        assertTrue(picked.all { it.genre == "Metal" })
    }

    @Test
    fun albumsModePicksSimilarAlbumsNotInQueue() {
        val current = songs.first()
        val opt = AutoDj.Options(mode = AutoDj.MODE_ALBUMS, count = 2, onlySimilar = true)
        val picked = dj(lib, listOf(current), 3).pickAlbums(opt)
        assertEquals(2, picked.size)
        assertTrue(picked.all { a -> a.genres.contains("Samba") })
        assertFalse(picked.any { it.id == current.albumId })
    }

    @Test
    fun largeCountsUpTo150() {
        // Biblioteca grande: 60 álbuns de 5 músicas, metade samba e metade metal.
        val big = (1..60).flatMap { a ->
            val genre = if (a % 2 == 0) "Samba" else "Metal"
            List(5) { song("Artista $a", "Álbum $a", genre, 1970 + a) }
        }
        val bigLib = Library.build(big, emptyMap(), File("art"))
        val current = big.first()

        val picked = dj(bigLib, listOf(current), 5).pickSongs(AutoDj.Options(count = 150))
        assertEquals(150, picked.size)
        assertEquals(150, picked.map { it.id }.distinct().size)
        assertTrue(picked.none { it.id == current.id })

        // Acima do limite fica em 150; álbuns ficam em 20.
        val capped = dj(bigLib, listOf(current), 6).pickSongs(AutoDj.Options(count = 500))
        assertEquals(AutoDj.MAX_SONGS, capped.size)
        val albums = dj(bigLib, listOf(current), 7)
            .pickAlbums(AutoDj.Options(mode = AutoDj.MODE_ALBUMS, count = 150))
        assertEquals(AutoDj.MAX_ALBUMS, albums.size)
    }

    @Test
    fun randomStrategyAndEmptyLibrary() {
        val current = songs.first()
        val picked = dj(lib, listOf(current), 7)
            .pickSongs(AutoDj.Options(strategy = AutoDj.STRATEGY_RANDOM, count = 4))
        assertEquals(4, picked.size)
        assertTrue(dj(lib, songs, 8).pickSongs(AutoDj.Options()).isEmpty())
    }

    // ------------------------------------------------------------------
    // Gêneros escritos de jeitos diferentes e músicas sem gênero, como numa biblioteca real.

    private val hipHop = setOf("Yeat", "Don Toliver", "Travis Scott", "Future", "Playboi Carti", "Lil Uzi Vert", "Ken Carson", "Gunna")
    private val mixed = listOf(
        Triple("Yeat", "Trap", 2023), Triple("Don Toliver", "", 2023), Triple("Travis Scott", "Hip-Hop", 2021),
        Triple("Future", "Rap", 2022), Triple("Playboi Carti", "Hip Hop/Rap", 2020), Triple("Lil Uzi Vert", "Trap", 2020),
        Triple("Ken Carson", "Rage Rap", 2023), Triple("Gunna", "Trap", 2022), Triple("Grupo Revelação", "Pagode", 2005),
        Triple("Phil Collins", "Pop Rock", 1985), Triple("The Waterboys", "Folk Rock", 1985), Triple("Al Green", "Soul", 1972),
        Triple("Slayer", "Thrash Metal", 1986), Triple("Cartola", "Samba", 1976), Triple("Bach", "Classical", 0),
        Triple("Metallica", "Metal", 1991),
    ).flatMap { (artist, genre, year) ->
        // Don Toliver só tem gênero numa das faixas.
        List(6) { i -> song(artist, "Álbum ${i % 3}", if (artist == "Don Toliver" && i == 0) "Hip-Hop" else genre, year) }
    }
    private val mixedLib = Library.build(mixed, emptyMap(), File("art"))
    private fun by(artist: String, i: Int = 0) = mixed.filter { it.artist == artist }[i]

    private fun listen(s: Song, playedAt: Long, counted: Boolean = true) = ListenEntry(
        id = "${s.id}@$playedAt", songId = s.id, title = s.title, artist = s.artist, artists = s.artists,
        genres = Library.splitGenres(s.genre), listenedMs = if (counted) 180_000 else 12_000, playedAt = playedAt, counted = counted,
    )

    @Test
    fun genreKinship() {
        assertTrue(Similarity.genreKinship("Hip-Hop", "hip hop") > 0)
        assertTrue(Similarity.genreKinship("Rap", "Trap") > 0)
        assertTrue(Similarity.genreKinship("Pagode", "Samba") > 0)
        assertEquals(0.0, Similarity.genreKinship("Trap", "Pagode"), 0.0)
        assertEquals(0.0, Similarity.genreKinship("Dubstep", "Dub"), 0.0)
    }

    @Test
    fun staysInStyleForManyRoundsAndSpacesArtists() {
        repeat(10) { seed ->
            val queue = arrayListOf(by("Yeat"), by("Don Toliver", 1))
            val auto = HashSet<String>()
            repeat(7) { round ->
                val picked = AutoDj(mixedLib, UserData(), emptyList(), queue, auto, Random(seed * 100 + round)).pickSongs(AutoDj.Options(count = 5))
                assertEquals(5, picked.size)
                queue += picked
                auto += picked.map { it.id }
            }
            assertTrue(queue.all { it.artist in hipHop })
            queue.forEachIndexed { i, s ->
                if (i > 0) assertTrue(s.artist != queue[i - 1].artist)
                assertTrue(queue.subList((i - 9).coerceAtLeast(0), i).count { it.artist == s.artist } < 2)
            }
        }
    }

    @Test
    fun chosenSongsWeighMoreThanAutoDjOnes() {
        val queue = listOf(by("Yeat"), by("Cartola"), by("Slayer"))
        val seeds = AutoDj(mixedLib, UserData(), emptyList(), queue, setOf(queue[1].id, queue[2].id)).seeds()
        assertEquals(listOf("Yeat" to 1.0, "Slayer" to 0.3, "Cartola" to 0.2), seeds.map { it.first.artist to it.second })
    }

    @Test
    fun fillsWithWhatYouHearAtThisHour() {
        val now = 1_800_000_000_000L
        val history = (0 until 24).map { i -> listen(by(if (i % 2 == 1) "Cartola" else "Grupo Revelação", i % 6), now - (i + 1) * 86_400_000L) }
        repeat(20) { seed ->
            val picked = AutoDj(mixedLib, UserData(), history, listOf(by("Bach")), emptySet(), Random(seed), now).pickSongs(AutoDj.Options(count = 3))
            assertTrue(picked.drop(1).all { it.artist in setOf("Bach", "Cartola", "Grupo Revelação") })
        }
    }

    @Test
    fun oneMixedSessionDoesNotLinkUnrelatedGenres() {
        val now = 1_800_000_000_000L
        val history = listOf(
            listen(by("Yeat"), now - 90_000_000), listen(by("Phil Collins"), now - 89_800_000),
            listen(by("Slayer"), now - 89_700_000, counted = false),
        )
        repeat(20) { seed ->
            val picked = AutoDj(mixedLib, UserData(), history, listOf(by("Yeat")), emptySet(), Random(seed), now).pickSongs(AutoDj.Options(count = 10))
            assertTrue(picked.all { it.artist in hipHop })
        }
    }
}
