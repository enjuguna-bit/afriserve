package com.afriserve.loanofficer.data.local

import android.content.Context
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.emptyPreferences
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.afriserve.loanofficer.BuildConfig
import java.io.IOException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch

private val Context.appConfigDataStore by preferencesDataStore(name = "officer_config")

data class OfficerAppConfig(
    val apiBaseUrl: String = BuildConfig.API_BASE_URL,
)

class AppConfigStore(
    private val appContext: Context,
    scope: CoroutineScope,
) {
    val currentConfig = MutableStateFlow(OfficerAppConfig(normalizeApiBaseUrl(BuildConfig.API_BASE_URL)))

    init {
        scope.launch {
            appContext.appConfigDataStore.data
                .catch { error ->
                    if (error is IOException) emit(emptyPreferences()) else throw error
                }
                .map { preferences ->
                    OfficerAppConfig(
                        apiBaseUrl = normalizeApiBaseUrl(
                            preferences[API_BASE_URL_KEY] ?: BuildConfig.API_BASE_URL,
                        ),
                    )
                }
                .collectLatest { currentConfig.value = it }
        }
    }

    suspend fun saveApiBaseUrl(value: String) {
        val normalized = normalizeApiBaseUrl(value)
        currentConfig.value = OfficerAppConfig(apiBaseUrl = normalized)
        appContext.appConfigDataStore.edit { preferences ->
            preferences[API_BASE_URL_KEY] = normalized
        }
    }

    companion object {
        private val API_BASE_URL_KEY = stringPreferencesKey("api_base_url")

        fun normalizeApiBaseUrl(rawValue: String): String {
            val trimmed = rawValue.trim()
            val withScheme = when {
                trimmed.isBlank() -> BuildConfig.API_BASE_URL
                trimmed.startsWith("http://", ignoreCase = true) -> trimmed
                trimmed.startsWith("https://", ignoreCase = true) -> trimmed
                else -> "http://$trimmed"
            }

            return if (withScheme.endsWith("/")) withScheme else "$withScheme/"
        }
    }
}
