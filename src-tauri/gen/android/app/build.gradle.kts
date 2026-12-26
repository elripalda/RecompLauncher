import java.util.Properties
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    id("com.android.application")
    id("org.jetbrains.kotlin.android")
    id("rust")
}

val tauriProperties = Properties().apply {
    val propFile = file("tauri.properties")
    if (propFile.exists()) {
        propFile.inputStream().use { load(it) }
    }
}

// Releases are signed with RecompLauncher's own key (release.yml passes it in). Android only
// installs an update signed with the same key as the app already on the phone, so it never changes.
// Without it (test builds), the build machine's debug key is used.
val releaseKeystore: String? = System.getenv("RL_ANDROID_KEYSTORE")?.takeIf { it.isNotEmpty() }

android {
    compileSdk = 37
    namespace = "com.recomplauncher.app"
    defaultConfig {
        manifestPlaceholders["usesCleartextTraffic"] = "false"
        // TEST BUILD: an app of its own, so it sits beside the player's RecompLauncher.
        applicationId = "com.recomplauncher.app.inside"
        minSdk = 26
        targetSdk = 37
        versionCode = tauriProperties.getProperty("tauri.android.versionCode", "1").toInt()
        versionName = tauriProperties.getProperty("tauri.android.versionName", "1.0")
    }
    signingConfigs {
        if (releaseKeystore != null) {
            create("release") {
                storeFile = file(releaseKeystore)
                storePassword = System.getenv("RL_ANDROID_KEYSTORE_PASSWORD")
                keyAlias = System.getenv("RL_ANDROID_KEY_ALIAS")?.takeIf { it.isNotEmpty() } ?: "recomplauncher"
                keyPassword = System.getenv("RL_ANDROID_KEYSTORE_PASSWORD")
            }
        }
    }
    buildTypes {
        getByName("debug") {
            manifestPlaceholders["usesCleartextTraffic"] = "true"
            isDebuggable = true
            isJniDebuggable = true
            isMinifyEnabled = false
            packaging {
                jniLibs.keepDebugSymbols.add("*/arm64-v8a/*.so")
                jniLibs.keepDebugSymbols.add("*/armeabi-v7a/*.so")
                jniLibs.keepDebugSymbols.add("*/x86/*.so")
                jniLibs.keepDebugSymbols.add("*/x86_64/*.so")
            }
        }
        getByName("release") {
            // Test builds are signed with the build machine's debug key (kept between runs, see
            // android.yml), so a new one installs over the last without uninstalling it first.
            signingConfig = signingConfigs.getByName(if (releaseKeystore != null) "release" else "debug")
            optimization {
               enable = true
            }
            proguardFiles(
                *fileTree(".") {
                  include("**/*.pro")
                  exclude("build/**")
                }.files.toTypedArray()
            )
        }
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
    buildFeatures {
        buildConfig = true
    }
}

kotlin {
    compilerOptions {
        jvmTarget = JvmTarget.JVM_1_8
    }
}

rust {
    rootDirRel = "../../../"
}

dependencies {
    implementation("androidx.webkit:webkit:1.14.0")
    implementation("androidx.appcompat:appcompat:1.7.1")
    implementation("androidx.activity:activity-ktx:1.10.1")
    implementation("com.google.android.material:material:1.12.0")
    implementation("androidx.lifecycle:lifecycle-process:2.10.0")
    // Where a foldable folds (Flex mode, a TriFold's two folds): MainActivity.watchFolds.
    implementation("androidx.window:window:1.3.0")
    implementation("androidx.window:window-java:1.3.0")
    testImplementation("junit:junit:4.13.2")
    androidTestImplementation("androidx.test.ext:junit:1.1.4")
    androidTestImplementation("androidx.test.espresso:espresso-core:3.5.0")
}

apply(from = file("tauri.build.gradle.kts"))
