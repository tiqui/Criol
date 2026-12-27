package app.criol.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Slider
import androidx.compose.material3.SliderDefaults
import androidx.compose.material3.Switch
import androidx.compose.material3.SwitchDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import app.criol.Graph
import app.criol.playback.Equalizer
import app.criol.ui.LocalNavigator
import app.criol.ui.components.TopBar
import app.criol.ui.theme.Criol
import java.util.Locale
import kotlin.math.roundToInt

/** Equalizador de 10 faixas, com as mesmas predefinições do desktop. */
@Composable
fun EqualizerScreen() {
    val settings by Graph.settings.settings.collectAsState()
    val nav = LocalNavigator.current
    val colors = Criol.colors
    val bands = Equalizer.normalize(settings.eqBands)
    val preset = Equalizer.matchPreset(bands)

    fun setBands(b: List<Float>) = Graph.settings.update { it.copy(eqBands = Equalizer.normalize(b)) }

    Column(Modifier.fillMaxSize()) {
        TopBar("Equalizador", onBack = { nav.back() })
        LazyColumn(contentPadding = PaddingValues(bottom = 32.dp)) {
            item {
                Row(
                    Modifier
                        .fillMaxWidth()
                        .clickable { Graph.settings.update { it.copy(eqEnabled = !it.eqEnabled) } }
                        .padding(horizontal = 20.dp, vertical = 12.dp),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text("Ativar equalizador", color = colors.foreground, style = MaterialTheme.typography.bodyLarge)
                        Text(
                            "Vale para todas as músicas, inclusive durante a transição suave.",
                            color = colors.foregroundMuted,
                            style = MaterialTheme.typography.bodySmall,
                        )
                    }
                    Spacer(Modifier.width(12.dp))
                    Switch(
                        checked = settings.eqEnabled,
                        onCheckedChange = { on -> Graph.settings.update { it.copy(eqEnabled = on) } },
                        colors = SwitchDefaults.colors(checkedTrackColor = colors.primary, checkedThumbColor = colors.onPrimary),
                    )
                }
            }
            item {
                Text(
                    "Predefinição: ${preset?.name ?: "Personalizado"}",
                    color = colors.foreground,
                    style = MaterialTheme.typography.titleSmall,
                    modifier = Modifier.padding(start = 20.dp, top = 12.dp, bottom = 10.dp),
                )
            }
            item {
                Row(
                    Modifier
                        .horizontalScroll(rememberScrollState())
                        .padding(horizontal = 16.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    Equalizer.PRESETS.forEach { p ->
                        val selected = p.id == preset?.id
                        Text(
                            p.name,
                            color = if (selected) colors.onPrimary else colors.foreground,
                            style = MaterialTheme.typography.bodySmall,
                            modifier = Modifier
                                .clip(RoundedCornerShape(50))
                                .then(
                                    if (selected) Modifier.background(colors.primary)
                                    else Modifier.border(1.dp, colors.border, RoundedCornerShape(50)),
                                )
                                .clickable { setBands(p.bands) }
                                .padding(horizontal = 14.dp, vertical = 8.dp),
                        )
                    }
                }
            }
            item {
                DbSlider("Pré-amplificação", settings.eqPreamp) { v ->
                    Graph.settings.update { it.copy(eqPreamp = v) }
                }
            }
            Equalizer.FREQUENCIES.forEachIndexed { i, hz ->
                item(key = "band$i") {
                    DbSlider(hzLabel(hz), bands[i]) { v ->
                        setBands(bands.toMutableList().also { it[i] = v })
                    }
                }
            }
            item {
                Row(Modifier.fillMaxWidth().padding(horizontal = 12.dp, vertical = 8.dp)) {
                    TextButton(onClick = {
                        Graph.settings.update { it.copy(eqBands = List(10) { 0f }, eqPreamp = 0f) }
                    }) { Text("Zerar tudo", color = colors.primary) }
                }
            }
            item {
                Text(
                    "Aumentar muitas faixas pode distorcer o som. Se acontecer, baixe a pré-amplificação.",
                    color = colors.foregroundMuted,
                    style = MaterialTheme.typography.bodySmall,
                    modifier = Modifier.padding(horizontal = 20.dp),
                )
            }
        }
    }
}

private fun hzLabel(hz: Int) = if (hz >= 1000) "${hz / 1000} kHz" else "$hz Hz"

private fun dbLabel(v: Float): String {
    val r = (v * 2).roundToInt() / 2f
    val text = if (r % 1f == 0f) r.roundToInt().toString() else String.format(Locale("pt", "BR"), "%.1f", r)
    return (if (r > 0) "+" else "") + "$text dB"
}

/** Ganho de −12 a +12 dB em passos de 0,5. Durante o arraste só muda a tela; salva quando solta. */
@Composable
private fun DbSlider(title: String, value: Float, onChange: (Float) -> Unit) {
    val colors = Criol.colors
    var current by remember(value) { mutableFloatStateOf(value) }
    Column(Modifier.fillMaxWidth().padding(horizontal = 20.dp)) {
        Row(Modifier.padding(top = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Text(title, color = colors.foreground, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
            Text(
                dbLabel(current),
                color = colors.primary,
                style = MaterialTheme.typography.bodyMedium,
                textAlign = TextAlign.End,
                modifier = Modifier.width(72.dp),
            )
        }
        Slider(
            value = current,
            onValueChange = { current = (it * 2).roundToInt() / 2f },
            onValueChangeFinished = { if (current != value) onChange(current) },
            valueRange = -Equalizer.MAX_DB..Equalizer.MAX_DB,
            colors = SliderDefaults.colors(
                thumbColor = colors.primary,
                activeTrackColor = colors.primary,
                inactiveTrackColor = colors.primary.copy(alpha = 0.24f),
            ),
            modifier = Modifier.height(36.dp),
        )
    }
}
