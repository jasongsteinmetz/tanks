import javax.inject.Inject

plugins {
  id("com.android.application") version "9.4.0"
}

/** Puts the built page into the app, so that it also starts without the internet. */
abstract class PackPage @Inject constructor(private val files: FileSystemOperations) : DefaultTask() {
  @get:InputDirectory
  @get:PathSensitive(PathSensitivity.RELATIVE)
  abstract val page: DirectoryProperty

  @get:OutputDirectory
  abstract val out: DirectoryProperty

  @TaskAction
  fun pack() {
    files.sync {
      from(page)
      // Compressed copies are for the server, and the map maker works only there.
      exclude("**/*.br", "maker.html")
      into(out.dir("page"))
    }
  }
}

android {
  namespace = "com.playyourmap.tanks"
  compileSdk = 36
  defaultConfig {
    applicationId = "com.playyourmap.tanks"
    // Android 9, which is also Fire OS 7.
    minSdk = 28
    targetSdk = 36
    // An update installs only over a lower number: -PversionCode=12
    versionCode = (findProperty("versionCode") as String?)?.toInt() ?: 1
    versionName = "0.1.$versionCode"
  }
  compileOptions {
    sourceCompatibility = JavaVersion.VERSION_17
    targetCompatibility = JavaVersion.VERSION_17
  }
  buildFeatures { buildConfig = true }
}

val packPage = tasks.register<PackPage>("packPage") {
  // Made by `npm run build` in the folder above.
  page.set(rootProject.layout.projectDirectory.dir("../dist/client"))
}

androidComponents {
  onVariants { it.sources.assets?.addGeneratedSourceDirectory(packPage, PackPage::out) }
}
