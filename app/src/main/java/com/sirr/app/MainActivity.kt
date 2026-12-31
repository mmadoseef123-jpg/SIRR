package com.sirr.app

import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.res.stringResource
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDirection
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.setFlags(
            WindowManager.LayoutParams.FLAG_SECURE,
            WindowManager.LayoutParams.FLAG_SECURE,
        )
        val store = IdentityStore(this)
        setContent {
            MaterialTheme(
                colorScheme = darkColorScheme(
                    background = Color(0xFF0B1630),
                    surface = Color(0xFF0B1630),
                    primary = Color(0xFF6EC6FF),
                ),
            ) {
                CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
                    Surface(Modifier.fillMaxSize()) { IdentityScreen(store) }
                }
            }
        }
    }
}

private data class State(val fingerprint: String? = null, val broken: Boolean = false)

private fun read(store: IdentityStore): State =
    if (!store.exists()) State()
    else runCatching { State(store.load().fingerprint()) }.getOrElse { State(broken = true) }

@Composable
private fun IdentityScreen(store: IdentityStore) {
    var state by remember { mutableStateOf(read(store)) }
    var confirmDelete by remember { mutableStateOf(false) }

    Column(
        modifier = Modifier.padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp, Alignment.CenterVertically),
        horizontalAlignment = Alignment.CenterHorizontally,
    ) {
        Text(stringResource(R.string.app_name), style = MaterialTheme.typography.displayMedium)
        Text(stringResource(R.string.slogan), textAlign = TextAlign.Center)
        val fingerprint = state.fingerprint
        when {
            fingerprint != null -> {
                Text("بصمة هويتك")
                Text(
                    fingerprint,
                    style = MaterialTheme.typography.bodyLarge.copy(
                        fontFamily = FontFamily.Monospace,
                        textDirection = TextDirection.Ltr,
                    ),
                    textAlign = TextAlign.Center,
                )
            }
            state.broken -> Text("تعذّر فتح الهوية المحفوظة.", color = MaterialTheme.colorScheme.error)
            else -> Button(onClick = {
                state = runCatching { State(store.create().fingerprint()) }.getOrElse { State(broken = true) }
            }) { Text("إنشاء هويتي") }
        }
        if (state.fingerprint != null || state.broken) {
            TextButton(onClick = { confirmDelete = true }) { Text("حذف الهوية") }
        }
        Text(stringResource(R.string.not_ready), textAlign = TextAlign.Center)
    }

    if (confirmDelete) {
        AlertDialog(
            onDismissRequest = { confirmDelete = false },
            title = { Text("حذف الهوية؟") },
            text = { Text("لا يمكن استرجاعها بعد الحذف.") },
            confirmButton = {
                TextButton(onClick = {
                    store.delete()
                    state = State()
                    confirmDelete = false
                }) { Text("حذف") }
            },
            dismissButton = { TextButton(onClick = { confirmDelete = false }) { Text("إلغاء") } },
        )
    }
}
