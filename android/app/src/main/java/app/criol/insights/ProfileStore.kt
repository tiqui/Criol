package app.criol.insights

import android.content.Context
import android.graphics.Bitmap
import android.graphics.ImageDecoder
import android.net.Uri
import app.criol.data.ImageFiles
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.FlowPreview
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.debounce
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import java.io.File

/** Cores sugeridas para o perfil (ARGB). */
val ProfileAccents: List<Int> = listOf(
    0xFF7C5CFF, 0xFF1DB954, 0xFFFF4FB1, 0xFFFF8A3D, 0xFF2FB8FF, 0xFFFFD23F, 0xFFE2453C, 0xFF14B8A6,
).map { it.toInt() }

@Serializable
data class Profile(
    val displayName: String = "",
    val bio: String = "",
    val accent: Int = ProfileAccents.first(),
    /** Nome do arquivo da foto em filesDir (muda a cada troca para não pegar cache antigo). */
    val avatarFile: String? = null,
    /** Nome do arquivo do banner em filesDir (JPEG ou GIF). */
    val bannerFile: String? = null,
    val createdAt: Long = System.currentTimeMillis(),
    val pinnedBadge: String? = null,
    val recaps: Map<String, MonthlyRecap> = emptyMap(),
    val seenRecaps: Set<String> = emptySet(),
)

const val MAX_AVATAR_GIF = 2 * 1024 * 1024
const val MAX_BANNER_GIF = 4 * 1024 * 1024

/** Perfil do usuário e resumos mensais já gerados. Salvo em `profile.json`. */
@OptIn(FlowPreview::class)
class ProfileStore(private val context: Context, scope: CoroutineScope) {
    private val file = File(context.filesDir, "profile.json")
    private val json = Json { ignoreUnknownKeys = true; encodeDefaults = true }

    private val _profile = MutableStateFlow(load())
    val profile: StateFlow<Profile> = _profile.asStateFlow()
    val value: Profile get() = _profile.value

    init {
        _profile.drop(1).debounce(300).onEach { save(it) }
            .launchIn(CoroutineScope(scope.coroutineContext + Dispatchers.IO))
    }

    private fun load(): Profile = runCatching {
        if (file.exists()) json.decodeFromString<Profile>(file.readText()) else null
    }.getOrNull() ?: Profile().also { save(it) }

    private fun save(p: Profile) {
        runCatching {
            val tmp = File(file.parentFile, file.name + ".tmp")
            tmp.writeText(json.encodeToString(p))
            tmp.renameTo(file) || run { file.delete(); tmp.renameTo(file) }
        }
    }

    fun avatarPath(p: Profile = value): String? =
        p.avatarFile?.let { File(context.filesDir, it) }?.takeIf { it.exists() }?.path

    fun update(displayName: String, bio: String, accent: Int) = _profile.update {
        it.copy(displayName = displayName.trim().take(40), bio = bio.trim().take(160), accent = accent)
    }

    fun togglePinned(badge: String) = _profile.update {
        it.copy(pinnedBadge = if (it.pinnedBadge == badge) null else badge)
    }

    fun saveRecap(recap: MonthlyRecap) = _profile.update { it.copy(recaps = it.recaps + (recap.month to recap)) }

    fun markRecapSeen(month: String) = _profile.update {
        if (month in it.seenRecaps) it else it.copy(seenRecaps = it.seenRecaps + month)
    }

    /**
     * Recorta a imagem no centro, reduz para 512×512 e salva como foto do perfil. GIF é guardado
     * como veio, para continuar animado (até 2 MB).
     */
    suspend fun setAvatar(uri: Uri) = withContext(Dispatchers.IO) {
        if (ImageFiles.isGif(context, uri)) {
            val bytes = ImageFiles.readLimited(context, uri, MAX_AVATAR_GIF)
            return@withContext setAvatarJpeg(bytes)
        }
        val source = ImageDecoder.createSource(context.contentResolver, uri)
        val bitmap = ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            val side = minOf(info.size.width, info.size.height)
            if (side > 1024) {
                val scale = 1024f / side
                decoder.setTargetSize((info.size.width * scale).toInt(), (info.size.height * scale).toInt())
            }
        }
        val side = minOf(bitmap.width, bitmap.height)
        val square = Bitmap.createBitmap(bitmap, (bitmap.width - side) / 2, (bitmap.height - side) / 2, side, side)
        val scaled = Bitmap.createScaledBitmap(square, 512, 512, true)
        val name = "avatar_${System.currentTimeMillis()}.jpg"
        File(context.filesDir, name).outputStream().use { scaled.compress(Bitmap.CompressFormat.JPEG, 90, it) }
        val old = value.avatarFile
        _profile.update { it.copy(avatarFile = name) }
        if (old != null && old != name) File(context.filesDir, old).delete()
    }

    /** Foto atual em JPEG (para o backup), ou null. */
    fun avatarJpeg(): ByteArray? = avatarPath()?.let { runCatching { File(it).readBytes() }.getOrNull() }

    /** Foto vinda de um backup (já recortada em 512×512 por quem exportou) ou GIF escolhido. */
    suspend fun setAvatarJpeg(bytes: ByteArray) = withContext(Dispatchers.IO) {
        val name = "avatar_${System.currentTimeMillis()}.${if (ImageFiles.isGif(bytes)) "gif" else "jpg"}"
        File(context.filesDir, name).writeBytes(bytes)
        val old = value.avatarFile
        _profile.update { it.copy(avatarFile = name) }
        if (old != null && old != name) File(context.filesDir, old).delete()
    }

    /** Troca o perfil inteiro (perfil já juntado com um backup). A foto continua a de [avatarFile]. */
    fun replace(p: Profile) = _profile.update { p.copy(avatarFile = it.avatarFile, bannerFile = it.bannerFile) }

    fun bannerPath(p: Profile = value): String? =
        p.bannerFile?.let { File(context.filesDir, it) }?.takeIf { it.exists() }?.path

    fun bannerBytes(): ByteArray? = bannerPath()?.let { runCatching { File(it).readBytes() }.getOrNull() }

    /** Banner largo (3:1, até 1500 px). GIF é guardado como veio, para continuar animado (até 4 MB). */
    suspend fun setBanner(uri: Uri) = withContext(Dispatchers.IO) {
        if (ImageFiles.isGif(context, uri)) return@withContext setBannerBytes(ImageFiles.readLimited(context, uri, MAX_BANNER_GIF))
        val source = ImageDecoder.createSource(context.contentResolver, uri)
        val bitmap = ImageDecoder.decodeBitmap(source) { decoder, info, _ ->
            decoder.allocator = ImageDecoder.ALLOCATOR_SOFTWARE
            if (info.size.width > 3000) {
                val scale = 3000f / info.size.width
                decoder.setTargetSize(3000, (info.size.height * scale).toInt())
            }
        }
        // Corta no centro para 3:1 e reduz para no máximo 1500×500.
        val h = minOf(bitmap.height, bitmap.width / 3).coerceAtLeast(1)
        val w = minOf(bitmap.width, h * 3)
        val crop = Bitmap.createBitmap(bitmap, (bitmap.width - w) / 2, (bitmap.height - h) / 2, w, h)
        val out = if (w > 1500) Bitmap.createScaledBitmap(crop, 1500, (h * 1500f / w).toInt().coerceAtLeast(1), true) else crop
        val bytes = java.io.ByteArrayOutputStream().also { out.compress(Bitmap.CompressFormat.JPEG, 85, it) }.toByteArray()
        setBannerBytes(bytes)
    }

    suspend fun setBannerBytes(bytes: ByteArray) = withContext(Dispatchers.IO) {
        val name = "banner_${System.currentTimeMillis()}.${if (ImageFiles.isGif(bytes)) "gif" else "jpg"}"
        File(context.filesDir, name).writeBytes(bytes)
        val old = value.bannerFile
        _profile.update { it.copy(bannerFile = name) }
        if (old != null && old != name) File(context.filesDir, old).delete()
    }

    fun removeBanner() {
        val old = value.bannerFile ?: return
        _profile.update { it.copy(bannerFile = null) }
        File(context.filesDir, old).delete()
    }

    fun removeAvatar() {
        val old = value.avatarFile ?: return
        _profile.update { it.copy(avatarFile = null) }
        File(context.filesDir, old).delete()
    }
}
