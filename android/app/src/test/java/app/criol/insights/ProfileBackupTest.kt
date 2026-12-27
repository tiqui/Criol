package app.criol.insights

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test
import java.time.LocalDateTime
import java.time.ZoneId

class ProfileBackupTest {
    private fun ms(y: Int, m: Int, d: Int, h: Int, min: Int = 0, s: Int = 0) =
        LocalDateTime.of(y, m, d, h, min, s).atZone(ZoneId.systemDefault()).toInstant().toEpochMilli()

    private fun listen(
        id: String, title: String, at: Long, listened: Long = 180_000, genres: List<String> = listOf("Jazz"),
        album: String = "LP", counted: Boolean = listened >= 30_000,
    ) = ListenEntry(
        id = id, songId = "song-$title", title = title, artist = "Miles Davis", artists = listOf("Miles Davis"),
        album = album, albumId = "a", genres = genres, durationMs = 300_000, listenedMs = listened, playedAt = at,
        counted = counted,
    )

    @Test
    fun juntaHistoricoSemDuplicarECompletandoOQueFalta() {
        val t = ms(2026, 10, 10, 8)
        val local = listOf(
            listen("a", "So What", t),
            listen("b", "Blue in Green", t + 600_000, listened = 15_000, genres = emptyList(), album = ""),
        )
        val incoming = listOf(
            listen("a", "So What", t), // mesmo id
            listen("x", "blue in green", t + 640_000, listened = 200_000), // mesma escuta, outro id: completa
            listen("y", "Freddie Freeloader", t + 1_200_000), // nova
            listen("z", "Freddie Freeloader", t + 1_230_000), // repetida dentro do próprio arquivo
            listen("w", "So What", t + 86_400_000), // mesma música, outro dia: nova
        )
        val merge = ProfileBackup.mergeHistory(local, incoming)
        assertEquals(listOf("y", "w"), merge.fresh.map { it.id })
        val completed = merge.updated.single()
        assertEquals("b", completed.id)
        assertEquals(200_000L, completed.listenedMs)
        assertTrue(completed.counted)
        assertEquals(listOf("Jazz"), completed.genres)
        assertEquals("LP", completed.album)
        // Importar o mesmo arquivo de novo não muda nada.
        val again = ProfileBackup.mergeHistory(local.map { if (it.id == "b") completed else it } + merge.fresh, incoming)
        assertTrue(again.fresh.isEmpty() && again.updated.isEmpty())
    }

    @Test
    fun perfilDaquiFicaESoEntraOQueEstaVazio() {
        val local = Profile(displayName = "tiqui", bio = "", accent = ProfileAccents[1], createdAt = 2_000, seenRecaps = setOf("2026-09"))
        val incoming = ProfileBackup.BackupProfile(
            displayName = "Outro nome", bio = "Ouço jazz de manhã", accent = ProfileAccents[3],
            avatarJpeg = byteArrayOf(1, 2, 3), createdAt = 1_000, pinnedBadge = "night-owl",
        )
        val merge = ProfileBackup.mergeProfile(local, localHasAvatar = false, incoming = incoming, seen = listOf("2026-10"))
        assertEquals("tiqui", merge.profile.displayName)
        assertEquals("Ouço jazz de manhã", merge.profile.bio)
        assertEquals(ProfileAccents[1], merge.profile.accent) // perfil daqui não está em branco: cor fica
        assertArrayEquals(byteArrayOf(1, 2, 3), merge.avatarJpeg)
        assertEquals("night-owl", merge.profile.pinnedBadge)
        assertEquals(1_000L, merge.profile.createdAt)
        assertEquals(setOf("2026-09", "2026-10"), merge.profile.seenRecaps)
        assertEquals(listOf("bio", "foto", "conquista fixada"), merge.filled)

        val withPhoto = ProfileBackup.mergeProfile(local, localHasAvatar = true, incoming = incoming, seen = emptyList())
        assertNull(withPhoto.avatarJpeg)

        val blank = ProfileBackup.mergeProfile(Profile(), localHasAvatar = false, incoming = incoming, seen = emptyList())
        assertEquals(ProfileAccents[3], blank.profile.accent)
        assertEquals("Outro nome", blank.profile.displayName)
    }

    @Test
    fun resumosAcrescentamERecalculamSoQuandoGanham() {
        val oct = listOf(listen("1", "So What", ms(2026, 10, 5, 9)), listen("2", "Blue in Green", ms(2026, 10, 6, 9)))
        val old = buildMonthlyRecap(oct.take(1), "2026-10")
        val sept = buildMonthlyRecap(listOf(listen("3", "Milestones", ms(2026, 9, 3, 9))), "2026-09")
        val (recaps, changed) = ProfileBackup.mergeRecaps(
            local = mapOf("2026-10" to old),
            incoming = listOf(sept, buildMonthlyRecap(oct.take(1), "2026-10")),
            allEntries = oct,
            touchedMonths = setOf("2026-10", "2026-11"),
            currentMonth = "2026-11",
        )
        assertEquals(sept, recaps["2026-09"]) // só existia no arquivo
        assertEquals(oct.sumOf { it.listenedMs }, recaps.getValue("2026-10").totalMs) // ganhou uma escuta
        assertNull(recaps["2026-11"]) // mês atual não tem resumo
        assertEquals(2, changed)

        // Histórico menor que o resumo guardado (escutas apagadas depois): o resumo antigo fica.
        val (kept, none) = ProfileBackup.mergeRecaps(mapOf("2026-10" to recaps.getValue("2026-10")), emptyList(), oct.take(1), setOf("2026-10"), "2026-11")
        assertEquals(recaps["2026-10"], kept["2026-10"])
        assertEquals(0, none)
    }

    @Test
    fun bannerEFotoEmGifVaoEVoltamNoArquivo() {
        val gif = "GIF89a-anima".toByteArray()
        val jpeg = byteArrayOf(-1, -40, -1, 1)
        val raw = ProfileBackup.encode(Profile(), gif, emptyList(), banner = jpeg)
        assertTrue(raw.contains("data:image/gif;base64,"))
        assertTrue(raw.contains("data:image/jpeg;base64,"))
        val parsed = ProfileBackup.parse(raw).profile!!
        assertArrayEquals(gif, parsed.avatarJpeg)
        assertArrayEquals(jpeg, parsed.banner)

        // O banner só entra quando o perfil daqui não tem um.
        val incoming = ProfileBackup.BackupProfile(banner = jpeg)
        val fills = ProfileBackup.mergeProfile(Profile(), false, incoming, emptyList(), localHasBanner = false)
        assertArrayEquals(jpeg, fills.banner)
        assertTrue("banner" in fills.filled)
        assertNull(ProfileBackup.mergeProfile(Profile(), false, incoming, emptyList(), localHasBanner = true).banner)
    }

    @Test
    fun arquivoIdaEVoltaELeituraDoDesktopEDoHistoricoAntigo() {
        val entries = listOf(listen("a", "So What", ms(2026, 10, 10, 8)))
        val recap = buildMonthlyRecap(entries, "2026-10")
        val profile = Profile(displayName = "tiqui", bio = "jazz", pinnedBadge = "x", recaps = mapOf("2026-10" to recap), seenRecaps = setOf("2026-10"))
        val parsed = ProfileBackup.parse(ProfileBackup.encode(profile, byteArrayOf(9, 8), entries))
        assertEquals("tiqui", parsed.profile!!.displayName)
        assertEquals(profile.accent, parsed.profile!!.accent)
        assertArrayEquals(byteArrayOf(9, 8), parsed.profile!!.avatarJpeg)
        assertEquals(listOf(recap), parsed.recaps)
        assertEquals(entries, parsed.history)

        // Backup do desktop: artistas como objetos e período do dia em minúsculas.
        val desktop = """
            {"format":"criol-profile","version":1,"app":"desktop",
             "profile":{"displayName":"tiqui","bio":"","accent":"#7c5cff","avatar":null,"createdAt":5},
             "recaps":[{"month":"2026-10","generatedAt":1,"totalMs":60000,"plays":1,"activeDays":1,"favoriteDaypart":"morning","serverId":"s1"}],
             "seenRecaps":["2026-10"],
             "history":[{"id":"d1","songId":"s","serverId":"s1","title":"Naima","artist":"John Coltrane",
               "artists":[{"id":"jc","name":"John Coltrane"}],"album":"Giant Steps","albumId":"g","genres":["Jazz"],
               "imageId":null,"durationMs":260000,"listenedMs":200000,"playedAt":1767000000000,"counted":true}]}
        """.trimIndent()
        val fromDesktop = ProfileBackup.parse(desktop)
        assertEquals(Daypart.MORNING, fromDesktop.recaps.single().favoriteDaypart)
        assertEquals(listOf("John Coltrane"), fromDesktop.history.single().artists)
        assertEquals(0xFF7C5CFF.toInt(), fromDesktop.profile!!.accent)

        // Histórico antigo: só a lista de escutas.
        val legacy = """[{"id":"o1","songId":"s","title":"Naima","artist":"John Coltrane","artists":["John Coltrane"],"listenedMs":1000,"playedAt":10,"counted":false}]"""
        val old = ProfileBackup.parse(legacy)
        assertNull(old.profile)
        assertEquals("o1", old.history.single().id)
    }

    @Test
    fun resumoDoQueFoiImportado() {
        assertEquals(
            "312 escutas novas; 4 completadas; nome e foto adicionados ao perfil; 2 resumos mensais atualizados",
            ProfileBackup.Summary(312, 4, listOf("nome", "foto"), 2).describe(),
        )
        assertEquals("Nada novo: as 341 escutas e o perfil do arquivo já estavam aqui", ProfileBackup.Summary(0, 0, emptyList(), 0, 341).describe())
    }

    @Test
    fun escutasDaWebSaoLigadasAsMusicasDoAparelho() {
        fun song(id: String, title: String, album: String, duration: Long) = app.criol.data.Song(
            id = id, uri = "u$id", rootUri = "r", title = title, artist = "Miles Davis; Bill Evans", albumArtist = "", album = album,
            albumId = "al-$id", genre = "", year = 0, track = 0, disc = 0, durationMs = duration, folder = "", fileName = "",
            size = 1, lastModified = 1, dateAdded = 1, mime = "", bitrate = 0,
        )
        val songs = listOf(
            song("estudio", "So What", "Kind of Blue", 545_000), song("vivo", "So What", "Live", 700_000), song("outra", "Blue in Green", "Coletânea", 301_000),
        )
        val t = ms(2026, 10, 10, 8)
        val linked = ProfileBackup.relink(
            listOf(
                listen("1", "so what", t, album = "LIVE"), // mesmo álbum
                listen("2", "Blue in Green", t, album = "Kind of Blue"), // outro álbum, mesma duração
                listen("3", "So What", t, album = "Outro disco"), // versão diferente: não liga
                listen("4", "Não tenho", t),
                listen("5", "So What", t).copy(songId = "estudio"), // já é daqui
            ),
            songs,
        )
        assertEquals(listOf("vivo", "outra", "song-So What", "song-Não tenho", "estudio"), linked.map { it.songId })
        assertEquals("al-vivo", linked.first().albumId)
    }
}
