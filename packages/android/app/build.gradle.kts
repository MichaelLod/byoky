plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("org.jetbrains.kotlin.plugin.compose")
}

import java.io.FileInputStream
import java.util.Properties

val keystorePropsFile = rootProject.file("keystore.properties")
val keystoreProps = Properties().apply {
    if (keystorePropsFile.exists()) load(FileInputStream(keystorePropsFile))
}

android {
    namespace = "com.byoky.app"
    compileSdk = 36

    defaultConfig {
        applicationId = "com.byoky.app"
        minSdk = 26
        targetSdk = 36
        versionCode = 33
        versionName = "1.1.4"

        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"

        // Live-provider smoke tests read API keys from the environment, in debug
        // builds only (see buildTypes): a release build never embeds them, even
        // if they're exported in the shell that runs scripts/release.sh.
        for (name in listOf("ANTHROPIC", "OPENAI", "GEMINI", "COHERE")) {
            buildConfigField("String", "TEST_${name}_KEY", "\"\"")
        }
    }

    if (keystorePropsFile.exists()) {
        signingConfigs {
            create("release") {
                storeFile = rootProject.file(keystoreProps["STORE_FILE"] as String)
                storePassword = keystoreProps["STORE_PASSWORD"] as String
                keyAlias = keystoreProps["KEY_ALIAS"] as String
                keyPassword = keystoreProps["KEY_PASSWORD"] as String
            }
        }
    }

    buildTypes {
        debug {
            // Never commit real keys; export them before ./gradlew connectedAndroidTest:
            //   export BYOKY_TEST_ANTHROPIC_KEY=sk-ant-...
            //   export BYOKY_TEST_OPENAI_KEY=sk-...
            //   export BYOKY_TEST_GEMINI_KEY=AIza...
            //   export BYOKY_TEST_COHERE_KEY=...
            // Unset keys stay empty and the tests skip via assumeTrue().
            for (name in listOf("ANTHROPIC", "OPENAI", "GEMINI", "COHERE")) {
                buildConfigField("String", "TEST_${name}_KEY", "\"${System.getenv("BYOKY_TEST_${name}_KEY") ?: ""}\"")
            }
        }
        release {
            isMinifyEnabled = true
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
            if (keystorePropsFile.exists()) {
                signingConfig = signingConfigs.getByName("release")
            }
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    kotlinOptions {
        jvmTarget = "17"
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    // Test vectors shared with core and iOS (endpoint policy, setup-token
    // shaping), so the JVM tests read the same file instead of a copy.
    sourceSets {
        getByName("test") {
            resources.srcDir("../../core/tests/vectors")
        }
        // The device tests run some of them against the embedded bundle.
        getByName("androidTest") {
            resources.srcDir("../../core/tests/vectors")
        }
    }
}

// Sync the @byoky/core mobile bundle into assets before any build that
// packages resources. The canonical bundle lives at
// packages/core/dist/mobile.js (built by `pnpm --filter @byoky/core build`)
// and the script in scripts/sync-mobile-bundle.sh copies it into both
// mobile app trees. This task is a fail-fast guard so a build never
// silently uses a stale or missing assets/mobile.js.
tasks.register("verifyMobileBundle") {
    description = "Verify the @byoky/core mobile.js bundle is present in assets."
    group = "verification"
    doLast {
        val bundle = file("src/main/assets/mobile.js")
        if (!bundle.exists()) {
            throw GradleException(
                "Missing src/main/assets/mobile.js. Run from the repo root:\n" +
                "  pnpm --filter @byoky/core build && ./scripts/sync-mobile-bundle.sh"
            )
        }
        logger.lifecycle("verifyMobileBundle: ${bundle.length()} bytes ok")
    }
}

tasks.matching { it.name == "preBuild" }.configureEach {
    dependsOn("verifyMobileBundle")
}

dependencies {
    // Compose BOM
    val composeBom = platform("androidx.compose:compose-bom:2024.12.01")
    implementation(composeBom)

    implementation("androidx.core:core-ktx:1.15.0")
    implementation("androidx.core:core-splashscreen:1.0.1")
    implementation("androidx.lifecycle:lifecycle-runtime-ktx:2.8.7")
    implementation("androidx.activity:activity-compose:1.9.3")

    // Compose
    implementation("androidx.compose.ui:ui")
    implementation("androidx.compose.ui:ui-graphics")
    implementation("androidx.compose.ui:ui-tooling-preview")
    implementation("androidx.compose.material3:material3")
    implementation("androidx.compose.material:material-icons-extended")
    implementation("androidx.navigation:navigation-compose:2.8.5")

    // Security / Crypto
    implementation("androidx.security:security-crypto:1.1.0-alpha06")

    // Fingerprint and face unlock. 1.4 needs a newer Android Gradle Plugin.
    implementation("androidx.biometric:biometric:1.1.0")
    // For the FragmentActivity its prompt attaches to. The 1.2.5 it brings
    // rejects the request codes of the activity result API (file pickers).
    implementation("androidx.fragment:fragment:1.8.5")

    // Networking
    implementation("com.squareup.okhttp3:okhttp:4.12.0")

    // JavaScript engine for the cross-family translation bridge.
    // We embed the @byoky/core IIFE bundle (assets/mobile.js) and run it via
    // Google's V8-backed sandbox so the translate layer is the same code on
    // mobile and desktop. Out-of-process for security — even a JS-side bug
    // can't reach credentials in the main process. Min API 26 (matches our
    // minSdk). Available on devices with WebView 110+ (Android 12L+ in
    // practice; gracefully degrades by throwing on older devices).
    implementation("androidx.javascriptengine:javascriptengine:1.0.0")
    // Also backs the in-wallet browser: WebViewCompat.addWebMessageListener
    // and addDocumentStartJavaScript (origin-scoped bridge injection).
    implementation("androidx.webkit:webkit:1.12.1")
    // kotlinx-coroutines-guava: lets us await ListenableFuture results from
    // suspend functions. Pinned to the 1.7.3 line that's already pulled in
    // transitively by androidx.lifecycle, to avoid two coroutines versions
    // colliding on the classpath.
    implementation("org.jetbrains.kotlinx:kotlinx-coroutines-guava:1.7.3")

    // Lifecycle (for auto-lock)
    implementation("androidx.lifecycle:lifecycle-process:2.8.7")

    // Debug
    debugImplementation("androidx.compose.ui:ui-tooling")

    // JVM unit tests (pure Kotlin logic such as AppUrl and the .byoky format).
    testImplementation("junit:junit:4.13.2")
    // android.jar only ships stubs for org.json; unit tests need the real thing.
    testImplementation("org.json:json:20240303")

    // Instrumented tests for the JS bridge. JavaScriptSandbox needs a real
    // Android runtime + WebView, so these run via `./gradlew connectedAndroidTest`
    // on a connected device or emulator (API ≥ 26 with WebView ≥ 110). Pure
    // JVM unit tests can't exercise the bridge.
    androidTestImplementation("androidx.test.ext:junit:1.2.1")
    androidTestImplementation("androidx.test:runner:1.6.2")
    androidTestImplementation("androidx.test:core-ktx:1.6.1")
    androidTestImplementation("androidx.test:rules:1.6.1")
    androidTestImplementation("org.jetbrains.kotlinx:kotlinx-coroutines-test:1.7.3")
    // Self-signed certificates for a local TLS server (the in-wallet
    // browser's certificate-error state).
    androidTestImplementation("com.squareup.okhttp3:okhttp-tls:4.12.0")
    // Compose UI tests: what a component hands to screen readers.
    androidTestImplementation(composeBom)
    androidTestImplementation("androidx.compose.ui:ui-test-junit4")
    // ui-test-junit4 brings Espresso 3.5, and before 3.7 Espresso reflects on
    // InputManager.getInstance, which API 36 no longer has: every Compose
    // test failed there before it started.
    androidTestImplementation("androidx.test.espresso:espresso-core:3.7.0")
    debugImplementation("androidx.compose.ui:ui-test-manifest")
}
