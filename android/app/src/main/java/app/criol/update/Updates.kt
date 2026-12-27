package app.criol.update

import android.content.ActivityNotFoundException
import android.content.Context
import android.content.Intent
import android.net.Uri
import android.provider.Settings
import androidx.core.content.FileProvider
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import java.io.File
import java.net.HttpURLConnection
import java.net.URL

/** Uma versão do app Android publicada no GitHub (tag `android-vX.Y`, com o .apk anexado). */
@Serializable
data class Release(
    val version: String,
    val name: String,
    val notes: String,
    val page: String,
    val apkUrl: String?,
    val apkSize: Long = 0,
    val publishedAt: String = "",
)

/**
 * Procura versão nova nas releases do GitHub (as do Android têm tag `android-v…`; as do desktop,
 * `v…`, ficam de fora) e baixa e abre o instalador do Android.
 */
object Updates {
    const val RELEASES_API = "https://api.github.com/repos/tiqui/Criol/releases?per_page=30"
    const val RELEASES_PAGE = "https://github.com/tiqui/Criol/releases"
    private val TAG = Regex("""^android-v(\d+(?:\.\d+){0,2})$""")
    private const val PREFS = "updates"
    private const val CHECK_EVERY_MS = 6 * 60 * 60 * 1000L

    sealed interface Status {
        data object Idle : Status
        data object Checking : Status
        data class Done(val at: Long) : Status
        data class Failed(val message: String) : Status
    }

    sealed interface Download {
        data object None : Download
        data class Running(val progress: Float) : Download
        data class Failed(val message: String) : Download
    }

    private val json = Json { ignoreUnknownKeys = true }
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)

    private val _available = MutableStateFlow<List<Release>>(emptyList())
    /** Versões mais novas que a instalada, da mais nova para a mais velha. */
    val available: StateFlow<List<Release>> = _available.asStateFlow()

    private val _status = MutableStateFlow<Status>(Status.Idle)
    val status: StateFlow<Status> = _status.asStateFlow()

    private val _download = MutableStateFlow<Download>(Download.None)
    val download: StateFlow<Download> = _download.asStateFlow()

    var current: String = "0"
        private set

    /** Lê o que foi achado da última vez e, se faz tempo, procura de novo (só com o aviso ligado). */
    fun init(context: Context, notices: Boolean) {
        current = runCatching { context.packageManager.getPackageInfo(context.packageName, 0).versionName }.getOrNull() ?: "0"
        val prefs = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
        val cached = prefs.getString("releases", null)?.let { raw ->
            runCatching { json.decodeFromString<List<Release>>(raw) }.getOrNull()
        }.orEmpty()
        val checkedAt = prefs.getLong("checkedAt", 0)
        _available.value = newer(cached, current)
        if (checkedAt > 0) _status.value = Status.Done(checkedAt)
        if (notices && System.currentTimeMillis() - checkedAt > CHECK_EVERY_MS) check(context)
        // Instalador já usado: não precisa ficar ocupando espaço.
        scope.launch(Dispatchers.IO) { apkDir(context).listFiles()?.forEach { if (it.name.contains(current)) it.delete() } }
    }

    fun check(context: Context) {
        if (_status.value == Status.Checking) return
        _status.value = Status.Checking
        val app = context.applicationContext
        scope.launch {
            val result = withContext(Dispatchers.IO) {
                runCatching {
                    val conn = URL(RELEASES_API).openConnection() as HttpURLConnection
                    conn.connectTimeout = 10_000
                    conn.readTimeout = 15_000
                    conn.setRequestProperty("Accept", "application/vnd.github+json")
                    conn.setRequestProperty("User-Agent", "Criol-Android")
                    try {
                        if (conn.responseCode != 200) error("GitHub respondeu ${conn.responseCode}")
                        conn.inputStream.bufferedReader().use { it.readText() }
                    } finally {
                        conn.disconnect()
                    }
                }
            }
            result.onSuccess { raw ->
                val releases = parseReleases(raw)
                val now = System.currentTimeMillis()
                app.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
                    .putString("releases", json.encodeToString(releases.take(10)))
                    .putLong("checkedAt", now)
                    .apply()
                _available.value = newer(releases, current)
                _status.value = Status.Done(now)
            }.onFailure {
                _status.value = Status.Failed("Não foi possível procurar agora. Confira a internet.")
            }
        }
    }

    /** Baixa o .apk da versão e abre o instalador do Android. */
    fun install(context: Context, release: Release) {
        val url = release.apkUrl ?: return openPage(context, release.page)
        if (_download.value is Download.Running) return
        val app = context.applicationContext
        if (!app.packageManager.canRequestPackageInstalls()) {
            // Primeiro o usuário precisa deixar o Criol instalar apps; depois toca de novo em Atualizar.
            _download.value = Download.Failed("Permita que o Criol instale atualizações e toque em Atualizar de novo.")
            runCatching {
                context.startActivity(
                    Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:${app.packageName}"))
                        .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                )
            }
            return
        }
        _download.value = Download.Running(0f)
        scope.launch {
            val file = File(apkDir(app), "criol-${release.version}.apk")
            val ok = withContext(Dispatchers.IO) {
                runCatching {
                    val tmp = File(file.path + ".part")
                    val conn = URL(url).openConnection() as HttpURLConnection
                    conn.connectTimeout = 15_000
                    conn.readTimeout = 30_000
                    conn.instanceFollowRedirects = true
                    conn.setRequestProperty("User-Agent", "Criol-Android")
                    try {
                        if (conn.responseCode != 200) error("download ${conn.responseCode}")
                        val total = conn.contentLengthLong.takeIf { it > 0 } ?: release.apkSize
                        conn.inputStream.use { input ->
                            tmp.outputStream().use { out ->
                                val buf = ByteArray(64 * 1024)
                                var done = 0L
                                while (true) {
                                    val n = input.read(buf)
                                    if (n < 0) break
                                    out.write(buf, 0, n)
                                    done += n
                                    if (total > 0) _download.update { Download.Running((done.toFloat() / total).coerceIn(0f, 1f)) }
                                }
                            }
                        }
                    } finally {
                        conn.disconnect()
                    }
                    file.delete()
                    if (!tmp.renameTo(file)) error("rename")
                }.isSuccess
            }
            if (!ok) {
                _download.value = Download.Failed("O download falhou. Tente de novo.")
                return@launch
            }
            _download.value = Download.None
            val uri = FileProvider.getUriForFile(app, "${app.packageName}.share", file)
            val intent = Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION or Intent.FLAG_ACTIVITY_NEW_TASK)
            try {
                context.startActivity(intent)
            } catch (_: ActivityNotFoundException) {
                _download.value = Download.Failed("Não achei o instalador do Android.")
            }
        }
    }

    fun openPage(context: Context, url: String = RELEASES_PAGE) {
        runCatching { context.startActivity(Intent(Intent.ACTION_VIEW, Uri.parse(url)).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK)) }
    }

    private fun apkDir(context: Context) = File(context.cacheDir, "updates").apply { mkdirs() }

    // ------------------------------------------------------------------
    // Partes sem Android (testadas)
    // ------------------------------------------------------------------

    /** Releases do Android publicadas (sem rascunhos e pré-versões), da mais nova para a mais velha. */
    fun parseReleases(raw: String): List<Release> {
        val list = json.parseToJsonElement(raw) as? JsonArray ?: return emptyList()
        return list.mapNotNull { el ->
            val r = el as? JsonObject ?: return@mapNotNull null
            val tag = r.str("tag_name") ?: return@mapNotNull null
            val version = TAG.matchEntire(tag)?.groupValues?.get(1) ?: return@mapNotNull null
            if (r.bool("draft") || r.bool("prerelease")) return@mapNotNull null
            val apk = (r["assets"] as? JsonArray).orEmpty().mapNotNull { it as? JsonObject }
                .firstOrNull { it.str("name")?.endsWith(".apk", ignoreCase = true) == true }
            Release(
                version = version,
                name = r.str("name")?.takeIf { it.isNotBlank() } ?: "Criol $version",
                notes = r.str("body").orEmpty().trim(),
                page = r.str("html_url") ?: RELEASES_PAGE,
                apkUrl = apk?.str("browser_download_url"),
                apkSize = (apk?.get("size") as? JsonPrimitive)?.contentOrNull?.toLongOrNull() ?: 0,
                publishedAt = r.str("published_at").orEmpty(),
            )
        }.sortedWith { a, b -> compareVersions(b.version, a.version) }
    }

    fun newer(releases: List<Release>, current: String): List<Release> =
        releases.filter { compareVersions(it.version, current) > 0 }

    /** Compara "1.4" com "1.10.2" número a número (o que falta conta como 0). */
    fun compareVersions(a: String, b: String): Int {
        val pa = a.split('.', '-').map { it.toIntOrNull() ?: 0 }
        val pb = b.split('.', '-').map { it.toIntOrNull() ?: 0 }
        for (i in 0 until maxOf(pa.size, pb.size)) {
            val d = pa.getOrElse(i) { 0 }.compareTo(pb.getOrElse(i) { 0 })
            if (d != 0) return d
        }
        return 0
    }

    /** Texto do CHANGELOG (markdown simples) em linhas para mostrar no app. */
    fun plainNotes(markdown: String): String =
        markdown.lines().joinToString("\n") { line ->
            val t = line.trimEnd()
            when {
                t.startsWith("#") -> t.trimStart('#').trim()
                t.trimStart().startsWith("- ") || t.trimStart().startsWith("* ") ->
                    " ".repeat(t.length - t.trimStart().length) + "• " + t.trimStart().drop(2)
                else -> t
            }.replace("**", "").replace("`", "")
        }.replace(Regex("\n{3,}"), "\n\n").trim()

    private fun JsonObject.str(key: String) = (this[key] as? JsonPrimitive)?.contentOrNull
    private fun JsonObject.bool(key: String) = (this[key] as? JsonPrimitive)?.booleanOrNull == true
}
