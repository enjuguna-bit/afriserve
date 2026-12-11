package com.afriserve.customer.data.repository

import com.afriserve.customer.data.local.TokenStore
import com.afriserve.customer.data.remote.api.AuthApi
import com.afriserve.customer.data.remote.api.ClientApi
import com.afriserve.customer.data.remote.dto.auth.ChangePasswordRequest
import com.afriserve.customer.data.remote.dto.auth.ConfirmPasswordRequest
import com.afriserve.customer.data.remote.dto.auth.LoginRequest
import com.afriserve.customer.data.remote.dto.auth.LogoutRequest
import com.afriserve.customer.data.remote.dto.auth.RefreshRequest
import com.afriserve.customer.data.remote.dto.auth.ResetPasswordRequest
import com.afriserve.customer.domain.model.AuthUser
import com.afriserve.customer.utils.NetworkResult
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import retrofit2.HttpException

sealed interface AuthEvent {
  data object None : AuthEvent
  data object SessionExpired : AuthEvent
}

@Singleton
class AuthSessionManager @Inject constructor() {
  private val _authEvents = MutableStateFlow<AuthEvent>(AuthEvent.None)
  val authEvents: StateFlow<AuthEvent> = _authEvents.asStateFlow()

  fun emitSessionExpired() {
    _authEvents.value = AuthEvent.SessionExpired
  }

  fun clearAuthEvent() {
    _authEvents.value = AuthEvent.None
  }
}

interface AuthRepository {
  val authEvents: StateFlow<AuthEvent>

  fun currentUser(): AuthUser?
  fun hasPin(): Boolean
  fun isBiometricEnabled(): Boolean
  fun setBiometricEnabled(enabled: Boolean)
  fun markBackgrounded()
  fun evaluateForeground(timeoutMillis: Long)
  fun isReauthRequired(): Boolean
  fun clearReauthRequirement()
  fun clearAuthEvent()
  fun preferredTenantId(): String
  fun savePreferredTenantId(tenantId: String)
  fun savePin(pin: String): NetworkResult<Unit>
  fun verifyPin(pin: String): NetworkResult<Unit>

  suspend fun login(email: String, password: String, rememberMe: Boolean): NetworkResult<AuthUser>
  suspend fun validateSession(): NetworkResult<AuthUser>
  suspend fun refreshSession(): NetworkResult<AuthUser>
  suspend fun logout(): NetworkResult<Unit>
  suspend fun changePassword(currentPassword: String, newPassword: String): NetworkResult<String>
  suspend fun requestPasswordReset(email: String): NetworkResult<String>
  suspend fun confirmPasswordReset(token: String, newPassword: String): NetworkResult<String>
  suspend fun resolveClientId(): NetworkResult<Long>
}

@Singleton
class AuthRepositoryImpl @Inject constructor(
  private val authApi: AuthApi,
  private val clientApi: ClientApi,
  private val tokenStore: TokenStore,
  private val sessionManager: AuthSessionManager,
) : AuthRepository {
  override val authEvents: StateFlow<AuthEvent> = sessionManager.authEvents

  override fun currentUser(): AuthUser? = tokenStore.authUser.value

  override fun hasPin(): Boolean = tokenStore.hasPin()

  override fun isBiometricEnabled(): Boolean = tokenStore.isBiometricEnabled()

  override fun setBiometricEnabled(enabled: Boolean) {
    tokenStore.setBiometricEnabled(enabled)
  }

  override fun markBackgrounded() {
    tokenStore.markBackgrounded()
  }

  override fun evaluateForeground(timeoutMillis: Long) {
    tokenStore.evaluateForeground(timeoutMillis)
  }

  override fun isReauthRequired(): Boolean = tokenStore.isReauthRequired()

  override fun clearReauthRequirement() {
    tokenStore.clearReauthRequirement()
  }

  override fun clearAuthEvent() {
    sessionManager.clearAuthEvent()
  }

  override fun preferredTenantId(): String = tokenStore.getTenantId()

  override fun savePreferredTenantId(tenantId: String) = tokenStore.saveTenantId(tenantId)

  override fun savePin(pin: String): NetworkResult<Unit> = try {
    tokenStore.savePin(pin)
    NetworkResult.Success(Unit)
  } catch (error: Exception) {
    NetworkResult.Error(error.message ?: "Unable to save PIN.")
  }

  override fun verifyPin(pin: String): NetworkResult<Unit> =
    if (tokenStore.verifyPin(pin)) {
      tokenStore.clearReauthRequirement()
      NetworkResult.Success(Unit)
    } else {
      NetworkResult.Error("Incorrect PIN. Try again.")
    }

  override suspend fun login(email: String, password: String, rememberMe: Boolean): NetworkResult<AuthUser> =
    safeApiCall(tokenStore, "/api/auth/login") {
      performLogin(email, password, rememberMe)
    }.also { result ->
      if (result is NetworkResult.Error) tokenStore.clearAuthSession()
    }

  private suspend fun performLogin(email: String, password: String, rememberMe: Boolean): AuthUser {
    tokenStore.clearAuthSession()
    val loginResponse = authApi.login(LoginRequest(email = email.trim(), password = password))
    val accessToken = loginResponse.token?.takeIf { it.isNotBlank() }
      ?: error("Login response did not include an access token.")
    val authUser = loginResponse.user ?: error("Login response did not include user details.")
    tokenStore.saveRememberMe(rememberMe)

    val provisionalUser = authUser.toDomain(
      accessToken = accessToken,
      refreshToken = loginResponse.refreshToken,
      resolvedClientId = null,
    )
    tokenStore.saveAuthUser(provisionalUser)

    val resolvedClientId = resolveClientIdInternal()
    val user = provisionalUser.copy(clientId = resolvedClientId)
    tokenStore.saveAuthUser(user)
    tokenStore.clearReauthRequirement()
    return user
  }

  override suspend fun validateSession(): NetworkResult<AuthUser> =
    safeApiCall(tokenStore, "/api/auth/me") {
      val profile = authApi.me()
      val resolvedClientId = resolveClientIdInternal()
      val user = profile.toDomain(
        accessToken = tokenStore.getAccessToken(),
        refreshToken = tokenStore.getRefreshToken(),
        clientId = resolvedClientId,
      )
      tokenStore.saveAuthUser(user)
      user
    }.also { result ->
      if (result is NetworkResult.Error && result.code == 401) {
        val refreshed = refreshSession()
        if (refreshed is NetworkResult.Success) return refreshed
        tokenStore.clearAuthSession()
        sessionManager.emitSessionExpired()
      }
    }

  override suspend fun refreshSession(): NetworkResult<AuthUser> =
    safeApiCall(tokenStore, "/api/auth/refresh") {
      val refreshToken = tokenStore.getRefreshToken().orEmpty()
      require(refreshToken.isNotBlank()) { "Session expired. Please sign in again." }

      val refreshResponse = authApi.refresh(RefreshRequest(refreshToken))
      val accessToken = refreshResponse.token?.takeIf { it.isNotBlank() }
        ?: error("Refresh response did not include an access token.")
      tokenStore.updateTokens(accessToken, refreshResponse.refreshToken)

      val profile = authApi.me()
      val user = profile.toDomain(
        accessToken = accessToken,
        refreshToken = refreshResponse.refreshToken ?: tokenStore.getRefreshToken(),
        clientId = resolveClientIdInternal(),
      )
      tokenStore.saveAuthUser(user)
      user
    }.also { result ->
      if (result is NetworkResult.Error) {
        tokenStore.clearAuthSession()
        sessionManager.emitSessionExpired()
      }
    }

  override suspend fun logout(): NetworkResult<Unit> =
    try {
      runCatching {
        authApi.logout(LogoutRequest(refreshToken = tokenStore.getRefreshToken()))
      }
      tokenStore.clearAll()
      sessionManager.clearAuthEvent()
      NetworkResult.Success(Unit)
    } catch (error: Exception) {
      tokenStore.clearAll()
      sessionManager.clearAuthEvent()
      NetworkResult.Success(Unit)
    }

  override suspend fun changePassword(currentPassword: String, newPassword: String): NetworkResult<String> =
    safeApiCall(tokenStore, "/api/auth/change-password") {
      authApi.changePassword(
        ChangePasswordRequest(
          currentPassword = currentPassword,
          newPassword = newPassword,
        ),
      ).message ?: "Password updated successfully."
    }

  override suspend fun requestPasswordReset(email: String): NetworkResult<String> =
    safeApiCall(tokenStore, "/api/auth/reset-password/request") {
      authApi.requestPasswordReset(ResetPasswordRequest(email.trim())).message ?: "Password reset requested."
    }

  override suspend fun confirmPasswordReset(token: String, newPassword: String): NetworkResult<String> =
    safeApiCall(tokenStore, "/api/auth/reset-password/confirm") {
      authApi.confirmPasswordReset(
        ConfirmPasswordRequest(
          token = token,
          newPassword = newPassword,
        ),
      ).message ?: "Password reset successfully."
    }

  override suspend fun resolveClientId(): NetworkResult<Long> =
    safeApiCall(tokenStore, "/api/clients/me") { resolveClientIdInternal() }

  private suspend fun resolveClientIdInternal(): Long {
    val currentClient = try {
      clientApi.getCurrentClient()
    } catch (error: HttpException) {
      if (error.code() == 403 || error.code() == 404) {
        throw IllegalStateException("Customer portal access is not enabled for this account. Contact your institution.")
      }
      throw error
    }
    val clientId = currentClient.id.takeIf { it > 0L }
      ?: error("Your institution did not return a valid customer profile.")
    tokenStore.saveClientId(clientId)
    return clientId
  }
}
