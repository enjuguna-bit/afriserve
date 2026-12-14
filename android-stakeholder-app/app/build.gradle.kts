import java.io.File
import org.jetbrains.kotlin.gradle.dsl.JvmTarget

plugins {
    alias(libs.plugins.android.application)
    alias(libs.plugins.kotlin.android)
    alias(libs.plugins.kotlin.compose)
    alias(libs.plugins.kotlin.serialization)
}

val defaultReleaseBaseUrl = "https://afriserve-backend-api.enjuguna794.workers.dev/"
val defaultDebugBaseUrl = "http://10.0.2.2:3000/"

fun readBuildSecret(name: String): String? {
    val propertyValue = providers.gradleProperty(name).orNull?.trim().orEmpty()
    if (propertyValue.isNotEmpty()) return propertyValue
    return System.getenv(name).orEmpty().trim().ifEmpty { null }
}

fun resolveSigningFile(rawPath: String): File {
    val candidate = File(rawPath)
    if (candidate.isAbsolute) return candidate
    val rootRelative = rootDir.resolve(rawPath).normalize()
    return if (rootRelative.exists()) rootRelative else projectDir.resolve(rawPath).normalize()
}

fun normalizeBaseUrl(raw: String, fallback: String): String {
    val trimmed = raw.trim()
    if (trimmed.isEmpty()) return fallback
    val withScheme = if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) trimmed else "https://$trimmed"
    return if (withScheme.endsWith("/")) withScheme else "$withScheme/"
}

val releaseApiBaseUrl = normalizeBaseUrl(
    System.getenv("AFRISERVE_RELEASE_API_BASE_URL").orEmpty(),
    defaultReleaseBaseUrl,
)
check(releaseApiBaseUrl.startsWith("https://")) { "AFRISERVE_RELEASE_API_BASE_URL must use HTTPS." }
val debugApiBaseUrl = normalizeBaseUrl(System.getenv("AFRISERVE_API_BASE_URL").orEmpty(), defaultDebugBaseUrl)
val defaultTenantId = System.getenv("AFRISERVE_DEFAULT_TENANT_ID")?.trim()?.ifBlank { "default" } ?: "default"
check(defaultTenantId.matches(Regex("^[a-zA-Z0-9_-]{2,64}$"))) { "AFRISERVE_DEFAULT_TENANT_ID is invalid." }

val releaseStoreFile = readBuildSecret("MYAPP_UPLOAD_STORE_FILE")
val releaseKeyAlias = readBuildSecret("MYAPP_UPLOAD_KEY_ALIAS")
val releaseStorePassword = readBuildSecret("MYAPP_UPLOAD_STORE_PASSWORD")
val releaseKeyPassword = readBuildSecret("MYAPP_UPLOAD_KEY_PASSWORD")
val hasReleaseSigning = listOf(releaseStoreFile, releaseKeyAlias, releaseStorePassword, releaseKeyPassword)
    .all { !it.isNullOrBlank() }

android {
    namespace = "com.afriserve.stakeholder"
    compileSdk = 36

    signingConfigs {
        create("release") {
            if (hasReleaseSigning) {
                storeFile = resolveSigningFile(requireNotNull(releaseStoreFile))
                storePassword = requireNotNull(releaseStorePassword)
                keyAlias = requireNotNull(releaseKeyAlias)
                keyPassword = requireNotNull(releaseKeyPassword)
                enableV1Signing = true
                enableV2Signing = true
            }
        }
    }

    defaultConfig {
        applicationId = "com.afriserve.stakeholder"
        minSdk = 26
        targetSdk = 36
        versionCode = 3
        versionName = "1.1.1"
        testInstrumentationRunner = "androidx.test.runner.AndroidJUnitRunner"
        vectorDrawables.useSupportLibrary = true
        buildConfigField("String", "API_BASE_URL", "\"$releaseApiBaseUrl\"")
        buildConfigField("String", "DEFAULT_TENANT_ID", "\"$defaultTenantId\"")
    }

    buildTypes {
        release {
            isMinifyEnabled = true
            if (hasReleaseSigning) {
                signingConfig = signingConfigs.getByName("release")
            }
            proguardFiles(getDefaultProguardFile("proguard-android-optimize.txt"), "proguard-rules.pro")
        }
        debug {
            applicationIdSuffix = ".debug"
            versionNameSuffix = "-debug"
            buildConfigField("String", "API_BASE_URL", "\"$debugApiBaseUrl\"")
        }
    }

    compileOptions {
        sourceCompatibility = JavaVersion.VERSION_17
        targetCompatibility = JavaVersion.VERSION_17
    }

    buildFeatures {
        compose = true
        buildConfig = true
    }

    lint {
        textReport = true
        textOutput = file("stdout")
        abortOnError = true
    }

    packaging {
        resources {
            excludes += "/META-INF/{AL2.0,LGPL2.1}"
        }
    }
}

kotlin {
    compilerOptions {
        jvmTarget.set(JvmTarget.JVM_17)
    }
}

dependencies {
    implementation(platform(libs.androidx.compose.bom))
    implementation(libs.androidx.compose.ui)
    implementation(libs.androidx.compose.ui.tooling.preview)
    implementation(libs.androidx.compose.foundation)
    implementation(libs.androidx.compose.material3)
    implementation(libs.androidx.compose.material.icons.extended)
    implementation(libs.androidx.core.ktx)
    implementation(libs.androidx.activity.compose)
    implementation(libs.androidx.lifecycle.runtime.compose)
    implementation(libs.androidx.lifecycle.viewmodel.compose)
    implementation(libs.androidx.lifecycle.process)
    implementation(libs.androidx.navigation.compose)
    implementation(libs.okhttp)
    implementation(libs.retrofit)
    implementation(libs.retrofit.kotlinx.serialization)
    implementation(libs.kotlinx.coroutines.android)
    implementation(libs.kotlinx.serialization.json)

    debugImplementation(libs.androidx.compose.ui.tooling)

    testImplementation(libs.junit)
    testImplementation(libs.kotlinx.coroutines.test)
}
