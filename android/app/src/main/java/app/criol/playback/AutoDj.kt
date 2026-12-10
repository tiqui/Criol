package app.criol.playback

import app.criol.data.Album
import app.criol.data.Library
import app.criol.data.Song
import app.criol.data.UserData
import app.criol.data.normalizeForSearch
import app.criol.insights.ListenEntry
import app.criol.insights.Mood
import app.criol.insights.MoodScorer
import app.criol.insights.zoned
import kotlin.math.max
import kotlin.math.pow
import kotlin.random.Random

/**
 * Auto DJ: quando a fila está acabando, escolhe mais músicas ou álbuns.
 *
 * "Parecidas": compara com as últimas músicas que você pôs na fila (as que o próprio Auto DJ
 * escolheu contam bem menos, para ele não se afastar do que você pediu), usando gênero, artistas
 * que você ouve juntos, músicas tocadas na mesma sessão e época. Quando faltam parecidas,
 * completa com o que combina com você neste horário. O mesmo artista não toca duas vezes seguidas
 * nem mais de 2 vezes a cada 10 músicas.
 * "Aleatória": qualquer música/álbum da biblioteca.
 *
 * A versão desktop/web usa a mesma conta (desktop/src/renderer/player/auto-dj.ts).
 *
 * @param queue a fila inteira, na ordem de tocar.
 * @param autoIds músicas da fila que entraram pelo Auto DJ.
 */
class AutoDj(
    private val library: Library,
    private val userData: UserData,
    history: List<ListenEntry>,
    private val queue: List<Song>,
    private val autoIds: Set<String> = emptySet(),
    private val random: Random = Random.Default,
    private val now: Long = System.currentTimeMillis(),
) {
    data class Options(
        val mode: String = MODE_SONGS,
        val strategy: String = STRATEGY_SIMILAR,
        val count: Int = 5,
        val allowDuplicates: Boolean = false,
        val onlySimilar: Boolean = false,
    )

    private val history = history.sortedBy { it.playedAt }

    fun pickSongs(opt: Options): List<Song> {
        val count = opt.count.coerceIn(1, MAX_SONGS)
        val last = queue.lastOrNull() ?: return emptyList()
        val queueIds = queue.mapTo(HashSet()) { it.id }
        val available = library.songs.filter { it.id != last.id && (opt.allowDuplicates || it.id !in queueIds) }
        if (available.isEmpty()) return emptyList()
        if (opt.strategy == STRATEGY_RANDOM) return available.shuffled(random).take(count)

        val tiers = rank(available, similarityScorer(), moodFit())
        val artists = queue.takeLast(ARTIST_WINDOW - 1).mapTo(ArrayList()) { Similarity.mainArtist(it) }
        val titles = (if (opt.allowDuplicates) queue.takeLast(ARTIST_WINDOW) else queue).mapTo(HashSet()) { SongRadio.titleKey(it) }
        val perAlbum = HashMap<String, Int>()
        val albumCap = max(2, count / 10)
        val picked = ArrayList<Song>(count)
        val taken = HashSet<String>()

        fun notInARow(s: Song) = Similarity.mainArtist(s).let { Similarity.isPlaceholder(it) || it != artists.lastOrNull() }
        fun spaced(s: Song): Boolean {
            val artist = Similarity.mainArtist(s)
            return notInARow(s) &&
                (Similarity.isPlaceholder(artist) || artists.takeLast(ARTIST_WINDOW - 1).count { it == artist } < MAX_IN_WINDOW) &&
                (perAlbum[s.albumId] ?: 0) < albumCap
        }
        fun find(from: List<List<Song>>, allowed: (Song) -> Boolean): Song? = from.firstNotNullOfOrNull { tier ->
            tier.firstOrNull { it.id !in taken && SongRadio.titleKey(it) !in titles && allowed(it) }
        }
        fun fill(from: List<List<Song>>) {
            while (picked.size < count) {
                // Só afrouxa o espaço entre artistas se não houver outra opção.
                val s = find(from, ::spaced) ?: find(from, ::notInARow) ?: find(from) { true } ?: break
                picked += s
                taken += s.id
                titles += SongRadio.titleKey(s)
                artists += Similarity.mainArtist(s)
                perAlbum[s.albumId] = (perAlbum[s.albumId] ?: 0) + 1
            }
        }
        if (opt.onlySimilar) fill(tiers.take(1))
        if (picked.isEmpty() || !opt.onlySimilar) fill(tiers)
        return picked
    }

    fun pickAlbums(opt: Options): List<Album> {
        val count = opt.count.coerceIn(1, MAX_ALBUMS)
        val last = queue.lastOrNull() ?: return emptyList()
        val queueAlbums = queue.mapTo(HashSet()) { it.albumId }
        val available = library.albums.filter {
            it.id != last.albumId && it.songs.isNotEmpty() && (opt.allowDuplicates || it.id !in queueAlbums)
        }
        if (available.isEmpty()) return emptyList()
        if (opt.strategy == STRATEGY_RANDOM) return available.shuffled(random).take(count)

        val similarity = similarityScorer()
        val fit = moodFit()
        val tiers = rank(
            available,
            { a ->
                val value = a.songs.sumOf(similarity) / a.songs.size
                if (value >= MIN_SIMILAR) value + (if (a.id in userData.favoriteAlbums) 1.0 else 0.0) else 0.0
            },
            { a -> a.songs.sumOf(fit) / a.songs.size },
        )
        val pool = (if (opt.onlySimilar && tiers[0].isNotEmpty()) tiers[0] else tiers.flatten()).toMutableList()
        fun artistOf(a: Album) = a.artistNames.firstOrNull().orEmpty().normalizeForSearch()
        val picked = ArrayList<Album>(count)
        var previous = (last.albumArtists.firstOrNull() ?: last.artist).normalizeForSearch()
        while (picked.size < count && pool.isNotEmpty()) {
            val album = pool.removeAt(pool.indexOfFirst { artistOf(it) != previous }.coerceAtLeast(0))
            picked += album
            previous = artistOf(album)
        }
        return picked
    }

    // ------------------------------------------------------------------

    /** Músicas de referência, com peso: as últimas que você escolheu e, fracas, as do Auto DJ. */
    internal fun seeds(): List<Pair<Song, Double>> {
        val (auto, chosen) = queue.partition { it.id in autoIds }
        return chosen.takeLast(CHOSEN_WEIGHTS.size).reversed().zip(CHOSEN_WEIGHTS) +
            auto.takeLast(AUTO_WEIGHTS.size).reversed().zip(AUTO_WEIGHTS)
    }

    /** Nota de semelhança com as referências (0 = nada a ver). */
    private fun similarityScorer(): (Song) -> Double {
        val seeds = seeds()
        // Puladas não dizem que duas músicas combinam.
        val heard = history.filter { it.counted }
        val genresOf = Similarity.genreLookup(library, heard)
        val strongest = seeds.maxOf { it.second }
        val strong = seeds.filter { it.second >= strongest / 2 }.map { it.first }
        val seedArtists = strong.flatMapTo(HashSet()) { Similarity.namesOf(it) }
        val related = Similarity.relations(library, heard, strong.mapTo(HashSet()) { it.id }, seedArtists)
        val topArtist = max(TOGETHER_EVIDENCE, related.artists.values.maxOrNull() ?: 0.0)
        val topSong = max(TOGETHER_EVIDENCE, related.songs.values.maxOrNull() ?: 0.0)

        val seedGenres = seeds.map { (s, w) -> genresOf(s) to w / strongest }.filter { it.first.isNotEmpty() }
        val totalWeight = seedGenres.sumOf { it.second }
        val genreCache = HashMap<List<String>, Double>()
        fun genreScore(genres: List<String>): Double = genreCache.getOrPut(genres) {
            if (genres.isEmpty() || totalWeight <= 0) return@getOrPut 0.0
            var best = 0.0
            var sum = 0.0
            for ((wanted, w) in seedGenres) {
                val matches = wanted.map { g -> genres.maxOf { Similarity.genreKinship(g, it) } }
                val match = 0.7 * matches.max() + 0.3 * matches.average()
                best = max(best, match * w)
                sum += match * w
            }
            0.5 * best + 0.5 * sum / totalWeight
        }

        return scorer@{ s ->
            val genres = genresOf(s)
            val genre = genreScore(genres)
            val names = Similarity.namesOf(s)
            // Gêneros conhecidos e sem parentesco: ter tocado na mesma sessão vale bem menos.
            val clash = if (genres.isNotEmpty() && totalWeight > 0 && genre <= 0) 0.4 else 1.0
            val relatedArtist = (names.maxOfOrNull { related.artists[it] ?: 0.0 } ?: 0.0) / topArtist
            val heardTogether = (related.songs[s.id] ?: 0.0) / topSong
            var value = 4.0 * genre +
                (if (names.any { it in seedArtists }) 3.0 else 0.0) +
                clash * (2.5 * relatedArtist + 4.5 * heardTogether)
            if (value < MIN_SIMILAR) return@scorer 0.0
            val gap = strong.minOf { Similarity.yearGap(it, s) }
            value += when {
                gap <= 3 -> 1.2
                gap <= 8 -> 0.6
                else -> 0.0
            }
            if (s.id in userData.favoriteSongs) value += 0.6
            value += (userData.ratings[s.id] ?: 0) * 0.25
            value * recentFactor(s)
        }
    }

    /** Evita repetir o que tocou nas últimas 2 horas. */
    private fun recentFactor(s: Song): Double {
        val last = userData.lastPlayed[s.id]
        return if (last != null && now - last < RECENT_MS) 0.25 else 1.0
    }

    /** Quanto cada música combina com você neste horário (a mesma conta da daylist). */
    private fun moodFit(): (Song) -> Double {
        val hours = listOf(zoned(now).hour)
        val all = Mood.profile(history, null, now)
        val general = if (all.isEmpty) Mood.fromPlayCounts(library.songs, userData.playCounts) else all
        val scorer = MoodScorer(Mood.profile(history, hours, now), general, hours)
        return { s -> scorer.fit(s) * recentFactor(s) }
    }

    /** Ordem de preferência: parecidas, as que combinam com o horário e, por fim, o resto. */
    private fun <T> rank(items: List<T>, similarity: (T) -> Double, fit: (T) -> Double): List<List<T>> {
        val similar = ArrayList<Pair<T, Double>>()
        val mood = ArrayList<Pair<T, Double>>()
        val rest = ArrayList<Pair<T, Double>>()
        for (item in items) {
            val score = similarity(item)
            if (score > 0) {
                similar += item to score.pow(2)
                continue
            }
            val f = fit(item)
            if (f >= MIN_FIT) mood += item to f.pow(4) else rest += item to f
        }
        return listOf(
            Similarity.weightedOrder(similar, random),
            Similarity.weightedOrder(mood, random),
            rest.sortedByDescending { it.second }.map { it.first },
        )
    }

    companion object {
        const val MODE_SONGS = "songs"
        const val MODE_ALBUMS = "albums"
        const val STRATEGY_SIMILAR = "similar"
        const val STRATEGY_RANDOM = "random"

        /** Máximo de músicas por vez no modo músicas. */
        const val MAX_SONGS = 150

        /** Máximo de álbuns por vez (álbuns inteiros viram muitas músicas). */
        const val MAX_ALBUMS = 20

        /** Ligação mínima (sem contar época, favoritos e notas) para ser considerada parecida. */
        private const val MIN_SIMILAR = 1.6

        /** Encaixe mínimo com o horário para completar a fila. */
        private const val MIN_FIT = 0.5
        private const val ARTIST_WINDOW = 10
        private const val MAX_IN_WINDOW = 2

        /** Vezes ouvidas juntas para confiar totalmente na ligação. */
        private const val TOGETHER_EVIDENCE = 3.0
        private const val RECENT_MS = 2 * 60 * 60 * 1000L
        private val CHOSEN_WEIGHTS = listOf(1.0, 0.85, 0.7, 0.55, 0.4)
        private val AUTO_WEIGHTS = listOf(0.3, 0.2)
    }
}
