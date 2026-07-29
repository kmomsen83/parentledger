import org.jetbrains.kotlin.gradle.dsl.JvmTarget
import java.io.File
import java.util.Properties

plugins {
    id("com.android.application")
    // START: FlutterFire Configuration
    id("com.google.gms.google-services")
    id("com.google.firebase.crashlytics")
    // END: FlutterFire Configuration
    id("org.jetbrains.kotlin.android")
    id("dev.flutter.flutter-gradle-plugin")
}

val keystoreProperties = Properties()
val keystorePropertiesFile = rootProject.file("key.properties")
if (keystorePropertiesFile.exists()) {
    keystorePropertiesFile.inputStream().use { keystoreProperties.load(it) }
}

val localProperties = Properties()
val localPropertiesFile = rootProject.file("local.properties")
if (localPropertiesFile.exists()) {
    localPropertiesFile.inputStream().use { localProperties.load(it) }
}

fun mapsApiKeyProperty(): String =
    System.getenv("GOOGLE_MAPS_API_KEY")
        ?: localProperties.getProperty("GOOGLE_MAPS_API_KEY")
        ?: (project.findProperty("GOOGLE_MAPS_API_KEY") as String?)
        ?: (project.findProperty("GOOGLE_PLACES_API_KEY") as String?)
        ?: ""

android {
    namespace = "com.parentledger.app"
    compileSdk = flutter.compileSdkVersion
    ndkVersion = flutter.ndkVersion

    compileOptions {
        // Required by flutter_local_notifications (Java 8+ APIs on older Android).
        isCoreLibraryDesugaringEnabled = true
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    signingConfigs {
        create("release") {
            if (keystorePropertiesFile.exists()) {
                keyAlias = keystoreProperties.getProperty("keyAlias") ?: ""
                keyPassword = keystoreProperties.getProperty("keyPassword") ?: ""
                val storeFileProp = keystoreProperties.getProperty("storeFile")
                if (!storeFileProp.isNullOrBlank()) {
                    val candidate =
                        File(storeFileProp).takeIf { it.isAbsolute }
                            ?: rootProject.file(storeFileProp)
                    if (candidate.exists()) {
                        storeFile = candidate
                    }
                }
                storePassword = keystoreProperties.getProperty("storePassword") ?: ""
            }
        }
    }

    defaultConfig {
        applicationId = "com.parentledger.app"
        minSdk = flutter.minSdkVersion
        targetSdk = flutter.targetSdkVersion
        versionCode = flutter.versionCode
        versionName = flutter.versionName

        manifestPlaceholders["GOOGLE_MAPS_API_KEY"] = mapsApiKeyProperty()
    }

    buildTypes {
        release {
            val releaseCfg = signingConfigs.getByName("release")
            val releaseStoreOk =
                releaseCfg.storeFile != null && releaseCfg.storeFile!!.exists()
            // Allow a debug-keyed release build only when explicitly opted in
            // via `-PallowDebugSignedRelease=true` (local sanity checks). The
            // Play Store rejects debug-signed AABs, so we hard-fail otherwise.
            val allowDebugSignedRelease =
                (project.findProperty("allowDebugSignedRelease") as String?)
                    ?.toBoolean() ?: false
            if (keystorePropertiesFile.exists() && releaseStoreOk) {
                signingConfig = releaseCfg
            } else if (allowDebugSignedRelease) {
                logger.warn(
                    "[parentledger] Release build signed with DEBUG keystore — " +
                        "do NOT upload this AAB to Google Play.",
                )
                signingConfig = signingConfigs.getByName("debug")
            } else {
                throw GradleException(
                    "Release signing config is missing. Provide " +
                        "android/key.properties and the referenced .jks file " +
                        "before assembling release. To produce an unshippable " +
                        "debug-signed local build, pass " +
                        "-PallowDebugSignedRelease=true.",
                )
            }
            isMinifyEnabled = true
            isShrinkResources = true
            proguardFiles(
                getDefaultProguardFile("proguard-android-optimize.txt"),
                "proguard-rules.pro",
            )
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
    }
}

flutter {
    source = "../.."
}

dependencies {
    coreLibraryDesugaring("com.android.tools:desugar_jdk_libs:2.1.4")
}
