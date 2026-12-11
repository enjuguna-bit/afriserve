package com.afriserve.customer.data.remote.interceptors

import com.afriserve.customer.data.local.TokenStore
import javax.inject.Inject
import javax.inject.Singleton
import okhttp3.Interceptor
import okhttp3.Response

@Singleton
class AuthInterceptor @Inject constructor(
  private val tokenStore: TokenStore,
) : Interceptor {
  override fun intercept(chain: Interceptor.Chain): Response {
    val request = chain.request()
    val path = request.url.encodedPath
    val isAuthEndpoint =
      path.endsWith("/api/auth/login") ||
      path.endsWith("/api/auth/refresh") ||
      path.endsWith("/api/auth/reset-password/request") ||
      path.endsWith("/api/auth/reset-password/confirm")
    val builder = request.newBuilder()
      .header("X-Tenant-ID", tokenStore.getTenantId())
    if (!isAuthEndpoint) {
      tokenStore.getAccessToken()?.takeIf { it.isNotBlank() }?.let { accessToken ->
        builder.header("Authorization", "Bearer $accessToken")
      }
    }
    return chain.proceed(builder.build())
  }
}
