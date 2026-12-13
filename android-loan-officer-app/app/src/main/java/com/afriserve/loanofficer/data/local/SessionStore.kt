package com.afriserve.loanofficer.data.local

import android.content.Context
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.emptyPreferences
import androidx.datastore.preferences.core.longPreferencesKey
import androidx.datastore.preferences.core.stringPreferencesKey
import androidx.datastore.preferences.preferencesDataStore
import com.afriserve.loanofficer.BuildConfig
import com.afriserve.loanofficer.core.security.PiiCipher
import com.afriserve.loanofficer.domain.model.OfficerSession
import java.io.IOException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.catch
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.firstOrNull
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.serialization.json.Json

private val Context.sessionDataStore by preferencesDataStore(name = "officer_session")

class SessionStore(
    context: Context,
    private val cipher: PiiCipher,
    private val json: Json = Json {
        ignoreUnknownKeys = true
        isLenient = true
    },
) {
    private val appContext = context.applicationContext
    private val scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)
    private val _currentSession = MutableStateFlow<OfficerSession?>(null)
    private val _isLoaded = MutableStateFlow(false)

    val currentSession: StateFlow<OfficerSession?> = _currentSession.asStateFlow()
    val isLoaded: StateFlow<Boolean> = _isLoaded.asStateFlow()

    init {
        scope.launch {
            appContext.sessionDataStore.data
                .catch { error ->
                    if (error is IOException) emit(emptyPreferences()) else throw error
                }
                .map(::readSession)
                .collectLatest { session ->
                    _currentSession.value = session
                    _isLoaded.value = true
                }
        }
    }

    suspend fun save(session: OfficerSession) {
        _currentSession.value = session
        _isLoaded.value = true
        appContext.sessionDataStore.edit { preferences ->
            preferences[SESSION_KEY] = cipher.encrypt(json.encodeToString(OfficerSession.serializer(), session))
            preferences.remove(LAST_BACKGROUNDED_AT_KEY)
        }
    }

    suspend fun clear() {
        _currentSession.value = null
        _isLoaded.value = true
        appContext.sessionDataStore.edit { preferences ->
            preferences.remove(SESSION_KEY)
            preferences.remove(LAST_BACKGROUNDED_AT_KEY)
        }
    }

    suspend fun updateBiometricEnabled(enabled: Boolean) {
        val session = currentSession.value ?: return
        save(session.copy(biometricEnabled = enabled))
    }

    fun snapshot(): OfficerSession? = currentSession.value

    fun accessToken(): String? =
        currentSession.value?.accessToken?.takeIf { it.isNotBlank() }

    fun refreshToken(): String? =
        currentSession.value?.refreshToken?.takeIf { it.isNotBlank() }

    fun tenantId(): String =
        currentSession.value?.tenantId?.takeIf { it.isNotBlank() }
            ?: BuildConfig.DEFAULT_TENANT_ID

    suspend fun markAppBackgrounded(atMillis: Long = System.currentTimeMillis()) {
        if (currentSession.value == null) {
            return
        }
        appContext.sessionDataStore.edit { preferences ->
            preferences[LAST_BACKGROUNDED_AT_KEY] = atMillis
        }
    }

    suspend fun clearBackgroundedAt() {
        appContext.sessionDataStore.edit { preferences ->
            preferences.remove(LAST_BACKGROUNDED_AT_KEY)
        }
    }

    suspend fun hasExceededInactivityTimeout(
        timeoutMillis: Long,
        nowMillis: Long = System.currentTimeMillis(),
    ): Boolean {
        if (currentSession.value == null) {
            return false
        }

        val lastBackgroundedAt = appContext.sessionDataStore.data
            .catch { error ->
                if (error is IOException) emit(emptyPreferences()) else throw error
            }
            .map { preferences -> preferences[LAST_BACKGROUNDED_AT_KEY] }
            .firstOrNull()
            ?: return false

        return nowMillis - lastBackgroundedAt >= timeoutMillis
    }

    private fun readSession(preferences: Preferences): OfficerSession? {
        val encrypted = preferences[SESSION_KEY] ?: return null
        return runCatching {
            json.decodeFromString(
                OfficerSession.serializer(),
                cipher.decrypt(encrypted),
            )
        }.getOrNull()
    }

    private companion object {
        val SESSION_KEY = stringPreferencesKey("session")
        val LAST_BACKGROUNDED_AT_KEY = longPreferencesKey("last_backgrounded_at")
    }
}
