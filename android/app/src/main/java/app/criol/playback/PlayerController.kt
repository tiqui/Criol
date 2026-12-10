package app.criol.playback

import android.content.ComponentName
import android.content.Context
import android.net.Uri
import androidx.core.content.ContextCompat
import androidx.media3.common.MediaItem
import androidx.media3.common.MediaMetadata
import androidx.media3.common.PlaybackParameters
import androidx.media3.common.Player
import android.os.Bundle
import androidx.media3.common.C
import androidx.media3.session.MediaController
import androidx.media3.session.SessionCommand
import androidx.media3.session.SessionToken
import app.criol.data.LibraryRepository
import app.criol.data.QueueSnapshot
import app.criol.data.QueueStore
import app.criol.data.SettingsStore
import app.criol.data.Song
import app.criol.data.UserDataStore
import app.criol.insights.ListenEntry
import app.criol.insights.ListeningStore
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.delay
import app.criol.data.albumCountLabel
import app.criol.data.songCountLabel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.drop
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.first
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import java.io.File

data class PlayerState(
    val connected: Boolean = false,
    val queue: List<Song> = emptyList(),
    val index: Int = -1,
    val isPlaying: Boolean = false,
    val isBuffering: Boolean = false,
    val durationMs: Long = 0,
    val shuffled: Boolean = false,
    val repeatMode: Int = Player.REPEAT_MODE_OFF,
    val speed: Float = 1f,
    val sleepTimerEnd: Long? = null,
    val sleepAtEndOfTrack: Boolean = false,
    /** Música-semente do "Rádio da música" tocando agora (null = fila comum). */
    val radio: Song? = null,
) {
    val current: Song? get() = queue.getOrNull(index)
    val hasNext: Boolean get() = index < queue.size - 1 || repeatMode != Player.REPEAT_MODE_OFF
}

/**
 * Ponte entre a UI e o [PlaybackService]. Mantém a fila espelhada em [state],
 * conta reproduções, salva/restaura a fila e controla o timer de sono.
 */
class PlayerController(
    private val context: Context,
    private val library: LibraryRepository,
    private val userData: UserDataStore,
    private val settings: SettingsStore,
    private val queueStore: QueueStore,
    private val listening: ListeningStore,
    private val scope: CoroutineScope,
) {
    private var controller: MediaController? = null
    private var connecting = false
    private val pending = mutableListOf<(MediaController) -> Unit>()

    private val _state = MutableStateFlow(PlayerState())
    val state: StateFlow<PlayerState> = _state.asStateFlow()

    private val _position = MutableStateFlow(0L)
    val position: StateFlow<Long> = _position.asStateFlow()

    /**
     * Só o id da música atual. As listas usam isto para marcar a faixa tocando: assim não
     * recompõem a cada play/pause, buffering ou mudança de velocidade.
     */
    val currentId: StateFlow<String?> = _state.map { it.current?.id }
        .stateIn(scope, SharingStarted.Eagerly, null)

    /** Gravações em disco em ordem, uma de cada vez. */
    private val io = Dispatchers.IO.limitedParallelism(1)
    private var lastSavedQueue: QueueSnapshot? = null

    /**
     * A fila na tela segue a ordem de reprodução. No aleatório ela difere da fila física do
     * player: [order] leva da posição na tela para o índice físico, e [displayOf] faz o caminho
     * de volta.
     */
    private var order = IntArray(0)
    private var displayOf = IntArray(0)
    private var physicalIds: List<String> = emptyList()
    private var radioSeed: Song? = null
    private var counted = false
    private var listenedMs = 0L
    private var lastTickPos = -1L
    private var lastSave = 0L

    // Escuta em andamento para o histórico (perfil, daylist e mixes).
    private var sessionSong: Song? = null
    private var sessionStart = 0L
    private var sessionId = java.util.UUID.randomUUID().toString()

    fun connect() {
        if (controller != null || connecting) return
        connecting = true
        val token = SessionToken(context, ComponentName(context, PlaybackService::class.java))
        val future = MediaController.Builder(context, token).buildAsync()
        future.addListener({
            connecting = false
            val c = runCatching { future.get() }.getOrNull() ?: return@addListener
            controller = c
            c.addListener(listener)
            _state.update { it.copy(connected = true) }
            refreshQueue()
            refreshFlags()
            val restore = restoreIfNeeded(c)
            restoreJob = restore
            // Comandos feitos antes da conexão (ex.: botão do widget com o app fechado)
            // só rodam depois que a fila salva foi restaurada.
            scope.launch {
                restore.join()
                pending.toList().forEach { it(c) }
                pending.clear()
            }
        }, ContextCompat.getMainExecutor(context))

        scope.launch { ticker() }
        // Atualiza as faixas da fila quando a biblioteca é reescaneada.
        scope.launch { library.library.drop(1).collect { refreshQueue() } }
    }

    private var restoreJob: Job? = null

    private fun withController(block: (MediaController) -> Unit) {
        val c = controller
        val restoring = restoreJob?.takeIf { it.isActive }
        when {
            c == null -> {
                pending += block
                connect()
            }
            restoring != null -> scope.launch { restoring.join(); block(c) }
            else -> block(c)
        }
    }

    // ------------------------------------------------------------------
    // Estado
    // ------------------------------------------------------------------

    private val listener = object : Player.Listener {
        override fun onEvents(player: Player, events: Player.Events) {
            if (events.containsAny(
                    Player.EVENT_TIMELINE_CHANGED,
                    Player.EVENT_MEDIA_ITEM_TRANSITION,
                    Player.EVENT_SHUFFLE_MODE_ENABLED_CHANGED,
                )
            ) {
                refreshQueue()
            }
            refreshFlags()
            if (events.contains(Player.EVENT_REPEAT_MODE_CHANGED)) maybeAutoDj()
            if (events.contains(Player.EVENT_IS_PLAYING_CHANGED) && !player.isPlaying) saveSnapshot()
        }

        override fun onMediaItemTransition(mediaItem: MediaItem?, reason: Int) {
            // Também dispara ao repetir a mesma faixa: cada volta é uma escuta.
            commitListen()
            counted = false
            listenedMs = 0
            lastTickPos = -1
            _position.value = 0
            if (reason == Player.MEDIA_ITEM_TRANSITION_REASON_AUTO && _state.value.sleepAtEndOfTrack) {
                controller?.pause()
                _state.update { it.copy(sleepAtEndOfTrack = false) }
            }
            saveSnapshot()
        }
    }

    private fun refreshQueue() {
        val c = controller ?: return
        val lib = library.current
        val n = c.mediaItemCount
        val physical = (0 until n).map { i ->
            val item = c.getMediaItemAt(i)
            lib.songsById[item.mediaId] ?: stubSong(item)
        }
        physicalIds = physical.map { it.id }
        setOrder(playOrder(c, n))
        _state.update { it.copy(queue = order.map { physical[it] }, index = displayIndex(c.currentMediaItemIndex)) }
        maybeAutoDj()
    }

    /** Ordem de reprodução segundo o player (no aleatório, a ordem sorteada pelo serviço). */
    private fun playOrder(c: MediaController, n: Int): IntArray {
        if (!c.shuffleModeEnabled || n == 0) return IntArray(n) { it }
        val t = c.currentTimeline
        if (t.windowCount != n) return IntArray(n) { it }
        val out = IntArray(n)
        var count = 0
        var i = t.getFirstWindowIndex(true)
        while (i != C.INDEX_UNSET && count < n) {
            out[count++] = i
            i = t.getNextWindowIndex(i, Player.REPEAT_MODE_OFF, true)
        }
        return if (count == n) out else IntArray(n) { it }
    }

    private fun setOrder(newOrder: IntArray) {
        order = newOrder
        displayOf = IntArray(newOrder.size).also { inv -> newOrder.forEachIndexed { d, p -> inv[p] = d } }
    }

    private fun displayIndex(physical: Int): Int = displayOf.getOrElse(physical) { physical }

    private fun physicalIndex(display: Int): Int = order.getOrElse(display) { display }

    private fun command(action: String, args: Bundle = Bundle.EMPTY) {
        controller?.sendCustomCommand(SessionCommand(action, Bundle.EMPTY), args)
    }

    private fun insertHint(mode: Int) =
        command(PlaybackService.CMD_INSERT_HINT, Bundle().apply { putInt(PlaybackService.ARG_INSERT, mode) })

    private fun setShuffleOrder(playOrder: List<Int>) =
        command(PlaybackService.CMD_SET_SHUFFLE_ORDER, Bundle().apply { putIntArray(PlaybackService.ARG_ORDER, playOrder.toIntArray()) })

    // ------------------------------------------------------------------
    // Auto DJ
    // ------------------------------------------------------------------

    private val _autoDjEvents = MutableSharedFlow<String>(extraBufferCapacity = 4)
    /** Mensagens para avisar o usuário quando o Auto DJ adiciona músicas. */
    val autoDjEvents: SharedFlow<String> = _autoDjEvents.asSharedFlow()
    private var autoDjBusy = false
    private var autoDjLastKey: String? = null

    /** Músicas da fila que entraram sozinhas (Auto DJ ou rádio): pesam menos nas próximas escolhas. */
    private val autoAdded = HashSet<String>()

    private fun maybeAutoDj() {
        val s = settings.value
        val radio = radioSeed
        if ((radio == null && !s.autoDjEnabled) || autoDjBusy) return
        val c = controller ?: return
        val st = _state.value
        val current = st.current ?: return
        if (c.repeatMode == Player.REPEAT_MODE_ONE) return
        val remaining = st.queue.size - st.index - 1
        val refillAt = if (radio != null) SongRadio.REFILL_AT else s.autoDjTiming.coerceAtLeast(1)
        if (remaining >= refillAt) return
        // Evita disparar de novo para a mesma situação (ex.: biblioteca sem mais opções).
        val key = "${current.id}:${st.queue.size}:${st.index}"
        if (key == autoDjLastKey) return
        autoDjLastKey = key
        autoDjBusy = true
        if (radio != null) {
            extendRadio(radio, st)
            return
        }
        scope.launch {
            try {
                val lib = library.current
                val opt = AutoDj.Options(
                    mode = s.autoDjMode,
                    strategy = s.autoDjStrategy,
                    count = s.autoDjCount,
                    allowDuplicates = s.autoDjAllowDuplicates,
                    onlySimilar = s.autoDjOnlySimilar,
                )
                val autoIds = autoAdded.toSet()
                val (songs, label) = withContext(Dispatchers.Default) {
                    val dj = AutoDj(lib, userData.value, listening.entries.value, st.queue, autoIds)
                    if (opt.mode == AutoDj.MODE_ALBUMS) {
                        val albums = dj.pickAlbums(opt)
                        albums.flatMap { it.songs } to albumCountLabel(albums.size)
                    } else {
                        val picked = dj.pickSongs(opt)
                        picked to songCountLabel(picked.size)
                    }
                }
                if (songs.isNotEmpty() && settings.value.autoDjEnabled) {
                    addToQueue(songs, auto = true)
                    _autoDjEvents.tryEmit("Auto DJ adicionou $label")
                }
            } finally {
                autoDjBusy = false
            }
        }
    }

    // ------------------------------------------------------------------
    // Rádio da música
    // ------------------------------------------------------------------

    /** Toca a música e, depois dela, uma fila de parecidas que se renova sozinha. */
    fun startRadio(seed: Song) {
        scope.launch {
            val lib = library.current
            val base = lib.songsById[seed.id] ?: seed
            val songs = withContext(Dispatchers.Default) {
                SongRadio(lib, userData.value, listening.entries.value).build(base, SongRadio.START_SIZE)
            }
            play(listOf(base) + songs, 0, shuffle = false, radio = base)
        }
    }

    /** Volta a ser uma fila comum (o que já está nela continua). */
    fun stopRadio() {
        setRadio(null)
        saveSnapshot()
    }

    private fun setRadio(seed: Song?) {
        radioSeed = seed
        autoDjLastKey = null
        _state.update { it.copy(radio = seed) }
    }

    private fun extendRadio(seed: Song, st: PlayerState) {
        scope.launch {
            try {
                val lib = library.current
                val recent = st.queue.subList((st.index - 4).coerceAtLeast(0), st.index + 1).toList()
                val exclude = st.queue.mapTo(HashSet()) { it.id }
                val more = withContext(Dispatchers.Default) {
                    SongRadio(lib, userData.value, listening.entries.value)
                        .build(seed, SongRadio.REFILL_SIZE, exclude, recent)
                }
                // O usuário pode ter trocado de fila enquanto calculava.
                if (more.isNotEmpty() && radioSeed?.id == seed.id) addToQueue(more, auto = true)
            } finally {
                autoDjBusy = false
            }
        }
    }

    fun setAutoDj(enabled: Boolean) {
        settings.update { it.copy(autoDjEnabled = enabled) }
        autoDjLastKey = null
        if (enabled) maybeAutoDj()
    }

    private fun refreshFlags() {
        val c = controller ?: return
        val index = displayIndex(c.currentMediaItemIndex)
        val current = _state.value.queue.getOrNull(index)
        val dur = c.duration.takeIf { it > 0 } ?: current?.durationMs ?: 0
        _state.update {
            it.copy(
                index = index,
                isPlaying = c.isPlaying,
                isBuffering = c.playbackState == Player.STATE_BUFFERING,
                durationMs = dur,
                shuffled = c.shuffleModeEnabled,
                repeatMode = c.repeatMode,
                speed = c.playbackParameters.speed,
            )
        }
    }

    private fun stubSong(item: MediaItem): Song {
        val md = item.mediaMetadata
        return Song(
            id = item.mediaId, uri = item.localConfiguration?.uri?.toString() ?: "", rootUri = "",
            title = md.title?.toString() ?: "Desconhecido", artist = md.artist?.toString() ?: "",
            albumArtist = "", album = md.albumTitle?.toString() ?: "", albumId = "", genre = "",
            year = 0, track = 0, disc = 0, durationMs = 0, folder = "", fileName = "", size = 0,
            lastModified = 0, dateAdded = 0, mime = "", bitrate = 0,
        )
    }

    private suspend fun ticker() {
        while (true) {
            val c = controller
            if (c != null) {
                val pos = c.currentPosition
                _position.value = pos
                if (c.isPlaying) {
                    if (lastTickPos >= 0) {
                        val delta = pos - lastTickPos
                        if (delta in 1..3000) listenedMs += delta
                    }
                    val song = _state.value.current?.takeIf { it.id == c.currentMediaItem?.mediaId }
                    if (song != null && sessionSong == null) {
                        sessionSong = song
                        sessionStart = System.currentTimeMillis() - listenedMs
                    }
                    val dur = _state.value.durationMs
                    val threshold = if (dur > 0) (dur / 2).coerceIn(10_000, 240_000) else 30_000
                    if (!counted && song != null && listenedMs >= threshold) {
                        counted = true
                        userData.registerPlay(song.id)
                    }
                    if (System.currentTimeMillis() - lastSave > 15_000) saveSnapshot()
                }
                lastTickPos = pos
                val end = _state.value.sleepTimerEnd
                if (end != null && System.currentTimeMillis() >= end) {
                    c.pause()
                    _state.update { it.copy(sleepTimerEnd = null) }
                }
                if (_state.value.durationMs <= 0 && c.duration > 0) refreshFlags()
            }
            delay(if (c?.isPlaying == true) 250 else 700)
        }
    }

    // ------------------------------------------------------------------
    // Persistência da fila
    // ------------------------------------------------------------------

    /** Fecha a escuta atual e manda para o histórico (se foi longa o bastante). */
    private fun commitListen() {
        val song = sessionSong
        val ms = listenedMs
        val id = sessionId
        sessionSong = null
        sessionId = java.util.UUID.randomUUID().toString()
        if (song == null || ms < ListenEntry.MIN_STORED_MS || !settings.value.recordHistory) {
            listening.setPending(null)
            return
        }
        listening.add(ListenEntry.from(song, ms, sessionStart, id))
    }

    /** Guarda a escuta em andamento, para não perdê-la se o sistema fechar o app. */
    private fun savePendingListen() {
        val song = sessionSong ?: return
        if (listenedMs < ListenEntry.MIN_STORED_MS || !settings.value.recordHistory) return
        listening.setPending(ListenEntry.from(song, listenedMs, sessionStart, sessionId))
    }

    fun saveSnapshot() {
        val c = controller ?: return
        lastSave = System.currentTimeMillis()
        savePendingListen()
        // Ids e ordem já estão guardados de refreshQueue: nada de percorrer o controller item a item.
        val ids = physicalIds
        val index = c.currentMediaItemIndex
        val position = c.currentPosition
        queueStore.savePosition(index, position, ids.size)
        val shuffle = c.shuffleModeEnabled && order.size == ids.size
        val queue = QueueSnapshot(
            songIds = ids,
            shuffled = shuffle,
            shuffleOrder = if (shuffle) order.toList() else emptyList(),
            repeatMode = c.repeatMode,
            speed = c.playbackParameters.speed,
            radioSeedId = radioSeed?.id,
        )
        // A lista inteira só é regravada quando mudou de verdade.
        if (queue == lastSavedQueue) return
        lastSavedQueue = queue
        val snap = queue.copy(index = index, positionMs = position)
        scope.launch(io) { queueStore.save(snap) }
    }

    private fun restoreIfNeeded(c: MediaController): Job =
        scope.launch {
            library.loaded.first { it }
            if (c.mediaItemCount > 0) {
                refreshQueue()
                return@launch
            }
            val snap = withContext(io) { queueStore.load() } ?: return@launch
            c.repeatMode = snap.repeatMode
            if (snap.speed > 0) c.playbackParameters = PlaybackParameters(snap.speed)
            if (!settings.value.resumeQueue) return@launch
            val lib = library.current
            val pairs = snap.songIds.withIndex().mapNotNull { (i, id) -> lib.songsById[id]?.let { i to it } }
            if (pairs.isEmpty()) return@launch
            val newIndex = pairs.indexOfFirst { it.first >= snap.index }.coerceAtLeast(0)
            val samePos = pairs.getOrNull(newIndex)?.first == snap.index
            snap.radioSeedId?.let { lib.songsById[it] }?.let(::setRadio)
            c.setMediaItems(pairs.map { it.second.toMediaItem() }, newIndex, if (samePos) snap.positionMs else 0)
            // Filas antigas (aleatório reordenando a fila) já estão na ordem de tocar: voltam sem aleatório.
            if (snap.shuffled && snap.shuffleOrder.size == snap.songIds.size) {
                val newIndexOf = IntArray(snap.songIds.size) { -1 }
                pairs.forEachIndexed { newI, (oldI, _) -> newIndexOf[oldI] = newI }
                val playOrder = snap.shuffleOrder.map { newIndexOf.getOrElse(it) { -1 } }.filter { it >= 0 }
                c.shuffleModeEnabled = true
                setShuffleOrder(playOrder)
            } else if (c.shuffleModeEnabled) {
                c.shuffleModeEnabled = false
            }
            c.prepare()
            refreshQueue()
            refreshFlags()
        }

    // ------------------------------------------------------------------
    // Comandos
    // ------------------------------------------------------------------

    fun playSongs(songs: List<Song>, startIndex: Int = 0, shuffle: Boolean = false) =
        play(songs, startIndex, shuffle, radio = null)

    private fun play(songs: List<Song>, startIndex: Int, shuffle: Boolean, radio: Song?) {
        if (songs.isEmpty()) return
        withController { c ->
            setRadio(radio)
            autoAdded.clear()
            // No aleatório a lista entra na ordem original e o player sorteia a ordem de tocar,
            // começando por uma música qualquer. Desligar o aleatório depois volta à ordem original.
            val start = if (shuffle) songs.indices.random() else startIndex.coerceIn(0, songs.lastIndex)
            if (!shuffle && c.shuffleModeEnabled) c.shuffleModeEnabled = false
            c.setMediaItems(songs.map { it.toMediaItem() }, start, 0)
            if (shuffle) {
                if (c.shuffleModeEnabled) command(PlaybackService.CMD_RESHUFFLE) else c.shuffleModeEnabled = true
            }
            c.prepare()
            c.play()
            refreshFlags()
        }
    }

    fun shuffleAll() = playSongs(library.current.songs, shuffle = true)

    fun togglePlayPause() = withController { c ->
        when {
            c.mediaItemCount == 0 -> return@withController
            c.playbackState == Player.STATE_IDLE -> { c.prepare(); c.play() }
            c.playbackState == Player.STATE_ENDED -> { c.seekTo(0, 0); c.play() }
            c.isPlaying -> c.pause()
            else -> c.play()
        }
    }

    fun next() = withController { it.seekToNext() }

    fun previous() = withController { it.seekToPrevious() }

    fun seekTo(ms: Long) = withController {
        it.seekTo(ms.coerceAtLeast(0))
        _position.value = ms
    }

    fun skipBack() = withController { c ->
        seekTo(c.currentPosition - settings.value.skipBackSeconds * 1000L)
    }

    fun skipForward() = withController { c ->
        val target = c.currentPosition + settings.value.skipForwardSeconds * 1000L
        if (c.duration > 0 && target >= c.duration) c.seekToNext() else seekTo(target)
    }

    /** [index] é a posição na fila como aparece na tela. */
    fun playAt(index: Int) = withController { c ->
        if (index in 0 until c.mediaItemCount) {
            c.seekTo(physicalIndex(index), 0)
            if (c.playbackState == Player.STATE_IDLE) c.prepare()
            c.play()
        }
    }

    fun playNext(songs: List<Song>) {
        if (songs.isEmpty()) return
        autoAdded -= songs.mapTo(HashSet()) { it.id }
        withController { c ->
            if (c.mediaItemCount == 0) {
                playSongs(songs); return@withController
            }
            if (c.shuffleModeEnabled) insertHint(ShuffleHints.INSERT_NEXT)
            c.addMediaItems(c.currentMediaItemIndex + 1, songs.map { it.toMediaItem() })
        }
    }

    fun addToQueue(songs: List<Song>) = addToQueue(songs, auto = false)

    private fun addToQueue(songs: List<Song>, auto: Boolean) {
        if (songs.isEmpty()) return
        for (s in songs) if (auto) autoAdded += s.id else autoAdded -= s.id
        withController { c ->
            if (c.mediaItemCount == 0) {
                playSongs(songs); return@withController
            }
            if (c.shuffleModeEnabled) insertHint(ShuffleHints.INSERT_END)
            c.addMediaItems(songs.map { it.toMediaItem() })
        }
    }

    /** [index] é a posição na fila como aparece na tela. */
    fun removeAt(index: Int) = withController { c ->
        if (index !in 0 until c.mediaItemCount) return@withController
        c.removeMediaItem(physicalIndex(index))
    }

    /** Arrastar na fila: [from] e [to] são posições na tela. */
    fun move(from: Int, to: Int) = withController { c ->
        val n = c.mediaItemCount
        if (from == to || from !in 0 until n || to !in 0 until n) return@withController
        if (!c.shuffleModeEnabled || order.size != n) {
            c.moveMediaItem(from, to)
            return@withController
        }
        // No aleatório, quem muda é a ordem de tocar, não a fila física.
        val newOrder = order.toMutableList().apply { add(to, removeAt(from)) }
        setOrder(newOrder.toIntArray())
        _state.update { s -> s.copy(queue = s.queue.toMutableList().apply { add(to, removeAt(from)) }, index = displayIndex(c.currentMediaItemIndex)) }
        setShuffleOrder(newOrder)
    }

    fun clearQueue() = withController { c ->
        c.stop()
        c.clearMediaItems()
        setRadio(null)
        if (c.shuffleModeEnabled) c.shuffleModeEnabled = false
        refreshFlags()
        saveSnapshot()
    }

    /**
     * Liga/desliga o aleatório do próprio player (como no Boo): a fila física não é reenviada.
     * Ao ligar, o serviço sorteia a ordem com a música atual primeiro; ao desligar, volta a
     * ordem original.
     */
    fun toggleShuffle() = withController { c ->
        c.shuffleModeEnabled = !c.shuffleModeEnabled
        refreshFlags()
        saveSnapshot()
    }

    fun cycleRepeat() = withController { c ->
        c.repeatMode = when (c.repeatMode) {
            Player.REPEAT_MODE_OFF -> Player.REPEAT_MODE_ALL
            Player.REPEAT_MODE_ALL -> Player.REPEAT_MODE_ONE
            else -> Player.REPEAT_MODE_OFF
        }
    }

    fun setSpeed(speed: Float) = withController { it.playbackParameters = PlaybackParameters(speed) }

    fun setSleepTimer(minutes: Int) {
        _state.update {
            it.copy(sleepTimerEnd = System.currentTimeMillis() + minutes * 60_000L, sleepAtEndOfTrack = false)
        }
    }

    fun setSleepAtEndOfTrack() {
        _state.update { it.copy(sleepTimerEnd = null, sleepAtEndOfTrack = true) }
    }

    fun cancelSleepTimer() {
        _state.update { it.copy(sleepTimerEnd = null, sleepAtEndOfTrack = false) }
    }

    /**
     * Item "magro": só o id e a URI do arquivo. Tudo o que passa do controller para o serviço
     * atravessa o Binder; com centenas de músicas, mandar título/artista/capa de cada uma
     * deixava "tocar tudo" e "aleatório" lentos. O [PlaybackService] completa os dados do
     * lado de lá, direto da biblioteca em memória (ver [toPlayableMediaItem]).
     */
    private fun Song.toMediaItem(): MediaItem = MediaItem.Builder()
        .setMediaId(id)
        .setRequestMetadata(MediaItem.RequestMetadata.Builder().setMediaUri(Uri.parse(uri)).build())
        .build()
}
