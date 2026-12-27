package app.criol.playback

import androidx.annotation.OptIn
import androidx.media3.common.C
import androidx.media3.common.audio.AudioProcessor
import androidx.media3.common.audio.BaseAudioProcessor
import androidx.media3.common.util.UnstableApi
import java.nio.ByteBuffer
import java.nio.ByteOrder
import kotlin.math.PI
import kotlin.math.cos
import kotlin.math.pow
import kotlin.math.roundToInt
import kotlin.math.sin
import kotlin.math.sqrt

/** Equalizador de 10 faixas: as mesmas frequências e predefinições do desktop (player/equalizer.ts). */
object Equalizer {
    val FREQUENCIES = intArrayOf(32, 64, 125, 250, 500, 1000, 2000, 4000, 8000, 16000)
    const val MAX_DB = 12f

    data class Preset(val id: String, val name: String, val bands: List<Float>)

    val PRESETS = listOf(
        Preset("flat", "Plano", listOf(0f, 0f, 0f, 0f, 0f, 0f, 0f, 0f, 0f, 0f)),
        Preset("bass", "Mais graves", listOf(6f, 5f, 4f, 2f, 0f, 0f, 0f, 0f, 0f, 0f)),
        Preset("treble", "Mais agudos", listOf(0f, 0f, 0f, 0f, 0f, 1f, 2f, 4f, 5f, 6f)),
        Preset("vocal", "Voz", listOf(-2f, -2f, -1f, 1f, 3f, 4f, 3f, 1f, 0f, -1f)),
        Preset("rock", "Rock", listOf(4f, 3f, 2f, 0f, -1f, -1f, 1f, 2f, 3f, 4f)),
        Preset("pop", "Pop", listOf(-1f, 0f, 2f, 3f, 4f, 3f, 1f, 0f, -1f, -1f)),
        Preset("jazz", "Jazz", listOf(3f, 2f, 1f, 2f, -1f, -1f, 0f, 1f, 2f, 3f)),
        Preset("electronic", "Eletrônica", listOf(5f, 4f, 1f, 0f, -2f, 1f, 0f, 1f, 4f, 5f)),
        Preset("hiphop", "Hip-hop", listOf(5f, 4f, 1f, 2f, -1f, -1f, 1f, 1f, 2f, 3f)),
        Preset("classical", "Clássica", listOf(4f, 3f, 2f, 1f, -1f, -1f, 0f, 2f, 3f, 4f)),
        Preset("acoustic", "Acústico", listOf(3f, 3f, 2f, 1f, 1f, 1f, 2f, 2f, 2f, 1f)),
        Preset("loudness", "Volume baixo", listOf(5f, 4f, 0f, 0f, -2f, 0f, -1f, 0f, 4f, 2f)),
    )

    /** Qual predefinição bate com as faixas, ou null (personalizado). */
    fun matchPreset(bands: List<Float>): Preset? =
        PRESETS.firstOrNull { p -> p.bands.indices.all { kotlin.math.abs(p.bands[it] - bands.getOrElse(it) { 0f }) < 0.05f } }

    /** Garante 10 faixas dentro dos limites. */
    fun normalize(bands: List<Float>): List<Float> =
        FREQUENCIES.indices.map { i -> bands.getOrElse(i) { 0f }.takeIf { it.isFinite() }?.coerceIn(-MAX_DB, MAX_DB) ?: 0f }

    /** O que o processador usa agora (trocado inteiro quando a configuração muda). */
    data class Config(val enabled: Boolean, val bands: List<Float>, val preamp: Float)

    @Volatile
    var config = Config(false, List(10) { 0f }, 0f)
}

/**
 * Filtros do equalizador aplicados ao som decodificado, antes de ir para a saída. Vale para
 * qualquer aparelho (não depende do equalizador do sistema) e para os dois players da
 * transição suave. Desligado, só copia o som.
 */
@OptIn(UnstableApi::class)
class EqualizerProcessor : BaseAudioProcessor() {
    private var channels = 0
    private var float = false
    private var applied: Equalizer.Config? = null
    private var sampleRate = 0

    // Coeficientes (normalizados por a0) e estados por faixa e canal (Direct Form I).
    private val b0 = DoubleArray(10)
    private val b1 = DoubleArray(10)
    private val b2 = DoubleArray(10)
    private val a1 = DoubleArray(10)
    private val a2 = DoubleArray(10)
    private var x1 = Array(0) { DoubleArray(10) }
    private var x2 = Array(0) { DoubleArray(10) }
    private var y1 = Array(0) { DoubleArray(10) }
    private var y2 = Array(0) { DoubleArray(10) }
    private var preampGain = 1.0

    override fun onConfigure(inputAudioFormat: AudioProcessor.AudioFormat): AudioProcessor.AudioFormat {
        if (inputAudioFormat.encoding != C.ENCODING_PCM_16BIT && inputAudioFormat.encoding != C.ENCODING_PCM_FLOAT) {
            throw AudioProcessor.UnhandledAudioFormatException(inputAudioFormat)
        }
        return inputAudioFormat
    }

    override fun onFlush() {
        channels = inputAudioFormat.channelCount
        float = inputAudioFormat.encoding == C.ENCODING_PCM_FLOAT
        sampleRate = inputAudioFormat.sampleRate
        x1 = Array(channels) { DoubleArray(10) }
        x2 = Array(channels) { DoubleArray(10) }
        y1 = Array(channels) { DoubleArray(10) }
        y2 = Array(channels) { DoubleArray(10) }
        applied = null
    }

    override fun onReset() {
        channels = 0
        applied = null
    }

    private fun updateCoefficients(config: Equalizer.Config) {
        applied = config
        preampGain = 10.0.pow(config.preamp / 20.0)
        val nyquist = sampleRate / 2.0
        for (i in 0 until 10) {
            val f = Equalizer.FREQUENCIES[i].toDouble().coerceAtMost(nyquist * 0.9)
            val gain = config.bands.getOrElse(i) { 0f }.toDouble()
            val a = 10.0.pow(gain / 40.0)
            val w = 2 * PI * f / sampleRate
            val cw = cos(w)
            val sw = sin(w)
            val q = 1.1
            val alpha = sw / (2 * q)
            val nb0: Double
            val nb1: Double
            val nb2: Double
            val na0: Double
            val na1: Double
            val na2: Double
            when (i) {
                0 -> { // grave: prateleira baixa
                    val s = 2 * sqrt(a) * alpha
                    nb0 = a * ((a + 1) - (a - 1) * cw + s)
                    nb1 = 2 * a * ((a - 1) - (a + 1) * cw)
                    nb2 = a * ((a + 1) - (a - 1) * cw - s)
                    na0 = (a + 1) + (a - 1) * cw + s
                    na1 = -2 * ((a - 1) + (a + 1) * cw)
                    na2 = (a + 1) + (a - 1) * cw - s
                }
                9 -> { // agudo: prateleira alta
                    val s = 2 * sqrt(a) * alpha
                    nb0 = a * ((a + 1) + (a - 1) * cw + s)
                    nb1 = -2 * a * ((a - 1) + (a + 1) * cw)
                    nb2 = a * ((a + 1) + (a - 1) * cw - s)
                    na0 = (a + 1) - (a - 1) * cw + s
                    na1 = 2 * ((a - 1) - (a + 1) * cw)
                    na2 = (a + 1) - (a - 1) * cw - s
                }
                else -> { // pico
                    nb0 = 1 + alpha * a
                    nb1 = -2 * cw
                    nb2 = 1 - alpha * a
                    na0 = 1 + alpha / a
                    na1 = -2 * cw
                    na2 = 1 - alpha / a
                }
            }
            b0[i] = nb0 / na0
            b1[i] = nb1 / na0
            b2[i] = nb2 / na0
            a1[i] = na1 / na0
            a2[i] = na2 / na0
        }
    }

    override fun queueInput(inputBuffer: ByteBuffer) {
        val remaining = inputBuffer.remaining()
        if (remaining == 0) return
        val out = replaceOutputBuffer(remaining)
        val config = Equalizer.config
        if (!config.enabled || channels == 0) {
            out.put(inputBuffer)
            out.flip()
            return
        }
        if (config !== applied) updateCoefficients(config)
        val input = inputBuffer.order(ByteOrder.nativeOrder())
        out.order(ByteOrder.nativeOrder())
        var ch = 0
        if (float) {
            while (input.remaining() >= 4) {
                out.putFloat(filter(input.getFloat().toDouble(), ch).coerceIn(-1.0, 1.0).toFloat())
                ch = (ch + 1) % channels
            }
        } else {
            while (input.remaining() >= 2) {
                val v = filter(input.getShort() / 32768.0, ch)
                out.putShort((v * 32767.0).roundToInt().coerceIn(-32768, 32767).toShort())
                ch = (ch + 1) % channels
            }
        }
        out.flip()
    }

    private fun filter(sample: Double, ch: Int): Double {
        var x = sample * preampGain
        val sx1 = x1[ch]
        val sx2 = x2[ch]
        val sy1 = y1[ch]
        val sy2 = y2[ch]
        for (i in 0 until 10) {
            val y = b0[i] * x + b1[i] * sx1[i] + b2[i] * sx2[i] - a1[i] * sy1[i] - a2[i] * sy2[i]
            sx2[i] = sx1[i]
            sx1[i] = x
            sy2[i] = sy1[i]
            sy1[i] = y
            x = y
        }
        return x
    }
}
