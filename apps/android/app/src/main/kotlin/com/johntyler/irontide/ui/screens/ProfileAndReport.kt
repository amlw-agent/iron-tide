package com.johntyler.irontide.ui.screens

import android.content.Context
import android.content.Intent
import android.print.PrintAttributes
import android.print.PrintManager
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.safeDrawingPadding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.viewinterop.AndroidView
import androidx.core.content.FileProvider
import com.johntyler.irontide.engine.FinishedWar
import com.johntyler.irontide.engine.GameStore
import com.johntyler.irontide.engine.Rules
import com.johntyler.irontide.ui.theme.BrassButton
import com.johntyler.irontide.ui.theme.IronCard
import com.johntyler.irontide.ui.theme.IronTheme
import com.johntyler.irontide.ui.theme.PowerDot
import java.io.File

@OptIn(ExperimentalLayoutApi::class)
@Composable
fun ProfileCard(
    store: GameStore,
    rules: Rules,
    onOpenReport: (FinishedWar) -> Unit,
    modifier: Modifier = Modifier,
    compact: Boolean = false,
) {
    val wars by store.profile.wars.collectAsStateWithLifecycle()
    val total = store.profile.total
    val recent = store.profile.recent

    Column(verticalArrangement = Arrangement.spacedBy(if (compact) 6.dp else 8.dp), modifier = modifier.fillMaxWidth()) {
        Text("YOUR PROFILE", fontFamily = FontFamily.Serif, fontSize = 11.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 2.sp, color = IronTheme.dim)
        IronCard(
            contentPadding = if (compact) PaddingValues(horizontal = 12.dp, vertical = 9.dp) else PaddingValues(12.dp),
            spacing = if (compact) 6.dp else 8.dp,
        ) {
            if (wars.isEmpty()) {
                Text("Finish a war and your record and its war report appear here. Everything stays on this device.", fontSize = if (compact) 11.5.sp else 12.sp, color = IronTheme.dim)
            } else {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                    StatBox("${total.wins}", "WINS", Modifier.weight(1f))
                    StatBox("${total.losses}", "LOSSES", Modifier.weight(1f))
                    StatBox(store.profile.recordForTeam("Allies").text, "AS ALLIES", Modifier.weight(1f))
                    StatBox(store.profile.recordForTeam("Axis").text, "AS AXIS", Modifier.weight(1f))
                }
                FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    for (p in rules.powers) {
                        val rec = store.profile.recordForPower(p.id)
                        if (rec.played > 0) {
                            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                PowerDot(p.id, size = 8.dp)
                                Text("${p.name} ${rec.text}", fontSize = 11.sp, color = IronTheme.dim)
                            }
                        }
                    }
                }
                Text(
                    "LAST ${if (recent.size == 1) "GAME" else "${recent.size} GAMES"}",
                    fontFamily = FontFamily.Serif,
                    fontSize = 10.sp,
                    fontWeight = FontWeight.SemiBold,
                    letterSpacing = 1.5.sp,
                    color = IronTheme.dim,
                )
                for (w in recent) {
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                        PowerDot(w.power, size = 9.dp)
                        Column(modifier = Modifier.weight(1f)) {
                            val verb = when (w.result) { "win" -> "Won"; "loss" -> "Lost"; else -> "Draw" }
                            val tone = when (w.result) { "win" -> IronTheme.good; "loss" -> IronTheme.bad; else -> IronTheme.text }
                            Row(horizontalArrangement = Arrangement.spacedBy(4.dp)) {
                                Text(verb, fontSize = 13.sp, fontWeight = FontWeight.Bold, color = tone)
                                Text("as ${store.powerName(w.power)}", fontSize = 13.sp, color = IronTheme.text)
                            }
                            Text("${w.team} · ${w.rounds} rounds · ${w.finishedAt.take(10)}", fontSize = 10.sp, color = IronTheme.dim)
                        }
                        if (w.html != null) {
                            BrassButton(onClick = { onOpenReport(w) }, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                                Text("War report", fontSize = 11.sp)
                            }
                        } else {
                            Text("report not kept", fontSize = 10.sp, color = IronTheme.dim)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun StatBox(value: String, label: String, modifier: Modifier = Modifier) {
    Column(
        horizontalAlignment = Alignment.CenterHorizontally,
        modifier = modifier
            .background(IronTheme.ink2, RoundedCornerShape(8.dp))
            .padding(vertical = 8.dp, horizontal = 4.dp),
    ) {
        Text(value, fontFamily = FontFamily.Serif, fontSize = 18.sp, fontWeight = FontWeight.Bold, color = IronTheme.text)
        Text(label, fontSize = 9.sp, fontWeight = FontWeight.SemiBold, letterSpacing = 0.8.sp, color = IronTheme.dim)
    }
}

/**
 * Displays the self-contained HTML war report from `packages/warbook` in an Android WebView,
 * with Print/Save-to-PDF (A4 via Android PrintManager) and HTML Share via FileProvider.
 */
@Composable
fun ReportDocumentScreen(
    title: String,
    html: String,
    onDone: () -> Unit,
) {
    val context = LocalContext.current
    var webViewRef by remember { mutableStateOf<WebView?>(null) }

    Column(modifier = Modifier.fillMaxSize().background(IronTheme.ink).safeDrawingPadding()) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.fillMaxWidth().background(IronTheme.ink).padding(horizontal = 12.dp, vertical = 8.dp),
        ) {
            Text(title, fontFamily = FontFamily.Serif, fontSize = 17.sp, fontWeight = FontWeight.Bold, color = IronTheme.text, modifier = Modifier.weight(1f))
            BrassButton(onClick = {
                webViewRef?.let { wv ->
                    val pm = context.getSystemService(Context.PRINT_SERVICE) as? PrintManager ?: return@let
                    val adapter = wv.createPrintDocumentAdapter(title)
                    val attrs = PrintAttributes.Builder()
                        .setMediaSize(PrintAttributes.MediaSize.ISO_A4)
                        .setColorMode(PrintAttributes.COLOR_MODE_COLOR)
                        .build()
                    pm.print(title, adapter, attrs)
                }
            }, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                Text("Print / PDF", fontSize = 12.sp)
            }
            BrassButton(onClick = { shareReportHtml(context, title, html) }, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                Text("Share", fontSize = 12.sp)
            }
            BrassButton(onClick = onDone, contentPadding = PaddingValues(horizontal = 10.dp, vertical = 4.dp)) {
                Text("Done", fontSize = 12.sp)
            }
        }
        AndroidView(
            modifier = Modifier.fillMaxSize(),
            factory = { ctx ->
                WebView(ctx).apply {
                    settings.javaScriptEnabled = false
                    settings.allowFileAccess = false
                    settings.allowContentAccess = false
                    settings.blockNetworkLoads = true
                    settings.builtInZoomControls = true
                    settings.displayZoomControls = false
                    settings.useWideViewPort = true
                    settings.loadWithOverviewMode = true
                    webViewClient = object : WebViewClient() {
                        override fun shouldOverrideUrlLoading(view: WebView?, request: WebResourceRequest?): Boolean = true
                    }
                    tag = html
                    loadDataWithBaseURL(null, html, "text/html", "UTF-8", null)
                    webViewRef = this
                }
            },
            update = { wv ->
                if (wv.tag != html) {
                    wv.tag = html
                    wv.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null)
                }
            },
            onRelease = { wv ->
                wv.stopLoading()
                wv.destroy()
                if (webViewRef === wv) webViewRef = null
            },
        )
    }
}

private fun shareReportHtml(context: Context, title: String, html: String) {
    runCatching {
        val dir = File(context.cacheDir, "reports").apply { mkdirs() }
        val file = File(dir, "iron-tide-report.html")
        file.writeText(html)
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.fileprovider", file)
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = "text/html"
            putExtra(Intent.EXTRA_SUBJECT, title)
            putExtra(Intent.EXTRA_STREAM, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        context.startActivity(Intent.createChooser(intent, "Share war report"))
    }
}
