package app.criol.insights

import android.graphics.Bitmap
import android.graphics.Canvas
import android.graphics.Color
import android.graphics.LinearGradient
import android.graphics.Paint
import android.graphics.Path
import android.graphics.RadialGradient
import android.graphics.Rect
import android.graphics.RectF
import android.graphics.Shader
import android.graphics.Typeface
import android.text.TextPaint
import android.text.TextUtils
import kotlin.math.PI
import kotlin.math.ceil
import kotlin.math.floor
import kotlin.math.hypot
import kotlin.math.max
import kotlin.math.min
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

/*
 * Imagem do resumo mensal para redes sociais (1080 de largura).
 *
 * O cartão junta três escolhas: o conteúdo (tudo, um destaque ou o que a pessoa marcar), a arte
 * e as cores. É o mesmo cartão do desktop (desktop/src/renderer/insights/share-card.ts): mudou
 * lá, muda aqui. O sorteio das artes também é igual, então o mês sai com o mesmo desenho nos dois.
 */

const val CARD_WIDTH = 1080

enum class CardFormat(val id: String, val label: String, val height: Int) {
    STORY("story", "Story (9:16)", 1920),
    POST("post", "Post (4:5)", 1350),
}

enum class CardArt(val id: String, val label: String) {
    VINYL("vinyl", "Vinil"),
    EQUALIZER("equalizer", "Equalizador"),
    MOSAIC("mosaic", "Mosaico"),
    WAVES("waves", "Ondas"),
    GLOW("glow", "Luzes"),
    COVER("cover", "Capa"),
}

enum class CardList(val title: String) {
    ARTISTS("Meus artistas"),
    SONGS("Minhas músicas"),
    ALBUMS("Meus álbuns"),
    GENRES("Meus gêneros"),
}

/** O que dá para ligar e desligar no cartão personalizado. */
enum class CardSection(val label: String, val list: CardList? = null) {
    COVER("Capa"),
    ARTISTS("Artistas", CardList.ARTISTS),
    SONGS("Músicas", CardList.SONGS),
    ALBUMS("Álbuns", CardList.ALBUMS),
    GENRES("Gêneros", CardList.GENRES),
    MINUTES("Minutos"),
    NUMBERS("Outros números"),
}

/** [list] é o ranking de que o conteúdo precisa. */
enum class CardContent(val id: String, val label: String, val list: CardList? = null) {
    FULL("full", "Completo"),
    MINUTES("minutes", "Minutos"),
    ARTIST("artist", "Artista do mês", CardList.ARTISTS),
    SONG("song", "Música do mês", CardList.SONGS),
    ARTISTS("artists", "Top artistas", CardList.ARTISTS),
    SONGS("songs", "Top músicas", CardList.SONGS),
    ALBUMS("albums", "Top álbuns", CardList.ALBUMS),
    GENRES("genres", "Top gêneros", CardList.GENRES),
    CUSTOM("custom", "Personalizado"),
}

class CardPalette(val label: String, val bg: Int, val fg: Int, val colors: List<Int>)

class CardItem(
    val name: String,
    val subtitle: String,
    /** "312 minutos". */
    val detail: String,
    /** Parte do primeiro lugar (0 a 1), para as barras dos gêneros. */
    val share: Float,
    val image: Bitmap?,
)

data class CardData(
    val month: String,
    val monthName: String,
    val year: String,
    /** "até agora", no mês que ainda não acabou. */
    val note: String,
    /** Nome no perfil (vazio = não mostra). */
    val name: String,
    val minutes: String,
    val lists: Map<CardList, List<CardItem>>,
    /** Título e valor. */
    val numbers: List<Pair<String, String>>,
    /** Minutos de cada dia do mês. */
    val days: List<Int>,
    /** Frases do cartão de minutos. */
    val facts: List<String>,
) {
    fun list(which: CardList) = lists[which].orEmpty()
}

data class CardOptions(
    val content: CardContent = CardContent.FULL,
    val art: CardArt = CardArt.VINYL,
    val format: CardFormat = CardFormat.STORY,
    val palette: CardPalette,
    /** Só no conteúdo personalizado. */
    val sections: Set<CardSection> = setOf(CardSection.COVER, CardSection.ARTISTS, CardSection.SONGS, CardSection.MINUTES),
)

// ----------------------------------------------------------------------
// Cores
// ----------------------------------------------------------------------

private const val BLACK = 0xFF000000.toInt()
private const val WHITE = 0xFFFFFFFF.toInt()
private const val APP_BLACK = 0xFF0C0C0C.toInt()

internal fun mixColors(a: Int, b: Int, amount: Float): Int {
    fun part(from: Int, to: Int) = (from + (to - from) * amount).roundToInt().coerceIn(0, 255)
    return Color.rgb(part(Color.red(a), Color.red(b)), part(Color.green(a), Color.green(b)), part(Color.blue(a), Color.blue(b)))
}

private fun alpha(color: Int, value: Float) = (color and 0xFFFFFF) or ((value * 255).roundToInt() shl 24)

private fun palette(label: String, bg: Long, fg: Long, vararg colors: Long) =
    CardPalette(label, bg.toInt(), fg.toInt(), colors.map { it.toInt() })

private val FixedPalettes = listOf(
    palette("Noite", 0xFF0C0C0C, 0xFFFFFFFF, 0xFF3574FC, 0xFF8A5CFF, 0xFF2FD6FF),
    palette("Coral", 0xFFFF6B4A, 0xFF1C0B06, 0xFF3A1466, 0xFFFFD23F, 0xFFFFF0DC),
    palette("Lima", 0xFFC9F24D, 0xFF0F160A, 0xFF12301F, 0xFFFF5C8A, 0xFFFFFFFF),
    palette("Creme", 0xFFF4EEE2, 0xFF17130D, 0xFFE2453C, 0xFF2F5BEA, 0xFFF2B632),
    palette("Uva", 0xFF2A1055, 0xFFFFFFFF, 0xFFFF4FB1, 0xFFFFB34A, 0xFF8F6BFF),
)

/** Paletas do cartão; a primeira usa a cor do perfil. */
fun cardPalettes(accent: Int): List<CardPalette> = listOf(
    CardPalette("Cor do perfil", mixColors(APP_BLACK, accent, 0.1f), WHITE, listOf(accent, mixColors(accent, WHITE, 0.55f), mixColors(accent, BLACK, 0.45f))),
) + FixedPalettes

// ----------------------------------------------------------------------
// Cartão
// ----------------------------------------------------------------------

/** Desenha o cartão inteiro; [width] menor que 1080 faz miniaturas. Chame fora da thread principal. */
fun drawShareCard(data: CardData, options: CardOptions, width: Int = CARD_WIDTH): Bitmap {
    val scale = width / W
    val bitmap = Bitmap.createBitmap(width, (options.format.height * scale).roundToInt(), Bitmap.Config.ARGB_8888)
    val canvas = Canvas(bitmap)
    canvas.scale(scale, scale)
    ShareCardPainter(canvas, data, options).draw()
    return bitmap
}

/** Números de 0 a 1 sorteados a partir de um texto: o mesmo texto dá sempre a mesma sequência. */
internal class SeededRandom(text: String) {
    private var state = -2128831035

    init {
        for (c in text) state = (state xor c.code) * 16777619
    }

    fun next() = nextDouble().toFloat()

    private fun nextDouble(): Double {
        state += 0x6d2b79f5
        var t = (state xor (state ushr 15)) * (1 or state)
        t = (t + (t xor (t ushr 7)) * (61 or t)) xor t
        return (t xor (t ushr 14)).toUInt().toDouble() / 4294967296.0
    }

    /** Inteiro de 0 até [n], sem incluir o [n]. */
    fun next(n: Int) = (nextDouble() * n).toInt()
}

private const val W = CARD_WIDTH.toFloat()
private const val MARGIN = 76f
private const val CENTER = W / 2
private const val FULL_WIDTH = W - MARGIN * 2
private const val TAU = (PI * 2).toFloat()

private const val LIST_LABEL = 46f
private const val LIST_ITEM = 50f
private const val LIST_GAP = 46f
private const val STAT_ROW = 142f

private class ShareCardPainter(
    private val canvas: Canvas,
    private val data: CardData,
    private val options: CardOptions,
) {
    private val palette = options.palette
    private val story = options.format == CardFormat.STORY
    private val height = options.format.height.toFloat()
    private val onCover = options.art == CardArt.COVER
    private val fg = if (onCover) WHITE else palette.fg
    private val muted = alpha(fg, 0.68f)
    private val footerY = height - if (story) 120f else 76f

    /** Fim da área útil, acima do rodapé. */
    private val bottom = footerY - if (story) 66f else 50f

    private val textPaint = TextPaint(Paint.ANTI_ALIAS_FLAG or Paint.SUBPIXEL_TEXT_FLAG)
    private val fill = Paint(Paint.ANTI_ALIAS_FLAG)
    private val stroke = Paint(Paint.ANTI_ALIAS_FLAG).apply { style = Paint.Style.STROKE }
    private val imagePaint = Paint(Paint.ANTI_ALIAS_FLAG or Paint.FILTER_BITMAP_FLAG)

    fun draw() {
        canvas.drawColor(if (onCover) BLACK else palette.bg)
        val content = options.content
        if (onCover) {
            val own = when (content) {
                CardContent.SONG, CardContent.SONGS -> data.list(CardList.SONGS).firstOrNull()?.image
                CardContent.ALBUMS -> data.list(CardList.ALBUMS).firstOrNull()?.image
                else -> null
            }
            drawBlurredCover(own ?: heroImage())
        }
        when (content) {
            CardContent.FULL -> drawSummary(CardSection.entries.toSet())
            CardContent.CUSTOM -> drawSummary(options.sections)
            CardContent.MINUTES -> drawMinutes()
            CardContent.ARTIST -> drawSpotlight(CardList.ARTISTS)
            CardContent.SONG -> drawSpotlight(CardList.SONGS)
            else -> content.list?.let(::drawList)
        }
        drawFooter(hasMonth = content == CardContent.FULL || content == CardContent.CUSTOM || content == CardContent.MINUTES)
    }

    /** Capa do cartão: a do artista mais ouvido; sem ela, a da música ou do álbum. */
    private fun heroImage() = listOf(CardList.ARTISTS, CardList.SONGS, CardList.ALBUMS).firstNotNullOfOrNull { data.list(it).firstOrNull()?.image }

    // ------------------------------------------------------------------
    // Conteúdos
    // ------------------------------------------------------------------

    private fun drawSummary(sections: Set<CardSection>) {
        val lists = CardSection.entries.filter { it in sections }.mapNotNull { it.list }.filter { data.list(it).isNotEmpty() }
        val stats = buildList {
            if (CardSection.MINUTES in sections) add("Minutos ouvindo" to data.minutes)
            if (CardSection.NUMBERS in sections) addAll(data.numbers)
        }
        val hasCover = CardSection.COVER in sections
        val rows = lists.chunked(2)
        fun rowHeight(row: List<CardList>) = LIST_LABEL + LIST_ITEM * row.maxOf { min(5, data.list(it).size) } + LIST_GAP
        val content = 150f + rows.sumOf { rowHeight(it).toDouble() }.toFloat() + ceil(stats.size / 2f) * STAT_ROW
        // O texto cresce quando há pouca coisa e encolhe para a arte sempre ter espaço.
        val minArt = if (story) (if (hasCover) 760f else 420f) else if (hasCover) 420f else 240f
        val k = ((bottom - minArt) / content).coerceIn(0.6f, if (story) 1.4f else 1.15f)
        val artHeight = bottom - content * k

        val above = if (story) 118f else 52f
        val below = if (story) 84f else 52f
        val coverSize = min(680f, artHeight - above - below)
        val coverY = above + (artHeight - above - below - coverSize) / 2
        paintArt(artHeight, if (hasCover) coverY + coverSize / 2 else artHeight / 2)
        if (hasCover) cover(heroImage(), (W - coverSize) / 2, coverY, coverSize, shadow = true)

        var y = artHeight + 92 * k
        val titleWidth = text(data.monthName, MARGIN, y, 78 * k, 900, fg)
        text(
            listOf(data.year, data.note).filter { it.isNotEmpty() }.joinToString(" · "),
            MARGIN + titleWidth + 20 * k, y, 34 * k, 600, muted, FULL_WIDTH - titleWidth - 20 * k,
        )
        y += 58 * k

        val colWidth = (FULL_WIDTH - 48) / 2
        val colX = floatArrayOf(MARGIN, MARGIN + colWidth + 48)
        for (row in rows) {
            row.forEachIndexed { col, list ->
                val width = if (row.size == 1) FULL_WIDTH else colWidth
                text(list.title, colX[col], y + 28 * k, 27 * k, 600, muted, width)
                data.list(list).take(5).forEachIndexed { i, item ->
                    val lineY = y + (LIST_LABEL + LIST_ITEM * i + 36) * k
                    text("${i + 1}", colX[col], lineY, 35 * k, 800, fg)
                    text(item.name, colX[col] + 36 * k, lineY, 35 * k, 700, fg, width - 36 * k)
                }
            }
            y += rowHeight(row) * k
        }
        stats.forEachIndexed { i, (label, value) ->
            val x = colX[i % 2]
            val rowY = y + (i / 2) * STAT_ROW * k
            text(label, x, rowY + 24 * k, 27 * k, 600, muted, colWidth)
            text(value, x, rowY + 92 * k, 68 * k, 900, fg, colWidth)
        }
    }

    private fun drawMinutes() {
        val artHeight = height * if (story) 0.34f else 0.26f
        paintArt(artHeight)
        var y = artHeight + if (story) 160f else 100f
        centered("Minutos ouvindo", y, 46f, 700, fg)
        val size = fitSize(data.minutes, FULL_WIDTH, if (story) 330f else 250f, 90f)
        y += size * 0.8f + 40
        centered(data.minutes, y, size, 900, fg)
        y += 78
        centered(listOf("${data.monthName} ${data.year}", data.note).filter { it.isNotEmpty() }.joinToString(" · "), y, 38f, 600, muted)
        y += if (story) 96f else 66f
        for (fact in data.facts) {
            centered(fact, y, 34f, 600, fg)
            y += 54
        }
        // Minutos por dia, do primeiro ao último dia do mês.
        val chartHeight = min(300f, bottom - y - 30)
        if (chartHeight < 70 || data.days.isEmpty()) return
        val top = max(1, data.days.max())
        val slot = FULL_WIDTH / data.days.size
        data.days.forEachIndexed { i, value ->
            val h = max(slot * 0.62f, chartHeight * value / top)
            fill.color = if (value == top) palette.colors[0] else alpha(fg, if (value > 0) 0.5f else 0.16f)
            roundRect(MARGIN + i * slot + slot * 0.19f, bottom - 20 - h, slot * 0.62f, h, slot * 0.31f)
        }
    }

    private fun drawSpotlight(list: CardList) {
        val item = data.list(list).firstOrNull() ?: return
        val isArtist = list == CardList.ARTISTS
        val lines = wrap(item.name, FULL_WIDTH, 96f)
        val nameSize = lines.minOf { fitSize(it, FULL_WIDTH, 104f, 60f) }
        val artHeight = bottom - (118 + lines.size * nameSize * 1.06f + (if (item.subtitle.isNotEmpty()) 62 else 0) + 110)
        val size = min(if (story) 800f else 620f, artHeight - if (story) 220f else 110f)
        val coverY = (artHeight - size) / 2 + if (story) 24f else 0f
        paintArt(artHeight, coverY + size / 2)
        cover(item.image, (W - size) / 2, coverY, size, round = isArtist, shadow = true)
        var y = artHeight + 84
        centered(if (isArtist) "Meu artista do mês" else "Minha música do mês", y, 38f, 700, muted)
        y += 24
        for (line in lines) {
            y += nameSize * 1.06f
            centered(line, y, nameSize, 900, fg)
        }
        if (item.subtitle.isNotEmpty()) {
            y += 62
            centered(item.subtitle, y, 42f, 600, fg)
        }
        y += 82
        centered(item.detail, y, 46f, 800, fg)
    }

    private fun drawList(list: CardList) {
        val artHeight = height * if (story) 0.25f else 0.17f
        paintArt(artHeight)
        val items = data.list(list).take(5)
        var y = artHeight + if (story) 108f else 84f
        val title = text(list.title, MARGIN, y, if (story) 66f else 56f, 900, fg, FULL_WIDTH)
        if (title < FULL_WIDTH - 220) {
            val whenText = listOf(data.monthName.lowercase(), data.note).filter { it.isNotEmpty() }.joinToString(" · ")
            text(whenText, W - MARGIN, y, 34f, 600, muted, FULL_WIDTH - title - 30, Paint.Align.RIGHT)
        }
        y += if (story) 56f else 40f
        val rowHeight = min(if (story) 236f else 184f, (bottom - y) / max(1, items.size))
        items.forEachIndexed { i, item ->
            val middle = y + (i + 0.5f) * rowHeight
            text("${i + 1}", MARGIN, middle + 28, 80f, 900, fg)
            val x = MARGIN + 84
            if (list == CardList.GENRES) {
                val width = W - MARGIN - x
                text(item.name, x, middle + 4, fitSize(item.name, width - 10, rowHeight * 0.36f, 34f), 900, fg, width)
                fill.color = alpha(fg, 0.16f)
                roundRect(x, middle + 30, width, 18f, 9f)
                fill.color = palette.colors[0]
                roundRect(x, middle + 30, max(18f, width * item.share), 18f, 9f)
            } else {
                val isArtists = list == CardList.ARTISTS
                val size = rowHeight - if (story) 40f else 26f
                cover(item.image, x, middle - size / 2, size, round = isArtists)
                val textX = x + size + 34
                val width = W - MARGIN - textX
                text(item.name, textX, middle - 4, 44f, 800, fg, width)
                text(if (isArtists) item.detail else item.subtitle.ifEmpty { item.detail }, textX, middle + 44, 33f, 500, muted, width)
            }
        }
    }

    /** Marca do Criol à esquerda; o nome da pessoa (ou o mês, onde ele não aparece) à direita. */
    private fun drawFooter(hasMonth: Boolean) {
        val size = 60f
        fill.color = APP_BLACK
        roundRect(MARGIN, footerY - size / 2, size, size, 15f)
        logoMark(MARGIN + size / 2, footerY, size * 0.72f, 0xFF3574FC.toInt(), 0xFFE1E1E1.toInt())
        text("Criol", MARGIN + size + 18, footerY + 14, 40f, 900, fg)
        val right = data.name.ifEmpty { if (hasMonth) "" else "${data.monthName} ${data.year}" }
        if (right.isNotEmpty()) text(right, W - MARGIN, footerY + 12, 34f, 700, fg, 560f, Paint.Align.RIGHT)
    }

    // ------------------------------------------------------------------
    // Peças
    // ------------------------------------------------------------------

    private fun setFont(size: Float, weight: Int) {
        textPaint.textSize = size
        textPaint.typeface = typeface(weight)
    }

    /** Escreve numa linha só, cortando com reticências. [y] é a linha de base. Devolve a largura. */
    private fun text(
        value: String, x: Float, y: Float, size: Float, weight: Int, color: Int,
        maxWidth: Float = W, align: Paint.Align = Paint.Align.LEFT,
    ): Float {
        setFont(size, weight)
        textPaint.color = color
        textPaint.textAlign = align
        val shown = if (textPaint.measureText(value) > maxWidth) {
            TextUtils.ellipsize(value, textPaint, maxWidth, TextUtils.TruncateAt.END).toString()
        } else value
        canvas.drawText(shown, x, y, textPaint)
        return textPaint.measureText(shown)
    }

    private fun centered(value: String, y: Float, size: Float, weight: Int, color: Int) =
        text(value, CENTER, y, size, weight, color, FULL_WIDTH, Paint.Align.CENTER)

    /** Maior tamanho em que o texto cabe na largura. */
    private fun fitSize(value: String, maxWidth: Float, largest: Float, smallest: Float): Float {
        setFont(largest, 900)
        return floor(largest * maxWidth / max(1f, textPaint.measureText(value))).coerceAtMost(largest).coerceAtLeast(smallest)
    }

    /** Quebra em até duas linhas por palavras; a última pode sair cortada em [text]. */
    private fun wrap(value: String, maxWidth: Float, size: Float): List<String> {
        setFont(size, 900)
        val words = value.split(Regex("\\s+"))
        var first = words[0]
        var i = 1
        while (i < words.size && textPaint.measureText("$first ${words[i]}") <= maxWidth) first += " ${words[i++]}"
        return if (i < words.size) listOf(first, words.drop(i).joinToString(" ")) else listOf(first)
    }

    private fun roundRect(x: Float, y: Float, w: Float, h: Float, r: Float, paint: Paint = fill) {
        val radius = minOf(r, w / 2, h / 2)
        canvas.drawRoundRect(x, y, x + w, y + h, radius, radius, paint)
    }

    private fun circle(cx: Float, cy: Float, r: Float) = RectF(cx - r, cy - r, cx + r, cy + r)

    /** O "C" do ícone: arco aberto para a direita com o ponto no meio. */
    private fun logoMark(cx: Float, cy: Float, size: Float, arc: Int, dot: Int) {
        val unit = size / 53
        stroke.shader = null
        stroke.color = arc
        stroke.strokeWidth = 9 * unit
        stroke.strokeCap = Paint.Cap.ROUND
        canvas.drawArc(circle(cx, cy, 22 * unit), 45f, 270f, false, stroke)
        fill.color = dot
        canvas.drawCircle(cx, cy, 6.5f * unit, fill)
    }

    /** Capa quadrada (ou redonda, para artistas); sem imagem, o C nas cores do cartão. */
    private fun cover(image: Bitmap?, x: Float, y: Float, size: Float, round: Boolean = false, shadow: Boolean = false) {
        val radius = if (round) size / 2 else size * 0.035f
        if (shadow) {
            val paint = Paint(Paint.ANTI_ALIAS_FLAG)
            paint.color = BLACK
            paint.setShadowLayer(size * 0.09f, 0f, size * 0.03f, alpha(BLACK, 0.45f))
            roundRect(x, y, size, size, radius, paint)
        }
        canvas.save()
        canvas.clipPath(Path().apply { addRoundRect(x, y, x + size, y + size, radius, radius, Path.Direction.CW) })
        if (image != null) {
            coverImage(canvas, image, x, y, size, size)
        } else {
            fill.shader = LinearGradient(x, y, x + size, y + size, palette.colors[0], palette.colors[1], Shader.TileMode.CLAMP)
            canvas.drawRect(x, y, x + size, y + size, fill)
            fill.shader = null
            logoMark(x + size / 2, y + size / 2, size * 0.62f, WHITE, WHITE)
        }
        canvas.restore()
    }

    /** Imagem preenchendo a área, cortada no centro. */
    private fun coverImage(target: Canvas, image: Bitmap, x: Float, y: Float, w: Float, h: Float) {
        val fit = max(w / image.width, h / image.height)
        val sw = (w / fit).roundToInt().coerceIn(1, image.width)
        val sh = (h / fit).roundToInt().coerceIn(1, image.height)
        val left = (image.width - sw) / 2
        val top = (image.height - sh) / 2
        target.drawBitmap(image, Rect(left, top, left + sw, top + sh), RectF(x, y, x + w, y + h), imagePaint)
    }

    // ------------------------------------------------------------------
    // Artes (preenchem de 0 a `h`; `cy` é o centro da capa)
    // ------------------------------------------------------------------

    private fun paintArt(h: Float, cy: Float = h / 2) {
        if (onCover) return
        val random = SeededRandom(data.month + options.art.id)
        canvas.save()
        canvas.clipRect(0f, 0f, W, h)
        when (options.art) {
            CardArt.VINYL -> drawVinyl(h, cy, random)
            CardArt.EQUALIZER -> drawEqualizer(h)
            CardArt.MOSAIC -> drawMosaic(h, random)
            CardArt.WAVES -> drawWaves(h, random)
            CardArt.GLOW -> drawGlow(h, random)
            CardArt.COVER -> Unit
        }
        canvas.restore()
        fill.shader = null
        stroke.shader = null
    }

    /** Arcos concêntricos abertos, como o C do ícone, cada um virado para um lado. */
    private fun drawVinyl(h: Float, cy: Float, random: SeededRandom) {
        val step = 66f
        val order = intArrayOf(0, 1, 0, 2)
        var start = random.next() * TAU
        val reach = hypot(CENTER, max(cy, h - cy)) + step
        stroke.strokeWidth = step * 0.6f
        stroke.strokeCap = Paint.Cap.ROUND
        var r = 70f
        var i = 0
        while (r < reach) {
            stroke.color = palette.colors[order[i % 4]]
            canvas.drawArc(circle(CENTER, cy, r), degrees(start + 0.5f), degrees(TAU - 1f), false, stroke)
            start += 0.55f + random.next() * 0.7f
            r += step
            i++
        }
    }

    /** Uma barra por dia do mês, com a altura dos minutos ouvidos, espelhada em cima e embaixo. */
    private fun drawEqualizer(h: Float) {
        val days = data.days
        if (days.isEmpty()) return
        val top = max(1, days.max()).toFloat()
        val slot = W / days.size
        days.forEachIndexed { i, value ->
            val up = h * (0.14f + 0.62f * sqrt(value / top))
            val down = h * (0.1f + 0.3f * sqrt(days[days.size - 1 - i] / top))
            val x = i * slot + slot * 0.14f
            val w = slot * 0.72f
            fill.shader = null
            fill.color = mixColors(palette.colors[1], palette.colors[2], i.toFloat() / days.size)
            roundRect(x, -w, w, down + w, w / 2)
            fill.color = BLACK
            fill.shader = LinearGradient(0f, h - up, 0f, h, palette.colors[0], mixColors(palette.colors[0], palette.colors[1], 0.3f), Shader.TileMode.CLAMP)
            roundRect(x, h - up, w, up + w, w / 2)
        }
    }

    /** Azulejos com quartos de círculo, meias-luas, discos e faixas. */
    private fun drawMosaic(h: Float, random: SeededRandom) {
        val tile = W / 6
        val t = tile / 2
        val tones = palette.colors + mixColors(palette.bg, palette.fg, 0.1f)
        stroke.strokeCap = Paint.Cap.BUTT
        for (row in 0 until ceil(h / tile).toInt()) for (col in 0 until 6) {
            val back = random.next(tones.size)
            val front = (back + 1 + random.next(tones.size - 1)) % tones.size
            val kind = random.next(5)
            val turn = random.next(4)
            canvas.save()
            canvas.translate(col * tile + t, row * tile + t)
            canvas.rotate(turn * 90f)
            canvas.clipRect(-t - 0.5f, -t - 0.5f, t + 0.5f, t + 0.5f)
            fill.color = tones[back]
            canvas.drawRect(-t - 1, -t - 1, t + 1, t + 1, fill)
            fill.color = tones[front]
            stroke.color = tones[front]
            when (kind) {
                // Quarto de círculo.
                0 -> canvas.drawArc(circle(-t, -t, tile), 0f, 90f, true, fill)
                // Duas meias-luas empilhadas.
                1 -> {
                    canvas.drawArc(circle(0f, -t, t), 0f, 180f, true, fill)
                    canvas.drawArc(circle(0f, 0f, t), 0f, 180f, true, fill)
                }
                // Disco.
                2 -> {
                    canvas.drawCircle(0f, 0f, t * 0.74f, fill)
                    fill.color = tones[back]
                    canvas.drawCircle(0f, 0f, t * 0.26f, fill)
                }
                3 -> for (i in 0 until 4) canvas.drawRect(-t + i * tile / 4, -t - 1, -t + i * tile / 4 + tile / 8, t + 1, fill)
                else -> {
                    stroke.strokeWidth = tile / 7
                    for (r in floatArrayOf(0.3f, 0.6f, 0.9f)) canvas.drawArc(circle(-t, t, tile * r), -90f, 90f, false, stroke)
                }
            }
            canvas.restore()
        }
    }

    /** Fita de linhas grossas ondulando de um lado ao outro. */
    private fun drawWaves(h: Float, random: SeededRandom) {
        val phase = random.next() * TAU
        val bend = 0.8f + random.next() * 0.5f
        val lines = 30
        stroke.strokeWidth = h * 0.038f
        stroke.strokeCap = Paint.Cap.BUTT
        stroke.strokeJoin = Paint.Join.ROUND
        stroke.color = BLACK
        val path = Path()
        for (i in 0 until lines) {
            val p = i / (lines - 1f)
            val tone = if (p < 0.5f) mixColors(palette.colors[2], palette.colors[0], p * 2) else mixColors(palette.colors[0], palette.colors[1], (p - 0.5f) * 2)
            path.rewind()
            for (x in -40..CARD_WIDTH + 40 step 12) {
                val u = x / W
                val y = h * (-0.1f + 1.25f * p) +
                    sin(u * TAU * bend + phase + p * 1.9f) * h * 0.15f * (0.5f + p) +
                    sin(u * PI.toFloat() * 3.4f + phase * 2 - p * 3) * h * 0.055f
                if (x == -40) path.moveTo(x.toFloat(), y) else path.lineTo(x.toFloat(), y)
            }
            // As linhas alternam o lado escuro: dá o volume da fita.
            stroke.shader = LinearGradient(
                0f, 0f, W, 0f,
                intArrayOf(mixColors(tone, palette.bg, 0.65f * (i % 2)), tone, mixColors(tone, BLACK, 0.35f * ((i + 1) % 2))),
                null, Shader.TileMode.CLAMP,
            )
            canvas.drawPath(path, stroke)
        }
    }

    /** Manchas de luz coloridas que se misturam e somem no fundo. */
    private fun drawGlow(h: Float, random: SeededRandom) {
        fill.color = BLACK
        fun spot(x: Float, y: Float, r: Float, color: Int) {
            fill.shader = RadialGradient(
                x * W, y * h, r * W,
                intArrayOf(alpha(color, 0.95f), alpha(color, 0.5f), alpha(color, 0f)),
                floatArrayOf(0f, 0.45f, 1f), Shader.TileMode.CLAMP,
            )
            canvas.drawRect(0f, 0f, W, h, fill)
        }
        val third = 0.45f + random.next() * 0.2f
        val fourth = 0.2f + random.next() * 0.6f
        spot(0.12f, 0.2f, 0.8f, palette.colors[0])
        spot(0.95f, 0.3f, 0.75f, palette.colors[1])
        spot(third, 0.85f, 0.62f, palette.colors[2])
        spot(fourth, 0.05f, 0.5f, palette.colors[1])
        fill.shader = LinearGradient(0f, h * 0.62f, 0f, h, alpha(palette.bg, 0f), palette.bg, Shader.TileMode.CLAMP)
        canvas.drawRect(0f, h * 0.62f, W, h + 2, fill)
    }

    /** Capa desfocada no cartão inteiro: reduz pela metade até sobrar só a mancha e amplia de volta. */
    private fun drawBlurredCover(image: Bitmap?) {
        fill.color = BLACK
        if (image != null) {
            var current: Bitmap = image
            for (size in intArrayOf(384, 192, 96, 48, 24, 12, 24, 48, 96, 192)) {
                val step = Bitmap.createBitmap(size, size, Bitmap.Config.ARGB_8888)
                coverImage(Canvas(step), current, 0f, 0f, size.toFloat(), size.toFloat())
                current = step
            }
            coverImage(canvas, current, 0f, 0f, W, height)
        } else {
            fill.shader = LinearGradient(0f, 0f, W, height, palette.colors[0], palette.colors[1], Shader.TileMode.CLAMP)
            canvas.drawRect(0f, 0f, W, height, fill)
        }
        fill.shader = LinearGradient(
            0f, 0f, 0f, height,
            intArrayOf(alpha(BLACK, 0.28f), alpha(BLACK, 0.52f), alpha(BLACK, 0.78f)),
            floatArrayOf(0f, 0.45f, 1f), Shader.TileMode.CLAMP,
        )
        canvas.drawRect(0f, 0f, W, height, fill)
        fill.shader = null
    }

    private companion object {
        val typefaces = java.util.concurrent.ConcurrentHashMap<Int, Typeface>()

        fun typeface(weight: Int) = typefaces.getOrPut(weight) { Typeface.create(Typeface.SANS_SERIF, weight, false) }

        fun degrees(radians: Float) = (radians * 180 / PI).toFloat()
    }
}
