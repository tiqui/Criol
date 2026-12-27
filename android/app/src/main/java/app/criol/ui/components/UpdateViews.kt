package app.criol.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.SystemUpdate
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import app.criol.Graph
import app.criol.update.Release
import app.criol.update.Updates
import app.criol.ui.theme.Criol
import java.time.LocalTime

/** Versão nova para avisar, ou null (sem versão nova ou com o aviso desligado). */
@Composable
fun rememberUpdateNotice(): Release? {
    val settings by Graph.settings.settings.collectAsState()
    val available by Updates.available.collectAsState()
    return if (settings.updateNotices) available.firstOrNull() else null
}

fun greeting(hour: Int = LocalTime.now().hour): String = when (hour) {
    in 5..11 -> "Bom dia"
    in 12..17 -> "Boa tarde"
    else -> "Boa noite"
}

/** Cartão no Início: "Boa tarde, atualização do app disponível!". Toque leva ao Sobre. */
@Composable
fun UpdateHomeCard(release: Release, onClick: () -> Unit) {
    val colors = Criol.colors
    Row(
        Modifier
            .padding(horizontal = 16.dp, vertical = 6.dp)
            .fillMaxWidth()
            .clip(RoundedCornerShape(14.dp))
            .background(colors.primary.copy(alpha = 0.14f))
            .border(1.dp, colors.primary.copy(alpha = 0.35f), RoundedCornerShape(14.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 12.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Icon(Icons.Rounded.SystemUpdate, null, tint = colors.primary)
        Spacer(Modifier.width(12.dp))
        Column(Modifier.weight(1f)) {
            Text(
                "${greeting()}, atualização do app disponível!",
                color = colors.foreground,
                style = MaterialTheme.typography.titleSmall,
            )
            Text(
                "Criol ${release.version} • toque para ver o que mudou",
                color = colors.foregroundMuted,
                style = MaterialTheme.typography.bodySmall,
            )
        }
    }
}

/** Bolinha de aviso no canto de um ícone. */
@Composable
fun NoticeDot(show: Boolean, content: @Composable () -> Unit) {
    Box {
        content()
        if (show) {
            Box(
                Modifier
                    .align(Alignment.TopEnd)
                    .size(9.dp)
                    .clip(CircleShape)
                    .background(Criol.colors.primary)
                    .border(1.5.dp, Criol.colors.background, CircleShape),
            )
        }
    }
}
