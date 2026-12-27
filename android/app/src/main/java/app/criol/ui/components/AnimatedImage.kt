package app.criol.ui.components

import android.graphics.ImageDecoder
import android.graphics.drawable.Animatable
import android.graphics.drawable.Drawable
import android.os.Handler
import android.os.Looper
import android.os.SystemClock
import androidx.compose.foundation.Canvas
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.produceState
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.drawscope.drawIntoCanvas
import androidx.compose.ui.graphics.nativeCanvas
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import coil3.compose.AsyncImage
import coil3.request.ImageRequest
import coil3.request.crossfade
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import java.io.File
import kotlin.math.max

/**
 * Imagem de um arquivo do app, cortada para preencher o espaço. GIF anima (pelo decodificador do
 * Android); o resto vai pelo Coil, como as outras imagens.
 */
@Composable
fun FileImage(path: String, modifier: Modifier = Modifier) {
    if (path.endsWith(".gif", ignoreCase = true)) {
        AnimatedGif(path, modifier)
    } else {
        val context = LocalContext.current
        val request = remember(path) { ImageRequest.Builder(context).data(File(path)).crossfade(true).build() }
        AsyncImage(request, null, contentScale = ContentScale.Crop, modifier = modifier)
    }
}

@Composable
private fun AnimatedGif(path: String, modifier: Modifier) {
    val drawable by produceState<Drawable?>(null, path) {
        value = withContext(Dispatchers.IO) {
            runCatching { ImageDecoder.decodeDrawable(ImageDecoder.createSource(File(path))) }.getOrNull()
        }
    }
    // Cada quadro novo muda este número, e só o desenho é refeito.
    var frame by remember { mutableIntStateOf(0) }
    // O Drawable guarda o callback só por referência fraca: fica lembrado aqui.
    val callback = remember {
        val handler = Handler(Looper.getMainLooper())
        object : Drawable.Callback {
            override fun invalidateDrawable(who: Drawable) { frame++ }
            override fun scheduleDrawable(who: Drawable, what: Runnable, `when`: Long) {
                handler.postAtTime(what, `when`.coerceAtLeast(SystemClock.uptimeMillis()))
            }
            override fun unscheduleDrawable(who: Drawable, what: Runnable) = handler.removeCallbacks(what)
        }
    }
    DisposableEffect(drawable) {
        val d = drawable
        d?.callback = callback
        (d as? Animatable)?.start()
        onDispose {
            (d as? Animatable)?.stop()
            d?.callback = null
        }
    }
    Canvas(modifier) {
        frame // lido aqui para redesenhar a cada quadro
        val d = drawable ?: return@Canvas
        val iw = d.intrinsicWidth.coerceAtLeast(1).toFloat()
        val ih = d.intrinsicHeight.coerceAtLeast(1).toFloat()
        val scale = max(size.width / iw, size.height / ih)
        val w = iw * scale
        val h = ih * scale
        val left = (size.width - w) / 2
        val top = (size.height - h) / 2
        clipRect {
            drawIntoCanvas { c ->
                d.setBounds(left.toInt(), top.toInt(), (left + w).toInt(), (top + h).toInt())
                d.draw(c.nativeCanvas)
            }
        }
    }
}
