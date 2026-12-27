package app.criol.playback

import app.criol.data.Settings
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

class SoundTest {
    @Test
    fun leReplayGainDeVorbisEDeId3EmUtf16() {
        val vorbis = "....REPLAYGAIN_TRACK_GAIN=-7.32 dB\u0001REPLAYGAIN_TRACK_PEAK=0.988\u0001REPLAYGAIN_ALBUM_GAIN=-6.10 dB...".toByteArray(Charsets.ISO_8859_1)
        val a = ReplayGain.parse(vorbis)
        assertEquals(-7.32f, a.trackGain!!, 0.001f)
        assertEquals(-6.10f, a.albumGain!!, 0.001f)
        assertEquals(0.988f, a.trackPeak!!, 0.001f)
        assertNull(a.albumPeak)

        // TXXX do ID3 gravado em UTF-16: um zero depois de cada letra.
        val id3 = "TXXX\u0000\u0000\u0001replaygain_track_gain\u0000+2.5 dB".toByteArray(Charsets.UTF_16LE)
        assertEquals(2.5f, ReplayGain.parse(id3).trackGain!!, 0.001f)

        // Ganho sem "dB" não conta (evita pegar números soltos).
        assertNull(ReplayGain.parse("REPLAYGAIN_TRACK_GAIN=3".toByteArray()).trackGain)
    }

    @Test
    fun fatorSegueModoAjustePicoEFallback() {
        val info = ReplayGain.Info(trackGain = -6f, albumGain = -3f, trackPeak = 0.5f)
        assertEquals(1f, ReplayGain.factor(info, Settings(replayGainMode = "off")), 0f)
        assertEquals(0.501f, ReplayGain.factor(info, Settings(replayGainMode = "track")), 0.001f)
        assertEquals(0.708f, ReplayGain.factor(info, Settings(replayGainMode = "album")), 0.001f)
        // +12 dB passaria do pico 0,5: fica em 1/0,5 = 2.
        val loud = ReplayGain.Info(trackGain = 12f, trackPeak = 0.5f)
        assertEquals(2f, ReplayGain.factor(loud, Settings(replayGainMode = "track")), 0.001f)
        assertEquals(3.98f, ReplayGain.factor(loud, Settings(replayGainMode = "track", replayGainClip = false)), 0.001f)
        // Sem tag: usa o volume escolhido para músicas sem tag, mais o ajuste.
        val none = ReplayGain.Info()
        assertEquals(0.5f, ReplayGain.factor(none, Settings(replayGainMode = "track", replayGainFallback = -9, replayGainPreamp = 3)), 0.005f)
    }

    @Test
    fun predefinicoesDoEqualizador() {
        assertEquals("flat", Equalizer.matchPreset(List(10) { 0f })?.id)
        assertEquals("rock", Equalizer.matchPreset(Equalizer.PRESETS.first { it.id == "rock" }.bands)?.id)
        assertNull(Equalizer.matchPreset(List(10) { 1f }))
        assertEquals(10, Equalizer.PRESETS.map { it.bands.size }.distinct().single())

        val n = Equalizer.normalize(listOf(20f, -20f, Float.NaN))
        assertEquals(10, n.size)
        assertEquals(listOf(12f, -12f, 0f), n.take(3))
        assertEquals(0f, n.last(), 0f)
    }
}
