package app.criol.playback

import app.criol.data.Library
import app.criol.data.Song
import app.criol.data.UserData
import app.criol.data.normalizeForSearch
import app.criol.insights.ListenEntry
import kotlin.math.max
import kotlin.math.min
import kotlin.math.pow
import kotlin.random.Random

/**
 * "Rádio da música", no estilo do Spotify: a partir de uma música, monta uma fila de faixas
 * parecidas que nunca acaba (o [PlayerController] pede mais quando está terminando).
 *
 * Sem servidor para pedir recomendações, a semelhança é calculada só com o que existe no
 * aparelho, e vai além do Auto DJ:
 * - gêneros, artista e época da música-semente;
 * - **artistas relacionados**: os que dividem faixas com o artista (participações) e os que você
 *   costuma ouvir na mesma sessão que ele (histórico de escuta);
 * - **ouvidas junto**: músicas que você tocou perto (±45 min) de quando tocou a semente;
 * - favoritos e avaliações; o que tocou nas últimas horas perde peso.
 *
 * Variedade: no máximo 2 por álbum, poucas do mesmo artista, sem versões repetidas da mesma
 * música (ao vivo/remaster) e nunca o mesmo artista duas vezes seguidas. Quando o rádio
 * continua, os gêneros das últimas faixas entram com peso menor, então ele "passeia" devagar,
 * como no Spotify, sem perder a semente de vista.
 */
class SongRadio(
    private val library: Library,
    private val userData: UserData,
    history: List<ListenEntry>,
    private val random: Random = Random.Default,
    private val now: Long = System.currentTimeMillis(),
) {
    private val history = history.sortedBy { it.playedAt }

    /**
     * @param exclude músicas que não podem entrar (a fila atual, por exemplo).
     * @param recent últimas faixas tocadas no rádio, para ele ir mudando aos poucos.
     */
    fun build(seed: Song, size: Int, exclude: Set<String> = emptySet(), recent: List<Song> = emptyList()): List<Song> {
        if (size <= 0) return emptyList()
        val ctx = Profile(seed, recent)
        val excluded = exclude + seed.id
        val candidates = library.songs.filter { it.id !in excluded }
        if (candidates.isEmpty()) return emptyList()

        val scored = candidates.mapNotNull { s -> score(ctx, s).takeIf { it > 0 }?.let { s to it } }
        // Peso elevado: as mais parecidas aparecem bem mais, mas ainda há surpresa.
        val ordered = Similarity.weightedOrder(scored.map { it.first to it.second.pow(1.6) }, random)

        val picked = ArrayList<Song>(size)
        val taken = HashSet<String>()
        val perAlbum = HashMap<String, Int>()
        val perArtist = HashMap<String, Int>()
        val titles = HashSet<String>().apply { add(titleKey(seed)) }
        recent.forEach { titles += titleKey(it) }
        val seedArtistCap = max(3, size / 5)

        fun tryAdd(s: Song, caps: Boolean): Boolean {
            if (s.id in taken) return false
            val tk = titleKey(s)
            if (tk in titles) return false
            val artist = Similarity.mainArtist(s)
            if (caps) {
                if ((perAlbum[s.albumId] ?: 0) >= MAX_PER_ALBUM) return false
                val cap = if (artist in ctx.seedArtists) seedArtistCap else MAX_PER_ARTIST
                if ((perArtist[artist] ?: 0) >= cap) return false
            }
            picked += s
            taken += s.id
            titles += tk
            perAlbum[s.albumId] = (perAlbum[s.albumId] ?: 0) + 1
            perArtist[artist] = (perArtist[artist] ?: 0) + 1
            return true
        }

        for (s in ordered) {
            if (picked.size >= size) break
            tryAdd(s, caps = true)
        }
        // Biblioteca pequena: afrouxa os limites, depois completa com o que estiver mais perto.
        if (picked.size < size) for (s in ordered) {
            if (picked.size >= size) break
            tryAdd(s, caps = false)
        }
        if (picked.size < size) {
            val rest = candidates.filter { it.id !in taken }
                .sortedBy { s -> Similarity.yearGap(seed, s) + random.nextDouble() * 6 }
            for (s in rest) {
                if (picked.size >= size) break
                tryAdd(s, caps = false)
            }
        }
        return spaceArtists(picked, recent.lastOrNull() ?: seed)
    }

    // ------------------------------------------------------------------

    private inner class Profile(val seed: Song, recent: List<Song>) {
        val seedArtists: Set<String> = Similarity.namesOf(seed).toSet()

        /** gênero normalizado -> peso (semente 1.0, faixas recentes 0.35 cada, no máximo 1.0). */
        val genres: Map<String, Double> = buildMap<String, Double> {
            genresOf(seed).forEach { put(it, 1.0) }
            recent.takeLast(5).forEach { r ->
                genresOf(r).forEach { g -> put(g, min(1.0, (get(g) ?: 0.0) + 0.35)) }
            }
        }
        val genreTotal = genres.values.sum().coerceAtLeast(1e-9)
        val year = seed.year

        /** artista normalizado -> 0..1. */
        val related: Map<String, Double>

        /** id da música -> 0..1. */
        val heardTogether: Map<String, Double>

        init {
            val links = Similarity.relations(library, history, setOf(seed.id), seedArtists)
            related = normalize(links.artists)
            heardTogether = normalize(links.songs)
        }
    }

    private fun score(ctx: Profile, s: Song): Double {
        val genres = genresOf(s)
        val genre = genres.sumOf { ctx.genres[it] ?: 0.0 } / ctx.genreTotal
        val names = Similarity.namesOf(s)
        val sameArtist = names.any { it in ctx.seedArtists }
        val related = names.maxOfOrNull { ctx.related[it] ?: 0.0 } ?: 0.0
        val together = ctx.heardTogether[s.id] ?: 0.0

        // Sem nenhuma ligação com a semente não entra (o preenchimento final cuida da falta).
        if (genre <= 0.0 && !sameArtist && related <= 0.0 && together <= 0.0) return 0.0

        var score = 4.0 * min(1.0, genre)
        if (sameArtist) score += 3.0
        score += 2.5 * related
        score += 4.5 * together
        val gap = Similarity.yearGap(ctx.seed, s)
        score += when {
            gap <= 3 -> 1.2
            gap <= 8 -> 0.6
            else -> 0.0
        }
        if (s.id in userData.favoriteSongs) score += 0.6
        score += (userData.ratings[s.id] ?: 0) * 0.25
        // O que tocou há pouco perde espaço, como no Spotify.
        val last = userData.lastPlayed[s.id]
        if (last != null && now - last < RECENT_MS) score *= 0.35
        return score
    }

    /** Reordena para o mesmo artista não tocar duas vezes seguidas (quando der). */
    private fun spaceArtists(songs: List<Song>, previous: Song): List<Song> {
        val pool = songs.toMutableList()
        val out = ArrayList<Song>(songs.size)
        var last = Similarity.mainArtist(previous)
        while (pool.isNotEmpty()) {
            val i = pool.indexOfFirst { Similarity.mainArtist(it) != last }.takeIf { it >= 0 } ?: 0
            val s = pool.removeAt(i)
            out += s
            last = Similarity.mainArtist(s)
        }
        return out
    }

    private fun normalize(map: Map<String, Double>): Map<String, Double> {
        val top = map.values.maxOrNull() ?: return emptyMap()
        if (top <= 0) return emptyMap()
        return map.mapValues { it.value / top }
    }

    private fun genresOf(s: Song) = Library.splitGenres(s.genre).map { it.normalizeForSearch() }.toSet()

    companion object {
        /** Tamanho da fila ao começar o rádio (fora a semente). */
        const val START_SIZE = 50

        /** Quantas entram cada vez que o rádio está acabando. */
        const val REFILL_SIZE = 25

        /** O rádio pede mais quando faltam menos que isso. */
        const val REFILL_AT = 5

        private const val MAX_PER_ALBUM = 2
        private const val MAX_PER_ARTIST = 3
        private const val RECENT_MS = 3 * 60 * 60 * 1000L

        private val versionNoise = Regex("""\s*[(\[][^)\]]*[)\]]\s*|\s+-\s+.*$""")

        /** "Música (Ao Vivo)" e "Música - Remaster 2011" contam como a mesma música. */
        fun titleKey(s: Song): String {
            val base = s.title.replace(versionNoise, " ").normalizeForSearch().trim().ifEmpty { s.title.normalizeForSearch() }
            val artist = (s.artists.firstOrNull() ?: s.artist).normalizeForSearch()
            return "$artist|$base"
        }
    }
}
