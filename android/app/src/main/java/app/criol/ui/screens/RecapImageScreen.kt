package app.criol.ui.screens

import android.content.ClipData
import android.content.ContentValues
import android.content.Context
import android.content.Intent
import android.graphics.Bitmap
import android.graphics.BitmapFactory
import android.os.Environment
import android.provider.MediaStore
import android.widget.Toast
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.PlayArrow
import androidx.compose.material.icons.rounded.Share
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.asImageBitmap
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import androidx.core.content.FileProvider
import app.criol.Graph
import app.criol.data.Library
import app.criol.insights.CARD_WIDTH
import app.criol.insights.CardArt
import app.criol.insights.CardContent
import app.criol.insights.CardData
import app.criol.insights.CardFormat
import app.criol.insights.CardItem
import app.criol.insights.CardList
import app.criol.insights.CardOptions
import app.criol.insights.CardPalette
import app.criol.insights.CardSection
import app.criol.insights.MonthlyRecap
import app.criol.insights.RankedItem
import app.criol.insights.cardPalettes
import app.criol.insights.currentMonthKey
import app.criol.insights.drawShareCard
import app.criol.insights.formatListenMinutes
import app.criol.insights.formatNumber
import app.criol.insights.msToMinutes
import app.criol.ui.LocalNavigator
import app.criol.ui.components.EmptyState
import app.criol.ui.components.TopBar
import app.criol.ui.theme.Criol
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File
import java.io.IOException
import java.time.LocalDate
import java.time.YearMonth
import java.time.format.DateTimeFormatter
import java.util.Locale
import kotlin.math.abs
import kotlin.math.roundToInt

private val ptBR: Locale = Locale.forLanguageTag("pt-BR")

/** Junta os textos e as capas do resumo. Lê arquivos: chame fora da thread principal. */
private fun buildCardData(recap: MonthlyRecap, lib: Library): CardData {
    val covers = HashMap<String, Bitmap?>()
    fun load(path: String?) = path?.let { covers.getOrPut(it) { runCatching { BitmapFactory.decodeFile(it) }.getOrNull() } }
    fun items(list: List<RankedItem>, art: (RankedItem) -> String?) = list.take(5).map {
        CardItem(
            name = it.name,
            subtitle = it.subtitle,
            detail = formatListenMinutes(it.listenedMs),
            share = it.listenedMs.toFloat() / list.first().listenedMs.coerceAtLeast(1),
            image = load(art(it)),
        )
    }
    val ym = YearMonth.parse(recap.month)
    val change = recap.previousTotalMs?.takeIf { it > 0 }?.let { ((recap.totalMs - it) * 100.0 / it).roundToInt() }
    return CardData(
        month = recap.month,
        monthName = monthTitle(recap.month, withYear = false).replaceFirstChar { it.titlecase(ptBR) },
        year = recap.month.take(4),
        note = if (recap.month == currentMonthKey()) "até agora" else "",
        name = "",
        minutes = formatNumber(msToMinutes(recap.totalMs)),
        lists = mapOf(
            CardList.ARTISTS to items(recap.topArtists) { lib.artistArt(it.name, it.albumId) },
            CardList.SONGS to items(recap.topSongs) { lib.artPath(it.albumId) },
            CardList.ALBUMS to items(recap.topAlbums) { lib.artPath(it.id) ?: lib.artPath(it.albumId) },
            CardList.GENRES to items(recap.topGenres) { null },
        ),
        numbers = listOf(
            "Reproduções" to formatNumber(recap.plays),
            "Dias com música" to "${recap.activeDays}",
            if (recap.newArtists > 0) "Artistas novos" to formatNumber(recap.newArtists) else "Artistas" to formatNumber(recap.uniqueArtists),
        ),
        days = (1..ym.lengthOfMonth()).map { msToMinutes(recap.byDay[ym.atDay(it).toString()] ?: 0L) },
        facts = buildList {
            recap.busiestDay?.let {
                val day = LocalDate.parse(it.day).format(DateTimeFormatter.ofPattern("d 'de' MMMM", ptBR))
                add("Dia mais animado: $day, com ${formatListenMinutes(it.ms)}")
            }
            if (change != null) add("${abs(change)}% a ${if (change >= 0) "mais" else "menos"} que no mês anterior")
        },
    )
}

// ----------------------------------------------------------------------
// Tela
// ----------------------------------------------------------------------

/** Cria a imagem do resumo mensal para redes sociais: prévia em cima, escolhas embaixo. */
@Composable
fun RecapImageScreen(month: String) {
    val nav = LocalNavigator.current
    val profile by Graph.profile.profile.collectAsState()
    val lib by Graph.library.library.collectAsState()
    val recap = rememberRecap(month)
    val base by produceState<CardData?>(null, recap, lib) {
        value = recap?.takeIf { it.totalMs > 0 }?.let { withContext(Dispatchers.IO) { buildCardData(it, lib) } }
    }
    val palettes = remember(profile.accent) { cardPalettes(profile.accent) }
    var paletteIndex by remember { mutableStateOf(1) }
    var choice by remember { mutableStateOf(CardOptions(palette = palettes[1])) }
    var showName by remember { mutableStateOf(true) }
    var enlarged by remember { mutableStateOf(false) }

    Column(Modifier.fillMaxSize()) {
        TopBar("Imagem do resumo", onBack = { nav.back() })
        if (recap != null && recap.totalMs <= 0) {
            EmptyState(Icons.Rounded.PlayArrow, "Nada por aqui", "Nenhuma escuta registrada neste mês.")
            return@Column
        }
        val loaded = base ?: return@Column
        val profileName = profile.displayName.trim()
        val data = remember(loaded, profileName, showName) { loaded.copy(name = if (showName) profileName else "") }
        val options = remember(choice, paletteIndex, palettes) { choice.copy(palette = palettes[paletteIndex]) }

        BoxWithConstraints(Modifier.weight(1f)) {
            val previewHeight = maxHeight * 0.48f
            Column {
                Box(
                    Modifier.fillMaxWidth().height(previewHeight).padding(bottom = 8.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    CardImage(
                        data, options, 720, "Prévia da imagem. Toque para ampliar.",
                        Modifier
                            .clip(RoundedCornerShape(10.dp))
                            .border(1.dp, Criol.colors.foreground.copy(alpha = 0.14f), RoundedCornerShape(10.dp))
                            .clickable { enlarged = true },
                    )
                }
                Column(Modifier.weight(1f).verticalScroll(rememberScrollState())) {
                    Choices(
                        data, options, palettes, paletteIndex,
                        onChange = { choice = it },
                        onPalette = { paletteIndex = it },
                    )
                    if (profileName.isNotEmpty()) NameSwitch(showName) { showName = it }
                    Spacer(Modifier.height(12.dp))
                }
            }
        }
        ExportButtons(data, options)

        if (enlarged) {
            Dialog(onDismissRequest = { enlarged = false }, properties = DialogProperties(usePlatformDefaultWidth = false)) {
                Box(Modifier.fillMaxSize().clickable { enlarged = false }.padding(16.dp), contentAlignment = Alignment.Center) {
                    CardImage(data, options, CARD_WIDTH, "Imagem do resumo", Modifier.clip(RoundedCornerShape(12.dp)))
                }
            }
        }
    }
}

/** Cartão desenhado em segundo plano; enquanto o novo não fica pronto, mostra o anterior. */
@Composable
private fun CardImage(data: CardData, options: CardOptions, width: Int, description: String?, modifier: Modifier = Modifier) {
    val image by produceState<Bitmap?>(null, data, options, width) {
        value = withContext(Dispatchers.Default) { drawShareCard(data, options, width) }
    }
    val shape = modifier.aspectRatio(CARD_WIDTH.toFloat() / options.format.height, matchHeightConstraintsFirst = true)
    val bitmap = image
    if (bitmap == null) Box(shape.background(Criol.colors.surfaceHigh))
    else Image(remember(bitmap) { bitmap.asImageBitmap() }, description, shape)
}

@Composable
private fun Choices(
    data: CardData,
    options: CardOptions,
    palettes: List<CardPalette>,
    paletteIndex: Int,
    onChange: (CardOptions) -> Unit,
    onPalette: (Int) -> Unit,
) {
    val colors = Criol.colors
    // Só oferece o que o mês tem (bibliotecas sem gênero, por exemplo).
    fun has(list: CardList?) = list == null || data.list(list).isNotEmpty()

    Group("O que mostrar") {
        CardContent.entries.filter { has(it.list) }.forEach { c ->
            ChoiceChip(c.label, c == options.content) { onChange(options.copy(content = c)) }
        }
    }
    if (options.content == CardContent.CUSTOM) {
        Group("Dados da imagem") {
            CardSection.entries.filter { has(it.list) }.forEach { s ->
                val on = s in options.sections
                ChoiceChip(s.label, on, checkable = true) { onChange(options.copy(sections = if (on) options.sections - s else options.sections + s)) }
            }
        }
    }
    Group("Estilo") {
        CardArt.entries.forEach { art ->
            val selected = art == options.art
            Column(
                Modifier
                    .clip(RoundedCornerShape(8.dp))
                    .clickable { onChange(options.copy(art = art)) }
                    .padding(2.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
            ) {
                Box(
                    Modifier
                        .width(72.dp)
                        .border(2.dp, if (selected) colors.primary else Color.Transparent, RoundedCornerShape(9.dp))
                        .padding(4.dp),
                ) {
                    CardImage(data, remember(options, art) { options.copy(art = art) }, 200, null, Modifier.fillMaxWidth().clip(RoundedCornerShape(5.dp)))
                }
                Spacer(Modifier.height(4.dp))
                Text(
                    art.label,
                    style = MaterialTheme.typography.labelSmall,
                    color = if (selected) colors.foreground else colors.foregroundMuted,
                    textAlign = TextAlign.Center,
                )
            }
        }
    }
    // Na arte "Capa" as cores vêm da própria capa.
    if (options.art != CardArt.COVER) {
        Group("Cores") {
            palettes.forEachIndexed { i, p ->
                Box(
                    Modifier
                        .size(44.dp)
                        .border(2.dp, if (i == paletteIndex) colors.primary else Color.Transparent, CircleShape)
                        .padding(5.dp)
                        .clip(CircleShape)
                        .background(
                            Brush.sweepGradient(
                                0f to Color(p.colors[0]), 0.25f to Color(p.colors[0]),
                                0.25f to Color(p.colors[1]), 0.5f to Color(p.colors[1]),
                                0.5f to Color(p.bg), 1f to Color(p.bg),
                            ),
                        )
                        .border(1.dp, colors.foreground.copy(alpha = 0.25f), CircleShape)
                        .semantics { contentDescription = p.label }
                        .clickable { onPalette(i) },
                )
            }
        }
    }
    Group("Formato") {
        CardFormat.entries.forEach { f ->
            ChoiceChip(f.label, f == options.format) { onChange(options.copy(format = f)) }
        }
    }
}

@Composable
private fun Group(title: String, content: @Composable RowScope.() -> Unit) {
    Text(
        title,
        style = MaterialTheme.typography.titleSmall,
        color = Criol.colors.foreground,
        modifier = Modifier.padding(start = 20.dp, top = 12.dp, bottom = 8.dp),
    )
    Row(
        Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(horizontal = 20.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        content = content,
    )
}

@Composable
private fun ChoiceChip(label: String, selected: Boolean, checkable: Boolean = false, onClick: () -> Unit) {
    val colors = Criol.colors
    val color = if (selected) colors.onPrimary else colors.foreground
    Row(
        Modifier
            .clip(RoundedCornerShape(50))
            .background(if (selected) colors.primary else colors.foreground.copy(alpha = 0.08f))
            .clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 9.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (checkable && selected) {
            Icon(Icons.Rounded.Check, null, tint = color, modifier = Modifier.size(16.dp))
            Spacer(Modifier.width(6.dp))
        }
        Text(label, style = MaterialTheme.typography.labelLarge, color = color, maxLines = 1)
    }
}

@Composable
private fun NameSwitch(checked: Boolean, onChange: (Boolean) -> Unit) {
    val colors = Criol.colors
    Row(
        Modifier.fillMaxWidth().clickable { onChange(!checked) }.padding(horizontal = 20.dp, vertical = 8.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text("Mostrar meu nome", style = MaterialTheme.typography.titleSmall, color = colors.foreground, modifier = Modifier.weight(1f))
        Switch(
            checked = checked,
            onCheckedChange = onChange,
            colors = SwitchDefaults.colors(checkedTrackColor = colors.primary, checkedThumbColor = colors.onPrimary),
        )
    }
}

// ----------------------------------------------------------------------
// Salvar e compartilhar
// ----------------------------------------------------------------------

private enum class ImageType(val extension: String, val mime: String, val format: Bitmap.CompressFormat) {
    PNG("png", "image/png", Bitmap.CompressFormat.PNG),
    JPG("jpg", "image/jpeg", Bitmap.CompressFormat.JPEG),
}

private fun fileName(data: CardData, options: CardOptions, type: ImageType) =
    "criol-${data.month}-${options.content.id}-${options.format.id}.${type.extension}"

@Composable
private fun ExportButtons(data: CardData, options: CardOptions) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    var busy by remember { mutableStateOf(false) }

    fun run(action: suspend () -> Unit) {
        if (busy) return
        busy = true
        scope.launch {
            try {
                action()
            } catch (e: CancellationException) {
                throw e
            } catch (_: Exception) {
                Toast.makeText(context, "Não foi possível criar a imagem", Toast.LENGTH_SHORT).show()
            } finally {
                busy = false
            }
        }
    }

    fun save(type: ImageType) = run {
        withContext(Dispatchers.IO) { saveToGallery(context, drawShareCard(data, options), fileName(data, options, type), type) }
        Toast.makeText(context, "Imagem salva na galeria, no álbum Criol", Toast.LENGTH_SHORT).show()
    }

    Row(
        Modifier.fillMaxWidth().padding(horizontal = 16.dp, vertical = 8.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp, Alignment.CenterHorizontally),
    ) {
        PrimaryButton("Compartilhar", Icons.Rounded.Share) {
            run {
                val intent = withContext(Dispatchers.IO) { shareIntent(context, drawShareCard(data, options), fileName(data, options, ImageType.PNG)) }
                context.startActivity(intent)
            }
        }
        OutlinedButton(onClick = { save(ImageType.PNG) }) { Text("PNG") }
        OutlinedButton(onClick = { save(ImageType.JPG) }) { Text("JPG") }
    }
}

/** Grava em Pictures/Criol. A partir do Android 10 isso não pede permissão. */
private fun saveToGallery(context: Context, bitmap: Bitmap, name: String, type: ImageType) {
    val resolver = context.contentResolver
    val values = ContentValues().apply {
        put(MediaStore.Images.Media.DISPLAY_NAME, name)
        put(MediaStore.Images.Media.MIME_TYPE, type.mime)
        put(MediaStore.Images.Media.RELATIVE_PATH, "${Environment.DIRECTORY_PICTURES}/Criol")
        put(MediaStore.Images.Media.IS_PENDING, 1)
    }
    val uri = resolver.insert(MediaStore.Images.Media.EXTERNAL_CONTENT_URI, values) ?: throw IOException("Sem endereço na galeria")
    try {
        val written = resolver.openOutputStream(uri)?.use { bitmap.compress(type.format, 94, it) }
        if (written != true) throw IOException("Imagem não gravada")
        resolver.update(uri, ContentValues().apply { put(MediaStore.Images.Media.IS_PENDING, 0) }, null, null)
    } catch (e: Exception) {
        resolver.delete(uri, null, null)
        throw e
    }
}

private fun shareIntent(context: Context, bitmap: Bitmap, name: String): Intent {
    val folder = File(context.cacheDir, "share").apply { mkdirs() }
    // Imagens de um dia ou mais: ninguém mais está lendo.
    folder.listFiles()?.filter { it.lastModified() < System.currentTimeMillis() - 86_400_000L }?.forEach { it.delete() }
    val file = File(folder, name)
    file.outputStream().use { if (!bitmap.compress(Bitmap.CompressFormat.PNG, 100, it)) throw IOException("Imagem não gravada") }
    val uri = FileProvider.getUriForFile(context, "${context.packageName}.share", file)
    val send = Intent(Intent.ACTION_SEND).apply {
        type = "image/png"
        putExtra(Intent.EXTRA_STREAM, uri)
        // O ClipData leva a permissão de leitura (e a miniatura) para o app escolhido.
        clipData = ClipData.newRawUri(null, uri)
        addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
    }
    return Intent.createChooser(send, "Compartilhar resumo")
}
