package app.criol.insights

import app.criol.data.LibraryRepository
import app.criol.data.Song
import app.criol.data.normalizeForSearch
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.longOrNull
import kotlinx.serialization.json.put
import kotlinx.serialization.json.putJsonArray
import kotlinx.serialization.json.putJsonObject
import kotlin.math.abs

/**
 * Backup do perfil: nome, bio, foto, cor, conquista fixada, resumos mensais e histórico de
 * escuta, num arquivo JSON que o Android e o desktop/web leem e escrevem igual
 * (desktop/src/renderer/insights/profile-backup.ts).
 *
 * Importar nunca apaga nada: compara o arquivo com o que já existe e só acrescenta.
 */
object ProfileBackup {
    const val FORMAT = "criol-profile"
    const val VERSION = 1

    /** Duas escutas da mesma música com até 90 s de diferença são a mesma escuta. */
    const val SAME_LISTEN_MS = 90_000L

    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true; explicitNulls = false }

    /** Perfil como vai no arquivo (foto em data URL, cor em #rrggbb). */
    data class BackupProfile(
        val displayName: String = "",
        val bio: String = "",
        val accent: Int? = null,
        val avatarJpeg: ByteArray? = null,
        val createdAt: Long? = null,
        val pinnedBadge: String? = null,
        /** Banner do perfil (JPEG ou GIF). */
        val banner: ByteArray? = null,
    )

    data class Parsed(
        val profile: BackupProfile?,
        val recaps: List<MonthlyRecap>,
        val seenRecaps: List<String>,
        val history: List<ListenEntry>,
    )

    /** Arquivo com tudo do perfil, para guardar ou levar para outro aparelho. */
    suspend fun export(listening: ListeningStore, profile: ProfileStore): String = withContext(Dispatchers.Default) {
        listening.loaded.first { it }
        encode(profile.value, profile.avatarJpeg(), listening.entries.value, banner = profile.bannerBytes())
    }

    /** Junta um backup (ou histórico antigo) ao que já existe, sem apagar nada. */
    suspend fun import(raw: String, listening: ListeningStore, profile: ProfileStore, library: LibraryRepository): Summary {
        val parsed = withContext(Dispatchers.Default) { parse(raw) }
        listening.loaded.first { it }
        library.loaded.first { it }
        val history = listening.merge(withContext(Dispatchers.Default) { relink(parsed.history, library.current.songs) })
        val merge = mergeProfile(profile.value, profile.avatarPath() != null, parsed.profile, parsed.seenRecaps, profile.bannerPath() != null)
        val touched = (history.fresh + history.updated).mapTo(HashSet()) { monthKey(it.playedAt) }
        val (recaps, recapChanges) = withContext(Dispatchers.Default) {
            mergeRecaps(merge.profile.recaps, parsed.recaps, listening.entries.value, touched)
        }
        profile.replace(merge.profile.copy(recaps = recaps))
        merge.avatarJpeg?.let { profile.setAvatarJpeg(it) }
        merge.banner?.let { profile.setBannerBytes(it) }
        return Summary(history.fresh.size, history.updated.size, merge.filled, recapChanges, parsed.history.size)
    }

    // ------------------------------------------------------------------
    // Arquivo
    // ------------------------------------------------------------------

    fun encode(
        profile: Profile,
        avatarJpeg: ByteArray?,
        history: List<ListenEntry>,
        now: Long = System.currentTimeMillis(),
        banner: ByteArray? = null,
    ): String {
        val root = buildJsonObject {
            put("format", FORMAT)
            put("version", VERSION)
            put("exportedAt", now)
            put("app", "android")
            putJsonObject("profile") {
                put("displayName", profile.displayName)
                put("bio", profile.bio)
                put("accent", "#%06x".format(profile.accent and 0xFFFFFF))
                avatarJpeg?.let { put("avatar", dataUrl(it)) }
                banner?.let { put("banner", dataUrl(it)) }
                put("createdAt", profile.createdAt)
                profile.pinnedBadge?.let { put("pinnedBadge", it) }
            }
            putJsonArray("recaps") {
                profile.recaps.values.sortedBy { it.month }.forEach { add(recapToJson(it)) }
            }
            putJsonArray("seenRecaps") { profile.seenRecaps.sorted().forEach { add(JsonPrimitive(it)) } }
            put("history", json.encodeToJsonElement(kotlinx.serialization.builtins.ListSerializer(ListenEntry.serializer()), history))
        }
        return root.toString()
    }

    /** Lê um backup do Criol (Android ou desktop/web) ou um histórico antigo (só a lista de escutas). */
    fun parse(raw: String): Parsed {
        val root = json.parseToJsonElement(raw)
        if (root is JsonArray) return Parsed(null, emptyList(), emptyList(), root.mapNotNull { parseEntry(it) })
        val obj = root.jsonObject
        require(obj.str("format") == FORMAT) { "Não é um backup do Criol" }
        val profile = (obj["profile"] as? JsonObject)?.let { p ->
            BackupProfile(
                displayName = p.str("displayName").orEmpty(),
                bio = p.str("bio").orEmpty(),
                accent = p.str("accent")?.let(::parseHex),
                avatarJpeg = p.str("avatar")?.let(::decodeDataUrl),
                banner = p.str("banner")?.takeIf { it.startsWith("data:image/") }?.let(::decodeDataUrl),
                createdAt = p.long("createdAt"),
                pinnedBadge = p.str("pinnedBadge"),
            )
        }
        val recaps = (obj["recaps"] as? JsonArray).orEmpty().mapNotNull { parseRecap(it) }
        val seen = (obj["seenRecaps"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull }
        val history = (obj["history"] as? JsonArray).orEmpty().mapNotNull { parseEntry(it) }
        return Parsed(profile, recaps, seen, history)
    }

    private fun JsonObject.str(key: String) = (this[key] as? JsonPrimitive)?.takeIf { it.isString }?.content
    private fun JsonObject.long(key: String) = (this[key] as? JsonPrimitive)?.longOrNull

    private fun parseHex(value: String): Int? =
        value.removePrefix("#").takeIf { it.length == 6 }?.toLongOrNull(16)?.let { (0xFF000000 or it).toInt() }

    /** "GIF8" no começo = GIF; o resto o app guarda como JPEG. */
    fun isGif(bytes: ByteArray): Boolean = app.criol.data.ImageFiles.isGif(bytes)

    private fun dataUrl(bytes: ByteArray): String =
        "data:image/${if (isGif(bytes)) "gif" else "jpeg"};base64," + java.util.Base64.getEncoder().encodeToString(bytes)

    private fun decodeDataUrl(value: String): ByteArray? = runCatching {
        java.util.Base64.getDecoder().decode(value.substringAfter("base64,", ""))
    }.getOrNull()?.takeIf { it.isNotEmpty() }

    /** Escuta de qualquer versão: no desktop "artists" é uma lista de {id, name}. */
    private fun parseEntry(element: JsonElement): ListenEntry? {
        val o = element as? JsonObject ?: return null
        val id = o.str("id")?.takeIf { it.isNotBlank() } ?: return null
        val songId = o.str("songId")?.takeIf { it.isNotBlank() } ?: return null
        val playedAt = o.long("playedAt")?.takeIf { it > 0 } ?: return null
        val artists = (o["artists"] as? JsonArray).orEmpty().mapNotNull { a ->
            when (a) {
                is JsonPrimitive -> a.contentOrNull
                is JsonObject -> a.str("name")
                else -> null
            }
        }
        return ListenEntry(
            id = id,
            songId = songId,
            title = o.str("title").orEmpty(),
            artist = o.str("artist") ?: artists.firstOrNull().orEmpty(),
            artists = artists,
            album = o.str("album").orEmpty(),
            albumId = o.str("albumId").orEmpty(),
            genres = (o["genres"] as? JsonArray).orEmpty().mapNotNull { (it as? JsonPrimitive)?.contentOrNull },
            durationMs = o.long("durationMs") ?: 0,
            listenedMs = o.long("listenedMs") ?: 0,
            playedAt = playedAt,
            counted = (o["counted"] as? JsonPrimitive)?.booleanOrNull ?: false,
        )
    }

    /** O desktop guarda o período como "morning"; aqui é MORNING. */
    private fun parseRecap(element: JsonElement): MonthlyRecap? = runCatching {
        val o = element.jsonObject
        val daypart = o.str("favoriteDaypart")?.uppercase()
        val fixed = JsonObject(o + ("favoriteDaypart" to (daypart?.let { JsonPrimitive(it) } ?: kotlinx.serialization.json.JsonNull)))
        json.decodeFromJsonElement(MonthlyRecap.serializer(), fixed)
    }.getOrNull()

    private fun recapToJson(recap: MonthlyRecap): JsonElement {
        val o = json.encodeToJsonElement(MonthlyRecap.serializer(), recap).jsonObject
        val daypart = recap.favoriteDaypart?.name?.lowercase()
        return JsonObject(o + ("favoriteDaypart" to (daypart?.let { JsonPrimitive(it) } ?: kotlinx.serialization.json.JsonNull)))
    }

    // ------------------------------------------------------------------
    // Juntar
    // ------------------------------------------------------------------

    /** Diferença de duração aceita entre o arquivo do celular e o do servidor de música. */
    private const val SAME_SONG_MS = 5_000L

    /**
     * Escutas feitas na web têm o código que a música tem no servidor (Navidrome/Jellyfin), que
     * não existe aqui. Liga cada uma à mesma música deste aparelho (título e artista, e o mesmo
     * álbum ou a mesma duração), para ela ter capa, tocar e somar com as escutas daqui. As que
     * não estão no aparelho ficam como vieram e continuam contando no perfil.
     */
    fun relink(entries: List<ListenEntry>, songs: List<Song>): List<ListenEntry> {
        fun key(title: String, artist: String) = "${title.normalizeForSearch().trim()}|${artist.normalizeForSearch().trim()}"
        val ids = songs.mapTo(HashSet()) { it.id }
        val byKey = songs.groupBy { key(it.title, it.artists.firstOrNull() ?: it.artist) }
        return entries.map { e ->
            if (e.songId in ids) return@map e
            val same = byKey[key(e.title, e.artists.firstOrNull() ?: e.artist)] ?: return@map e
            val album = e.album.normalizeForSearch().trim()
            val song = same.firstOrNull { it.album.normalizeForSearch().trim() == album }
                ?: same.minBy { abs(it.durationMs - e.durationMs) }.takeIf { abs(it.durationMs - e.durationMs) <= SAME_SONG_MS }
                ?: return@map e
            e.copy(songId = song.id, albumId = song.albumId)
        }
    }

    data class HistoryMerge(
        /** Escutas que não existiam. */
        val fresh: List<ListenEntry>,
        /** Escutas que já existiam e ganharam informação (mais tempo ouvido, gênero, álbum...). */
        val updated: List<ListenEntry>,
    )

    private fun listenKey(e: ListenEntry) = "${e.title.normalizeForSearch()}|${e.artist.normalizeForSearch()}"

    /**
     * Compara o histórico do arquivo com o atual. Uma escuta é a mesma quando tem o mesmo id ou
     * quando é a mesma música (título + artista) tocada com até 90 s de diferença: aí ela é
     * completada com o que faltava, em vez de entrar duplicada.
     */
    fun mergeHistory(existing: List<ListenEntry>, incoming: List<ListenEntry>): HistoryMerge {
        val current = LinkedHashMap<String, ListenEntry>()
        val byKey = HashMap<String, MutableList<String>>()
        fun index(e: ListenEntry) {
            current[e.id] = e
            byKey.getOrPut(listenKey(e)) { mutableListOf() } += e.id
        }
        existing.forEach(::index)
        val existingIds = existing.mapTo(HashSet()) { it.id }
        val freshIds = LinkedHashSet<String>()
        val updatedIds = LinkedHashSet<String>()

        for (inc in incoming.sortedBy { it.playedAt }) {
            val matchId = inc.id.takeIf { it in current }
                ?: byKey[listenKey(inc)]?.firstOrNull { abs(current.getValue(it).playedAt - inc.playedAt) <= SAME_LISTEN_MS }
            if (matchId == null) {
                index(inc)
                freshIds += inc.id
                continue
            }
            val old = current.getValue(matchId)
            val merged = complete(old, inc)
            if (merged != old) {
                current[matchId] = merged
                if (matchId in existingIds) updatedIds += matchId
            }
        }
        return HistoryMerge(freshIds.map { current.getValue(it) }, updatedIds.map { current.getValue(it) })
    }

    /** A mesma escuta com o que cada lado tem a mais. */
    private fun complete(a: ListenEntry, b: ListenEntry) = a.copy(
        listenedMs = maxOf(a.listenedMs, b.listenedMs),
        counted = a.counted || b.counted,
        durationMs = if (a.durationMs > 0) a.durationMs else b.durationMs,
        album = a.album.ifEmpty { b.album },
        albumId = a.albumId.ifEmpty { b.albumId },
        artists = a.artists.ifEmpty { b.artists },
        genres = a.genres.ifEmpty { b.genres },
    )

    data class ProfileMerge(
        val profile: Profile,
        /** Foto do arquivo, quando o perfil daqui não tem foto. */
        val avatarJpeg: ByteArray?,
        /** O que foi acrescentado ("nome", "bio", "foto"...). */
        val filled: List<String>,
        /** Banner do arquivo, quando o perfil daqui não tem banner. */
        val banner: ByteArray? = null,
    )

    /**
     * Junta o perfil do arquivo ao daqui: o que já está preenchido fica; só entra o que estiver
     * vazio. A cor só vem do arquivo quando o perfil daqui ainda está em branco.
     */
    fun mergeProfile(
        local: Profile,
        localHasAvatar: Boolean,
        incoming: BackupProfile?,
        seen: List<String>,
        localHasBanner: Boolean = false,
    ): ProfileMerge {
        var p = local.copy(seenRecaps = local.seenRecaps + seen)
        val filled = ArrayList<String>()
        var avatar: ByteArray? = null
        var banner: ByteArray? = null
        if (incoming != null) {
            val blank = local.displayName.isBlank() && local.bio.isBlank() && !localHasAvatar
            if (local.displayName.isBlank() && incoming.displayName.isNotBlank()) {
                p = p.copy(displayName = incoming.displayName.trim().take(40)); filled += "nome"
            }
            if (local.bio.isBlank() && incoming.bio.isNotBlank()) {
                p = p.copy(bio = incoming.bio.trim().take(160)); filled += "bio"
            }
            if (!localHasAvatar && incoming.avatarJpeg != null) {
                avatar = incoming.avatarJpeg; filled += "foto"
            }
            if (!localHasBanner && incoming.banner != null) {
                banner = incoming.banner; filled += "banner"
            }
            if (blank && incoming.accent != null && incoming.accent != local.accent) {
                p = p.copy(accent = incoming.accent); filled += "cor"
            }
            if (local.pinnedBadge == null && incoming.pinnedBadge != null) {
                p = p.copy(pinnedBadge = incoming.pinnedBadge); filled += "conquista fixada"
            }
            incoming.createdAt?.takeIf { it in 1 until p.createdAt }?.let { p = p.copy(createdAt = it) }
        }
        return ProfileMerge(p, avatar, filled, banner)
    }

    /**
     * Resumos mensais depois de juntar: os meses que só existem no arquivo entram, e os meses
     * fechados que ganharam escutas são recalculados (só troca se o novo tiver pelo menos o
     * mesmo tempo ouvido, para nunca perder informação).
     */
    fun mergeRecaps(
        local: Map<String, MonthlyRecap>,
        incoming: List<MonthlyRecap>,
        allEntries: List<ListenEntry>,
        touchedMonths: Set<String>,
        currentMonth: String = currentMonthKey(),
        now: Long = System.currentTimeMillis(),
    ): Pair<Map<String, MonthlyRecap>, Int> {
        val result = LinkedHashMap(local)
        for (r in incoming) if (r.month < currentMonth && r.month !in result) result[r.month] = r
        for (month in touchedMonths.sorted()) {
            if (month >= currentMonth) continue
            val rebuilt = buildMonthlyRecap(allEntries, month, now)
            val old = result[month]
            if (rebuilt.totalMs > 0 && (old == null || rebuilt.totalMs > old.totalMs)) result[month] = rebuilt
        }
        return result to result.count { (month, recap) -> local[month] != recap }
    }

    data class Summary(
        val newListens: Int,
        val completedListens: Int,
        val profileFields: List<String>,
        val recaps: Int,
        /** Escutas que vieram no arquivo. */
        val total: Int = 0,
    ) {
        /** Texto para o aviso depois de importar. */
        fun describe(): String {
            val parts = ArrayList<String>()
            if (newListens > 0) parts += if (newListens == 1) "1 escuta nova" else "${formatNumber(newListens)} escutas novas"
            if (completedListens > 0) parts += if (completedListens == 1) "1 completada" else "${formatNumber(completedListens)} completadas"
            if (profileFields.isNotEmpty()) {
                val fields = profileFields.joinToString(", ").replace(Regex(", ([^,]*)$"), " e $1")
                parts += "$fields ${if (profileFields.size == 1) "adicionado" else "adicionados"} ao perfil"
            }
            if (recaps > 0) parts += if (recaps == 1) "1 resumo mensal atualizado" else "$recaps resumos mensais atualizados"
            if (parts.isEmpty()) {
                return when (total) {
                    0 -> "Nada novo: o perfil do arquivo já estava aqui"
                    1 -> "Nada novo: a escuta e o perfil do arquivo já estavam aqui"
                    else -> "Nada novo: as ${formatNumber(total)} escutas e o perfil do arquivo já estavam aqui"
                }
            }
            return parts.joinToString("; ").replaceFirstChar { it.uppercase() }
        }
    }

}
