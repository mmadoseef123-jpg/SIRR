plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

android {
    namespace = "com.sirr.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.sirr.app"
        minSdk = 29
        targetSdk = 36
        versionCode = 1
        versionName = "0.1.0"
        // 64-bit ARM phones only, to keep the download small on slow networks.
        ndk { abiFilters += "arm64-v8a" }
        // The CI emulator is x86_64; it is added only for instrumented tests.
        if (project.hasProperty("emulatorTests")) ndk { abiFilters += "x86_64" }
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
    }

    // Without a matching NDK the native libraries ship with debug symbols.
    System.getenv("ANDROID_NDK_LATEST_HOME")?.let {
        ndkPath = it
        ndkVersion = File(it).name
    }

    compileOptions {
        isCoreLibraryDesugaringEnabled = true
        sourceCompatibility = JavaVersion.VERSION_21
        targetCompatibility = JavaVersion.VERSION_21
    }

    buildFeatures { compose = true }

    packaging {
        resources {
            excludes += setOf("libsignal_jni*.dylib", "signal_jni*.dll", "libsignal_jni*.so")
        }
        jniLibs {
            // Compress native libraries inside the APK: smaller download.
            useLegacyPackaging = true
            excludes += "**/libsignal_jni_testing.so"
        }
    }
}

kotlin { jvmToolchain(21) }

dependencies {
    val libsignal = "0.106.0"
    implementation("org.signal:libsignal-android:$libsignal")
    implementation("org.signal:libsignal-client:$libsignal")
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.5")

    implementation(platform("androidx.compose:compose-bom:2025.09.00"))
    implementation("androidx.compose.material3:material3")
    implementation("androidx.activity:activity-compose:1.10.1")

    androidTestImplementation("androidx.test.ext:junit:1.2.1")
    androidTestImplementation("androidx.test:runner:1.6.2")
}
