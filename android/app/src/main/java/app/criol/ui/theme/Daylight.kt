package app.criol.ui.theme

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import kotlinx.coroutines.delay
import java.util.Calendar

/**
 * Tema que segue o dia: claro das 6h às 18h e escuro no resto, sem meio-termo. O tema
 * escolhido é uma das pontas. A versão desktop/web usa a mesma regra
 * (desktop/src/renderer/styles/daylight.ts), para as duas mudarem juntas.
 */
object Daylight {
    const val DAY_START_HOUR = 6
    const val NIGHT_START_HOUR = 18

    /** Se é noite no minuto do dia (0 a 1439). */
    fun isNight(minuteOfDay: Int): Boolean {
        val m = minuteOfDay.mod(24 * 60)
        return m < DAY_START_HOUR * 60 || m >= NIGHT_START_HOUR * 60
    }

    /**
     * As duas pontas: o tema escolhido é uma delas. Escolheu um tema escuro? À noite é
     * ele e de dia o Padrão claro. Escolheu um claro? De dia é ele e à noite o Padrão escuro.
     */
    fun pair(themeId: String): Pair<CriolPalette, CriolPalette> {
        val chosen = paletteFor(themeId)
        return if (chosen.isDark) paletteFor("default-light") to chosen else chosen to paletteFor("default-dark")
    }

    fun palette(themeId: String, minuteOfDay: Int): CriolPalette {
        val (day, night) = pair(themeId)
        return if (isNight(minuteOfDay)) night else day
    }

    fun minuteNow(): Int = Calendar.getInstance().let { it.get(Calendar.HOUR_OF_DAY) * 60 + it.get(Calendar.MINUTE) }
}

/** Minuto do dia que muda a cada minuto (só fica ativo quando o tema segue o dia). */
@Composable
fun rememberMinuteOfDay(enabled: Boolean): Int {
    var minute by remember { mutableIntStateOf(Daylight.minuteNow()) }
    LaunchedEffect(enabled) {
        if (!enabled) return@LaunchedEffect
        while (true) {
            minute = Daylight.minuteNow()
            delay(60_000L - System.currentTimeMillis() % 60_000L)
        }
    }
    return minute
}
