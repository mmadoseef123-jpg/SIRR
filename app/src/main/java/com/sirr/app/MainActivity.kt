package com.sirr.app

import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalLayoutDirection
import androidx.compose.ui.unit.LayoutDirection
import androidx.compose.ui.unit.dp
import org.signal.libsignal.protocol.IdentityKeyPair
import java.security.MessageDigest

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        window.setFlags(
            WindowManager.LayoutParams.FLAG_SECURE,
            WindowManager.LayoutParams.FLAG_SECURE,
        )

        // Build check only: the key lives in memory and is discarded on exit.
        val publicKey = IdentityKeyPair.generate().publicKey.serialize()
        val fingerprint = MessageDigest.getInstance("SHA-256")
            .digest(publicKey)
            .take(8)
            .joinToString(" ") { "%02X".format(it) }

        setContent {
            MaterialTheme(
                colorScheme = darkColorScheme(
                    background = Color(0xFF0B1630),
                    surface = Color(0xFF0B1630),
                    primary = Color(0xFF6EC6FF),
                ),
            ) {
                CompositionLocalProvider(LocalLayoutDirection provides LayoutDirection.Rtl) {
                    Surface(Modifier.fillMaxSize()) {
                        Column(
                            modifier = Modifier.padding(24.dp),
                            verticalArrangement = Arrangement.Center,
                            horizontalAlignment = Alignment.CenterHorizontally,
                        ) {
                            Text("سِرّ", style = MaterialTheme.typography.displayMedium)
                            Text("خصوصيتنا تبدأ من أجهزتنا.")
                            Text("اختبار libsignal: $fingerprint", Modifier.padding(top = 32.dp))
                        }
                    }
                }
            }
        }
    }
}
