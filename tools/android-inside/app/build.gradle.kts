plugins { id("com.android.application") }

android {
    compileSdk = 37
    namespace = "com.recomplauncher.insidetest"
    defaultConfig {
        applicationId = "com.recomplauncher.insidetest"
        minSdk = 26
        targetSdk = 37
        versionCode = 1
        versionName = "1"
    }
    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_1_8
        targetCompatibility = JavaVersion.VERSION_1_8
    }
}

// The same files the launcher is built from.
val shared = "../../../src-tauri/gen/android/app/src/main/java/com/recomplauncher/app/inside"
val copy = tasks.register<Copy>("insideFiles") {
    from(shared)
    into(layout.buildDirectory.dir("inside/com/recomplauncher/app/inside"))
}
android.sourceSets.getByName("main").java.srcDir(layout.buildDirectory.dir("inside").get().asFile)
tasks.named("preBuild") { dependsOn(copy) }
