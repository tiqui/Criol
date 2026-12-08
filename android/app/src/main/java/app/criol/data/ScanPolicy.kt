package app.criol.data

/**
 * Decide se abrir o app precisa varrer as pastas.
 *
 * O contador de mudanças do Android vale para o aparelho inteiro: uma foto ou um áudio do
 * WhatsApp já o altera. Por isso, quando ele muda, quem responde é a impressão digital das
 * músicas das pastas escolhidas ([AudioSnapshot]), que só muda se uma delas mudar.
 */
object ScanPolicy {
    /** O que se sabe das músicas das pastas em relação à última varredura. */
    enum class Audio {
        UNCHANGED,
        CHANGED,

        /** Dá para saber, mas a última varredura não guardou com o que comparar. */
        UNRECORDED,

        /** Não dá para saber: sem permissão, ou o índice do Android não cobre as pastas. */
        UNAVAILABLE,
    }

    /**
     * Mesmo sem música nova, uma varredura por dia acha o que o índice não mostra
     * (letras, imagens de capa, pastas com .nomedia).
     */
    const val FULL_SCAN_EVERY_MS = 24 * 60 * 60 * 1000L

    /** Sem como saber se algo mudou, não varre a cada abertura. */
    const val BLIND_SCAN_EVERY_MS = 6 * 60 * 60 * 1000L

    fun shouldScan(
        hasLibrary: Boolean,
        sameFolders: Boolean,
        deviceUnchanged: Boolean,
        sinceLastScanMs: Long,
        /** Consulta o índice do Android; só é chamado quando o resto não basta para decidir. */
        audio: () -> Audio,
    ): Boolean {
        if (!hasLibrary || !sameFolders) return true
        if (deviceUnchanged) return false
        // Relógio do aparelho voltou: trata como vencido.
        fun due(interval: Long) = sinceLastScanMs < 0 || sinceLastScanMs >= interval
        return when (audio()) {
            Audio.CHANGED, Audio.UNRECORDED -> true
            Audio.UNCHANGED -> due(FULL_SCAN_EVERY_MS)
            Audio.UNAVAILABLE -> due(BLIND_SCAN_EVERY_MS)
        }
    }
}

/**
 * Retrato das músicas que o índice do Android tem dentro de algumas pastas. [fingerprint] só
 * muda se um arquivo delas for criado, apagado, movido ou alterado, e não depende da ordem.
 */
class AudioSnapshot private constructor(val fingerprint: String, private val keys: Set<String>) {

    /** Se o índice não conhece quase todas as músicas, ele não serve para dizer que nada mudou. */
    fun covers(songKeys: List<String?>): Boolean =
        songKeys.isNotEmpty() && songKeys.count { it != null && it in keys } >= songKeys.size * MIN_COVERAGE

    /** [prefixes]: pastas no formato das chaves ("primary:music/"), em minúsculas. */
    class Builder(private val prefixes: List<String>) {
        private val keys = HashSet<String>()
        private var sum = 0L
        private var xor = 0L

        fun add(key: String, size: Long, modified: Long) {
            if (prefixes.none { key.startsWith(it) } || !keys.add(key)) return
            var h = -0x340d631b7bdddcdbL // FNV-1a de 64 bits
            for (ch in key) h = (h xor ch.code.toLong()) * 0x100000001b3L
            h = (h xor size) * 0x100000001b3L
            h = (h xor modified) * 0x100000001b3L
            sum += h
            xor = xor xor h
        }

        fun build() = AudioSnapshot("${keys.size}-${sum.toULong().toString(16)}-${xor.toULong().toString(16)}", keys)
    }

    companion object {
        private const val MIN_COVERAGE = 0.9

        /** "primary:Music" vira "primary:music/"; a raiz ("primary:") já termina certo. */
        fun prefixFor(treeDocumentId: String): String =
            treeDocumentId.lowercase().let { if (it.endsWith(":") || it.endsWith("/")) it else "$it/" }
    }
}
