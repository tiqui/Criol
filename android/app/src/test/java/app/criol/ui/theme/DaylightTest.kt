package app.criol.ui.theme

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

class DaylightTest {
    private fun at(h: Int, m: Int = 0) = Daylight.isNight(h * 60 + m)

    @Test
    fun claroDas6As18EscuroNoResto() {
        assertTrue(at(5, 59))
        assertFalse(at(6))
        assertFalse(at(12))
        assertFalse(at(17, 59))
        assertTrue(at(18))
        assertTrue(at(23))
        assertTrue(at(0))
    }

    @Test
    fun pontasSeguemOTemaEscolhido() {
        val (day, night) = Daylight.pair("nord")
        assertEquals("default-light", day.id)
        assertEquals("nord", night.id)
        val (day2, night2) = Daylight.pair("catppuccin-latte")
        assertEquals("catppuccin-latte", day2.id)
        assertEquals("default-dark", night2.id)
        assertEquals("default-light", Daylight.palette("nord", 9 * 60).id)
        assertEquals("nord", Daylight.palette("nord", 19 * 60).id)
    }
}
