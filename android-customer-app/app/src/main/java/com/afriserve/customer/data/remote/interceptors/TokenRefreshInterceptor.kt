package com.afriserve.customer.data.remote.interceptors

import com.afriserve.customer.BuildConfig
import com.afriserve.customer.data.local.TokenStore
import com.afriserve.customer.data.remote.dto.auth.RefreshRequest
import com.afriserve.customer.data.remote.dto.auth.RefreshResponse
import com.afriserve.customer.data.repository.AuthSessionManager
import com.google.gson.Gson
import javax.inject.Inject
import javax.inject.Singleton
import okhttp3.Authenticator
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.Route

@Singleton
class TokenRefreshAuthenticator @Inject constructor(
  private val tokenStore: TokenStore,
  private val gson: Gson,
  private val sessionManager: AuthSessionManager,
) : Authenticator {
  private val refreshClient: OkHttpClient = OkHttpClient.Builder().build()
  private val lock = Any()

  override fun authenticate(route: Route?, response: Response): Request? {
    if (responseCount(response) >= 2) return null
    if (response.request.url.encodedPath.startsWith("/api/auth/")) return null

    synchronized(lock) {
      val latestAccessToken = tokenStore.getAccessToken()
      val originalAccessToken = response.request.header("Authorization")
        ?.removePrefix("Bearer ")
        ?.trim()

      if (!latestAccessToken.isNullOrBlank() && latestAccessToken != originalAccessToken) {
        return response.request.newBuilder()
          .header("Authorization", "Bearer $latestAccessToken")
          .build()
      }

      val refreshToken = tokenStore.getRefreshToken() ?: return expireSession()
      val refreshResponse = refresh(refreshToken) ?: return expireSession()
      val accessToken = refreshResponse.token?.takeIf { it.isNotBlank() } ?: return expireSession()

      tokenStore.updateTokens(accessToken, refreshResponse.refreshToken ?: refreshToken)
      return response.request.newBuilder()
        .header("Authorization", "Bearer $accessToken")
        .build()
    }
  }

  private fun refresh(refreshToken: String): RefreshResponse? = runCatching {
    val body = gson.toJson(RefreshRequest(token = refreshToken))
      .toRequestBody("application/json".toMediaType())
    val request = Request.Builder()
      .url("${BuildConfig.API_BASE_URL}api/auth/refresh")
      .header("X-Tenant-ID", tokenStore.getTenantId())
      .post(body)
      .build()

    refreshClient.newCall(request).execute().use { response ->
      if (!response.isSuccessful) {
        return null
      }

      val payload = response.body?.string().orEmpty()
      gson.fromJson(payload, RefreshResponse::class.java)
    }
  }.getOrNull()

  private fun expireSession(): Request? {
    tokenStore.clearAuthSession()
    sessionManager.emitSessionExpired()
    return null
  }

  private fun responseCount(response: Response): Int {
    var count = 1
    var prior = response.priorResponse
    while (prior != null) {
      count += 1
      prior = prior.priorResponse
    }
    return count
  }
}
