package com.afriserve.customer.data.local

import android.content.SharedPreferences
import com.afriserve.customer.BuildConfig
import com.afriserve.customer.domain.model.AuthUser
import com.afriserve.customer.domain.model.CustomerNotification
import com.afriserve.customer.domain.model.SupportErrorLogEntry
import com.google.gson.Gson
import com.google.gson.reflect.TypeToken
import java.time.Instant
import java.util.UUID
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import org.mindrot.jbcrypt.BCrypt

const val KEY_ACCESS_TOKEN = "access_token"
const val KEY_REFRESH_TOKEN = "refresh_token"
const val KEY_CLIENT_ID = "client_id"
const val KEY_USER_JSON = "user_json"
private const val KEY_TENANT_ID = "tenant_id"

private const val KEY_PIN_HASH = "pin_hash"
private const val KEY_BIOMETRIC_ENABLED = "biometric_enabled"
private const val KEY_REMEMBER_ME = "remember_me"
private const val KEY_LAST_BACKGROUNDED_AT = "last_backgrounded_at"
private const val KEY_REAUTH_REQUIRED = "reauth_required"
private const val KEY_NOTIFICATIONS_JSON = "notifications_json"
private const val KEY_NOTIFICATIONS_ENABLED = "notifications_enabled"
private const val KEY_ERROR_LOG_JSON = "error_log_json"

@Singleton
class TokenStore @Inject constructor(
  private val sharedPreferences: SharedPreferences,
  private val gson: Gson,
) {
  private val notificationListType = object : TypeToken<List<CustomerNotification>>() {}.type
  private val errorLogListType = object : TypeToken<List<SupportErrorLogEntry>>() {}.type

  private val _authUser = MutableStateFlow(readAuthUser())
  private val _notifications = MutableStateFlow(readNotifications())

  val authUser: StateFlow<AuthUser?> = _authUser.asStateFlow()
  val notifications: StateFlow<List<CustomerNotification>> = _notifications.asStateFlow()

  fun getAccessToken(): String? = sharedPreferences.getString(KEY_ACCESS_TOKEN, null)

  fun getRefreshToken(): String? = sharedPreferences.getString(KEY_REFRESH_TOKEN, null)

  fun getTenantId(): String = sharedPreferences.getString(KEY_TENANT_ID, null)
    ?.takeIf { it.isNotBlank() }
    ?: BuildConfig.DEFAULT_TENANT_ID

  fun saveTenantId(tenantId: String) {
    val normalized = tenantId.trim()
    require(normalized.matches(Regex("^[a-zA-Z0-9_-]{2,64}$"))) { "Enter a valid tenant ID." }
    if (normalized != getTenantId()) clearAuthSession()
    sharedPreferences.edit().putString(KEY_TENANT_ID, normalized).apply()
  }

  fun getClientId(): Long? =
    if (sharedPreferences.contains(KEY_CLIENT_ID)) sharedPreferences.getLong(KEY_CLIENT_ID, 0L) else null

  fun hasActiveSession(): Boolean = !getAccessToken().isNullOrBlank()

  fun hasPin(): Boolean = !sharedPreferences.getString(KEY_PIN_HASH, null).isNullOrBlank()

  fun isBiometricEnabled(): Boolean = sharedPreferences.getBoolean(KEY_BIOMETRIC_ENABLED, false)

  fun isRememberMeEnabled(): Boolean = sharedPreferences.getBoolean(KEY_REMEMBER_ME, true)

  fun isReauthRequired(): Boolean = sharedPreferences.getBoolean(KEY_REAUTH_REQUIRED, false)

  fun saveRememberMe(enabled: Boolean) {
    sharedPreferences.edit().putBoolean(KEY_REMEMBER_ME, enabled).apply()
  }

  fun saveClientId(clientId: Long) {
    sharedPreferences.edit().putLong(KEY_CLIENT_ID, clientId).apply()
    _authUser.value = readAuthUser()
  }

  fun saveAuthUser(user: AuthUser) {
    sharedPreferences.edit()
      .putString(KEY_ACCESS_TOKEN, user.accessToken)
      .putString(KEY_REFRESH_TOKEN, user.refreshToken)
      .putString(KEY_USER_JSON, gson.toJson(user))
      .apply()
    user.clientId?.let { sharedPreferences.edit().putLong(KEY_CLIENT_ID, it).apply() }
    _authUser.value = user
  }

  fun updateTokens(accessToken: String, refreshToken: String?) {
    val current = _authUser.value
    sharedPreferences.edit()
      .putString(KEY_ACCESS_TOKEN, accessToken)
      .putString(KEY_REFRESH_TOKEN, refreshToken ?: getRefreshToken())
      .apply()
    if (current != null) {
      saveAuthUser(current.copy(accessToken = accessToken, refreshToken = refreshToken ?: current.refreshToken))
    }
  }

  fun clearAuthSession() {
    sharedPreferences.edit()
      .remove(KEY_ACCESS_TOKEN)
      .remove(KEY_REFRESH_TOKEN)
      .remove(KEY_CLIENT_ID)
      .remove(KEY_USER_JSON)
      .remove(KEY_LAST_BACKGROUNDED_AT)
      .remove(KEY_REAUTH_REQUIRED)
      .apply()
    _authUser.value = null
  }

  fun clearAll() {
    val tenantId = getTenantId()
    sharedPreferences.edit().clear().putString(KEY_TENANT_ID, tenantId).apply()
    _authUser.value = null
    _notifications.value = emptyList()
  }

  fun savePin(pin: String) {
    sharedPreferences.edit()
      .putString(KEY_PIN_HASH, BCrypt.hashpw(pin, BCrypt.gensalt()))
      .apply()
  }

  fun verifyPin(pin: String): Boolean {
    val storedHash = sharedPreferences.getString(KEY_PIN_HASH, null) ?: return false
    return runCatching { BCrypt.checkpw(pin, storedHash) }.getOrDefault(false)
  }

  fun setBiometricEnabled(enabled: Boolean) {
    sharedPreferences.edit().putBoolean(KEY_BIOMETRIC_ENABLED, enabled).apply()
  }

  fun markBackgrounded(nowMillis: Long = System.currentTimeMillis()) {
    if (!hasActiveSession()) return
    sharedPreferences.edit().putLong(KEY_LAST_BACKGROUNDED_AT, nowMillis).apply()
  }

  fun evaluateForeground(timeoutMillis: Long, nowMillis: Long = System.currentTimeMillis()) {
    if (!hasActiveSession()) return
    val lastBackgroundedAt = sharedPreferences.getLong(KEY_LAST_BACKGROUNDED_AT, 0L)
    if (lastBackgroundedAt > 0L && nowMillis - lastBackgroundedAt >= timeoutMillis && hasPin()) {
      sharedPreferences.edit().putBoolean(KEY_REAUTH_REQUIRED, true).apply()
    }
  }

  fun clearBackgroundedAt() {
    sharedPreferences.edit().remove(KEY_LAST_BACKGROUNDED_AT).apply()
  }

  fun clearReauthRequirement() {
    sharedPreferences.edit()
      .putBoolean(KEY_REAUTH_REQUIRED, false)
      .remove(KEY_LAST_BACKGROUNDED_AT)
      .apply()
  }

  fun appendNotification(notification: CustomerNotification) {
    val updated = (listOf(notification) + _notifications.value)
      .distinctBy { it.id }
      .take(50)
    sharedPreferences.edit().putString(KEY_NOTIFICATIONS_JSON, gson.toJson(updated)).apply()
    _notifications.value = updated
  }

  fun markNotificationRead(notificationId: String) {
    val updated = _notifications.value.map { item ->
      if (item.id == notificationId) item.copy(isRead = true) else item
    }
    sharedPreferences.edit().putString(KEY_NOTIFICATIONS_JSON, gson.toJson(updated)).apply()
    _notifications.value = updated
  }

  fun markAllNotificationsRead() {
    val updated = _notifications.value.map { it.copy(isRead = true) }
    sharedPreferences.edit().putString(KEY_NOTIFICATIONS_JSON, gson.toJson(updated)).apply()
    _notifications.value = updated
  }

  fun unreadNotificationCount(): Int = _notifications.value.count { !it.isRead }

  fun isNotificationsEnabled(): Boolean = sharedPreferences.getBoolean(KEY_NOTIFICATIONS_ENABLED, true)

  fun setNotificationsEnabled(enabled: Boolean) {
    sharedPreferences.edit().putBoolean(KEY_NOTIFICATIONS_ENABLED, enabled).apply()
  }

  fun appendErrorLog(message: String, code: Int? = null, endpoint: String? = null) {
    val current = readErrorLogEntries()
    val next = (listOf(
      SupportErrorLogEntry(
        id = UUID.randomUUID().toString(),
        message = message,
        code = code,
        endpoint = endpoint,
        createdAt = Instant.now().toString(),
      ),
    ) + current).take(50)
    sharedPreferences.edit().putString(KEY_ERROR_LOG_JSON, gson.toJson(next)).apply()
  }

  private fun readAuthUser(): AuthUser? =
    sharedPreferences.getString(KEY_USER_JSON, null)?.let { raw ->
      runCatching { gson.fromJson(raw, AuthUser::class.java) }.getOrNull()
    }

  private fun readNotifications(): List<CustomerNotification> =
    sharedPreferences.getString(KEY_NOTIFICATIONS_JSON, null)?.let { raw ->
      runCatching { gson.fromJson<List<CustomerNotification>>(raw, notificationListType) }.getOrNull()
    } ?: emptyList()

  private fun readErrorLogEntries(): List<SupportErrorLogEntry> =
    sharedPreferences.getString(KEY_ERROR_LOG_JSON, null)?.let { raw ->
      runCatching { gson.fromJson<List<SupportErrorLogEntry>>(raw, errorLogListType) }.getOrNull()
    } ?: emptyList()
}
