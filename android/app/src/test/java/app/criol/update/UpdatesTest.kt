package app.criol.update

import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class UpdatesTest {
    private val raw = """
        [
          {"tag_name":"v2.2.0","name":"Criol 2.2.0","body":"desktop","draft":false,"prerelease":false,"html_url":"d","assets":[]},
          {"tag_name":"android-v1.4","name":"Criol Android 1.4","body":"## Novidades\n- **Equalizador**\n- Banner","draft":false,"prerelease":false,
           "html_url":"https://github.com/tiqui/Criol/releases/tag/android-v1.4","published_at":"2026-12-27T10:00:00Z",
           "assets":[{"name":"notas.txt","browser_download_url":"x"},{"name":"criol-1.4.apk","size":12345,"browser_download_url":"https://e/criol-1.4.apk"}]},
          {"tag_name":"android-v1.10","name":"","body":"","draft":false,"prerelease":false,"html_url":"p","assets":[]},
          {"tag_name":"android-v2.0","body":"","draft":true,"prerelease":false,"assets":[]},
          {"tag_name":"android-v3.0","body":"","draft":false,"prerelease":true,"assets":[]}
        ]
    """.trimIndent()

    @Test
    fun soReleasesDoAndroidPublicadasDaMaisNova() {
        val list = Updates.parseReleases(raw)
        assertEquals(listOf("1.10", "1.4"), list.map { it.version })
        val r = list[1]
        assertEquals("Criol Android 1.4", r.name)
        assertEquals("https://e/criol-1.4.apk", r.apkUrl)
        assertEquals(12345L, r.apkSize)
        assertEquals("Criol 1.10", list[0].name)
        assertNull(list[0].apkUrl)
    }

    @Test
    fun comparaVersoesNumeroANumero() {
        assertTrue(Updates.compareVersions("1.10", "1.4") > 0)
        assertEquals(0, Updates.compareVersions("1.4", "1.4.0"))
        assertTrue(Updates.compareVersions("1.3", "1.4") < 0)
        assertEquals(listOf("1.10"), Updates.newer(Updates.parseReleases(raw), "1.4").map { it.version })
        assertEquals(emptyList<Release>(), Updates.newer(Updates.parseReleases(raw), "1.10"))
    }

    @Test
    fun notasSemMarkdown() {
        assertEquals("Novidades\n• Equalizador\n• Banner", Updates.plainNotes("## Novidades\n- **Equalizador**\n- Banner"))
        assertTrue(Updates.parseReleases("{}").isEmpty())
    }
}
