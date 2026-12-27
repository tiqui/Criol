package app.criol.playback

import android.content.Context
import android.os.Handler
import android.os.Looper
import androidx.annotation.OptIn
import androidx.media3.common.AudioAttributes
import androidx.media3.common.C
import androidx.media3.common.MediaItem
import androidx.media3.common.Player
import androidx.media3.common.util.UnstableApi
import androidx.media3.exoplayer.DefaultRenderersFactory
import androidx.media3.exoplayer.ExoPlayer
import androidx.media3.exoplayer.RenderersFactory
import androidx.media3.exoplayer.audio.AudioSink
import androidx.media3.exoplayer.audio.DefaultAudioSink
import app.criol.Graph
import app.criol.data.Settings
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.Job
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlin.math.PI
import kotlin.math.sin

/** Players do Criol: o som passa pelo equalizador antes de sair. */
@OptIn(UnstableApi::class)
fun criolRenderersFactory(context: Context): RenderersFactory = object : DefaultRenderersFactory(context) {
    override fun buildAudioSink(context: Context, enableFloatOutput: Boolean, enableAudioTrackPlaybackParams: Boolean): AudioSink =
        DefaultAudioSink.Builder(context)
            .setAudioProcessors(arrayOf(EqualizerProcessor()))
            .setEnableFloatOutput(enableFloatOutput)
            .setEnableAudioTrackPlaybackParams(enableAudioTrackPlaybackParams)
            .build()
}

val MUSIC_ATTRIBUTES: AudioAttributes = AudioAttributes.Builder()
    .setUsage(C.USAGE_MEDIA)
    .setContentType(C.AUDIO_CONTENT_TYPE_MUSIC)
    .build()

/**
 * Som do player, dentro do serviço: volume igual (ReplayGain), equalizador e transição suave.
 *
 * Transição suave: o player principal continua sendo o único da sessão (notificação, widget,
 * fila). Perto do fim da música, um segundo player ("cauda") é preparado com a mesma música no
 * ponto em que a transição começa. Na hora, a cauda toca o fim dela enquanto o principal já pula
 * para a próxima; uma some e a outra sobe.
 */
@OptIn(UnstableApi::class)
class SoundController(
    private val context: Context,
    private val player: ExoPlayer,
    private val renderers: RenderersFactory,
) {
    private val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val handler = Handler(Looper.getMainLooper())
    private var settings: Settings = Graph.settings.value

    /** Volume igual da música atual (já limitado a 1: o volume do player não passa disso). */
    private var gain = 1f
    private var gainJob: Job? = null

    private var tail: ExoPlayer? = null
    /** Música (índice + id) para a qual a cauda foi preparada. */
    private var tailKey: String? = null
    private var tailStartMs = 0L
    private var triggerPosted = false
    private var fading = false
    private var fadeStart = 0L
    private var fadeMs = 0L
    private var tailGain = 1f
    private var trigger: Runnable? = null
    /** Música em que a transição foi abandonada (cauda pronta tarde demais): acaba normalmente. */
    private var skippedKey: String? = null

    private val poll = object : Runnable {
        override fun run() {
            check()
            if (player.isPlaying) handler.postDelayed(this, 200)
        }
    }

    private val listener = object : Player.Listener {
        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            skippedKey = null
            updateGain()
            if (!fading) releaseTail()
        }

        override fun onIsPlayingChanged(isPlaying: Boolean) {
            handler.removeCallbacks(poll)
            if (isPlaying) handler.post(poll)
            else if (player.playbackState != Player.STATE_BUFFERING) {
                // Pausou, acabou ou perdeu o foco do áudio (ligação): a cauda não fica tocando
                // sozinha. Carregando a próxima no meio da transição, a cauda continua.
                finishFade()
                releaseTail()
            }
        }

        override fun onPositionDiscontinuity(oldPosition: Player.PositionInfo, newPosition: Player.PositionInfo, reason: Int) {
            if (reason == Player.DISCONTINUITY_REASON_SEEK && !fading) {
                skippedKey = null
                releaseTail()
            }
        }
    }

    init {
        player.addListener(listener)
        scope.launch {
            Graph.settings.settings.collect { s ->
                val gainChanged = s.replayGainMode != settings.replayGainMode || s.replayGainPreamp != settings.replayGainPreamp ||
                    s.replayGainFallback != settings.replayGainFallback || s.replayGainClip != settings.replayGainClip
                settings = s
                Equalizer.config = Equalizer.Config(s.eqEnabled, Equalizer.normalize(s.eqBands), s.eqPreamp)
                if (gainChanged) updateGain()
                if (!s.crossfadeEnabled && !fading) releaseTail()
            }
        }
        updateGain()
        if (player.isPlaying) handler.post(poll)
    }

    // ------------------------------------------------------------------
    // Volume igual
    // ------------------------------------------------------------------

    private suspend fun gainFor(item: MediaItem?): Float {
        if (item == null || settings.replayGainMode == "off") return 1f
        val uri = item.localConfiguration?.uri?.toString() ?: return 1f
        val info = withContext(Dispatchers.IO) { ReplayGain.info(context, item.mediaId, uri) }
        return ReplayGain.factor(info, settings).coerceAtMost(1f)
    }

    private fun updateGain() {
        gainJob?.cancel()
        val item = player.currentMediaItem
        gainJob = scope.launch {
            gain = gainFor(item)
            if (!fading) player.volume = gain
            // Já lê a próxima, para a transição não esperar o arquivo.
            if (player.hasNextMediaItem()) runCatching { gainFor(player.getMediaItemAt(player.nextMediaItemIndex)) }
        }
    }

    // ------------------------------------------------------------------
    // Transição suave
    // ------------------------------------------------------------------

    private fun currentKey() = "${player.currentMediaItemIndex}:${player.currentMediaItem?.mediaId}"

    private fun check() {
        if (fading) {
            stepFade()
            return
        }
        val s = settings
        if (!s.crossfadeEnabled || !player.isPlaying || player.repeatMode == Player.REPEAT_MODE_ONE || !player.hasNextMediaItem() ||
            Graph.player.state.value.sleepAtEndOfTrack
        ) {
            releaseTail()
            return
        }
        val duration = player.duration
        if (duration == C.TIME_UNSET || duration <= 0) return
        val fade = s.crossfadeSeconds.coerceIn(1, 12) * 1000L
        if (duration < fade * 2 + 5000) return
        val current = player.currentMediaItem ?: return
        val next = player.getMediaItemAt(player.nextMediaItemIndex)
        if (s.crossfadeSkipAlbums && sameAlbum(current, next)) return
        val remaining = duration - player.currentPosition
        if (remaining > fade + 3000 || skippedKey == currentKey()) return
        if (tailKey != currentKey()) prepareTail(current, duration - fade)
        val t = tail ?: return
        if (!triggerPosted && t.playbackState == Player.STATE_READY && remaining <= fade + 400) {
            triggerPosted = true
            val r = Runnable { startFade(fade) }
            trigger = r
            handler.postDelayed(r, (remaining - fade).coerceAtLeast(0))
        }
    }

    private fun sameAlbum(a: MediaItem, b: MediaItem): Boolean {
        val lib = Graph.library.current
        val x = lib.songsById[a.mediaId] ?: return false
        val y = lib.songsById[b.mediaId] ?: return false
        return x.albumId == y.albumId
    }

    private fun prepareTail(item: MediaItem, startMs: Long) {
        releaseTail()
        if (item.localConfiguration == null) return
        tailKey = currentKey()
        tailStartMs = startMs
        tail = ExoPlayer.Builder(context, renderers)
            .setAudioAttributes(MUSIC_ATTRIBUTES, false)
            .build()
            .apply {
                volume = gain
                setMediaItem(item, startMs)
                playWhenReady = false
                prepare()
            }
    }

    private fun startFade(ms: Long) {
        val t = tail
        trigger = null
        // A pessoa pulou, pausou ou voltou nesse meio-tempo, ou a cauda ficou pronta tarde demais
        // (repetiria um pedaço): deixa a música acabar normalmente.
        val pos = player.currentPosition
        if (t != null && tailKey == currentKey() && pos > tailStartMs + 1500) skippedKey = tailKey
        if (t == null || tailKey != currentKey() || !player.isPlaying || pos < tailStartMs - 600 || pos > tailStartMs + 1500) {
            releaseTail()
            return
        }
        fading = true
        fadeStart = System.currentTimeMillis()
        fadeMs = ms
        tailGain = gain
        t.play()
        player.volume = 0f
        player.seekToNextMediaItem()
        handler.removeCallbacks(poll)
        handler.post(poll)
    }

    private fun curve(x: Float, rising: Boolean): Float {
        val v = if (rising) x else 1f - x
        return if (settings.crossfadeCurve == "linear") v else sin(v * PI.toFloat() / 2f)
    }

    private fun stepFade() {
        val x = ((System.currentTimeMillis() - fadeStart).toFloat() / fadeMs).coerceIn(0f, 1f)
        tail?.volume = tailGain * curve(x, false)
        player.volume = gain * curve(x, true)
        if (x >= 1f || tail?.playbackState == Player.STATE_ENDED) finishFade()
    }

    private fun finishFade() {
        if (!fading) return
        fading = false
        player.volume = gain
        releaseTail()
    }

    private fun releaseTail() {
        trigger?.let { handler.removeCallbacks(it) }
        trigger = null
        tail?.release()
        tail = null
        tailKey = null
        triggerPosted = false
    }

    fun release() {
        handler.removeCallbacksAndMessages(null)
        player.removeListener(listener)
        fading = false
        releaseTail()
        scope.cancel()
    }
}
