package app.criol.playback

import app.criol.data.Library
import app.criol.data.Song
import app.criol.data.normalizeForSearch
import app.criol.insights.ListenEntry
import kotlin.math.abs
import kotlin.math.ln
import kotlin.random.Random

/**
 * Peças de semelhança usadas pelo rádio da música e pelo Auto DJ.
 * O desktop/web tem as mesmas em desktop/src/renderer/player/similarity.ts.
 */
object Similarity {
    private const val SESSION_WINDOW_MS = 45 * 60 * 1000L
    private const val KIN = 0.6
    private val nonWord = Regex("[^a-z0-9]+")

    /** Nomes que não são de um artista: não ligam uma música a outra. */
    private val PLACEHOLDERS = setOf(
        "", "artista desconhecido", "desconhecido", "unknown", "unknown artist", "<unknown>", "v/a", "va",
        "various", "various artists", "varios", "varios artistas",
    )

    fun isPlaceholder(artistKey: String) = artistKey in PLACEHOLDERS

    fun mainArtist(s: Song): String = (s.artists.firstOrNull() ?: s.artist).normalizeForSearch()

    fun namesOf(s: Song): List<String> =
        (s.artists + s.albumArtists).map { it.normalizeForSearch() }.filterNot(::isPlaceholder)

    fun yearGap(a: Song, b: Song): Int = if (a.year > 0 && b.year > 0) abs(a.year - b.year) else 99

    /** Sorteio ponderado sem reposição (Efraimidis–Spirakis), devolvendo a ordem toda. */
    fun <T> weightedOrder(items: List<Pair<T, Double>>, random: Random): List<T> =
        items.map { (item, w) -> item to (ln(random.nextDouble().coerceAtLeast(1e-12)) / w) }
            .sortedByDescending { it.second }
            .map { it.first }

    /** Pontos (sem normalizar) por artista e por id de música. */
    class Relations(val artists: Map<String, Double>, val songs: Map<String, Double>)

    /**
     * Ligações com as músicas [seedIds] e os artistas [seedArtists]: quem divide faixas com eles,
     * quem você ouve na mesma sessão e as músicas tocadas perto (±45 min) deles.
     * [history] precisa estar em ordem de horário.
     */
    fun relations(library: Library, history: List<ListenEntry>, seedIds: Set<String>, seedArtists: Set<String>): Relations {
        val artists = HashMap<String, Double>()
        for (s in library.songs) {
            val names = namesOf(s).toSet()
            if (names.none { it in seedArtists }) continue
            for (n in names) if (n !in seedArtists) artists[n] = (artists[n] ?: 0.0) + 1.0
        }
        val songs = HashMap<String, Double>()
        for (anchor in history) {
            val strong = anchor.songId in seedIds
            if (!strong && anchor.artists.none { it.normalizeForSearch() in seedArtists }) continue
            val w = if (strong) 1.0 else 0.4
            for (e in window(history, anchor.playedAt - SESSION_WINDOW_MS, anchor.playedAt + SESSION_WINDOW_MS)) {
                if (e.songId == anchor.songId) continue
                songs[e.songId] = (songs[e.songId] ?: 0.0) + w
                for (n in e.artists) {
                    val k = n.normalizeForSearch()
                    if (k !in seedArtists && !isPlaceholder(k)) artists[k] = (artists[k] ?: 0.0) + 0.5 * w
                }
            }
        }
        return Relations(artists, songs)
    }

    /** Escutas entre [from] e [to] (histórico ordenado por horário). */
    private fun window(history: List<ListenEntry>, from: Long, to: Long): List<ListenEntry> {
        var lo = 0
        var hi = history.size
        while (lo < hi) {
            val mid = (lo + hi) ushr 1
            if (history[mid].playedAt < from) lo = mid + 1 else hi = mid
        }
        var end = lo
        while (end < history.size && history[end].playedAt <= to) end++
        return history.subList(lo, end)
    }

    /** Gêneros aparentados: "Rap", "Trap" e "Hip-Hop" são da mesma família. Palavras inteiras. */
    private val GENRE_FAMILIES = listOf(
        listOf("hip hop", "hiphop", "rap", "trap", "drill", "phonk", "grime", "boom bap", "plugg", "rage"),
        listOf("rock", "grunge", "punk", "emo", "shoegaze"),
        listOf("metal", "thrash", "metalcore", "deathcore", "grindcore", "hardcore"),
        listOf("samba", "pagode", "choro", "partido alto"),
        listOf("mpb", "bossa", "bossa nova", "tropicalia"),
        listOf("soul", "r b", "rnb", "motown", "neo soul"),
        listOf("jazz", "bebop", "swing", "big band"),
        listOf("electronic", "electronica", "eletronica", "eletronic", "house", "techno", "trance", "edm", "dubstep", "drum and bass", "dnb", "dance", "electro"),
        listOf("pop", "k pop", "kpop", "synthpop", "electropop"),
        listOf("sertanejo", "sertaneja", "modao"),
        listOf("forro", "piseiro", "baiao", "xote"),
        listOf("funk carioca", "baile funk", "brazilian funk", "funk brasileiro", "funk ostentacao", "mandelao"),
        listOf("reggae", "ska", "dub", "dancehall"),
        listOf("reggaeton", "salsa", "bachata", "latin", "cumbia"),
        listOf("gospel", "worship", "louvor", "christian"),
        listOf("folk", "singer songwriter", "americana", "country"),
        listOf("classical", "classica", "erudita", "opera", "baroque", "orchestral"),
        listOf("ambient", "lofi", "lo fi", "chillout", "chillhop", "downtempo"),
    )

    private val familyCache = java.util.concurrent.ConcurrentHashMap<String, Set<Int>>()

    private fun familiesOf(genreKey: String): Set<Int> = familyCache.getOrPut(genreKey) {
        val text = " " + genreKey.split(nonWord).filter { it.isNotEmpty() }.joinToString(" ") + " "
        GENRE_FAMILIES.indices.filter { i -> GENRE_FAMILIES[i].any { " $it " in text } }.toSet()
    }

    /** 1 para o mesmo gênero, 0,6 para gêneros da mesma família, 0 para o resto. */
    fun genreKinship(a: String, b: String): Double {
        val ka = a.normalizeForSearch()
        val kb = b.normalizeForSearch()
        if (ka == kb) return 1.0
        val fb = familiesOf(kb)
        return if (familiesOf(ka).any { it in fb }) KIN else 0.0
    }

    /**
     * Gêneros de cada música. Sem gênero no arquivo, usa os mais comuns do artista na biblioteca
     * e, se nenhuma música dele tiver, no histórico.
     */
    fun genreLookup(library: Library, history: List<ListenEntry>): (Song) -> List<String> {
        fun tally(items: Sequence<Pair<String, List<String>>>): Map<String, List<String>> {
            val counts = HashMap<String, LinkedHashMap<String, Int>>()
            for ((artist, genres) in items) {
                if (isPlaceholder(artist) || genres.isEmpty()) continue
                val map = counts.getOrPut(artist) { LinkedHashMap() }
                for (g in genres) map[g] = (map[g] ?: 0) + 1
            }
            return counts.mapValues { (_, map) -> map.entries.sortedByDescending { it.value }.take(3).map { it.key } }
        }
        val fromLibrary = tally(library.songs.asSequence().map { mainArtist(it) to Library.splitGenres(it.genre) })
        val fromHistory = tally(history.asSequence().map { (it.artists.firstOrNull() ?: it.artist).normalizeForSearch() to it.genres })
        return { s ->
            Library.splitGenres(s.genre).ifEmpty { mainArtist(s).let { fromLibrary[it] ?: fromHistory[it] ?: emptyList() } }
        }
    }
}
