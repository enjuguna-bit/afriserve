package com.afriserve.loanofficer.data.network

import android.content.Context
import com.afriserve.loanofficer.BuildConfig
import com.afriserve.loanofficer.data.local.AppConfigStore
import com.afriserve.loanofficer.data.local.SessionStore
import com.afriserve.loanofficer.data.network.api.AuthApi
import com.afriserve.loanofficer.data.network.api.ClientsApi
import com.afriserve.loanofficer.data.network.api.LoansApi
import com.afriserve.loanofficer.data.network.api.UploadApi
import com.afriserve.loanofficer.data.network.dto.RefreshTokenRequest
import com.jakewharton.retrofit2.converter.kotlinx.serialization.asConverterFactory
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.ExperimentalSerializationApi
import kotlinx.serialization.json.Json
import okhttp3.HttpUrl.Companion.toHttpUrlOrNull
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.Response
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.Retrofit

@OptIn(ExperimentalSerializationApi::class)
class ApiFactory(
    context: Context,
    private val appConfigStore: AppConfigStore,
    private val sessionStore: SessionStore,
    private val json: Json,
) {
    @Suppress("unused")
    private val appContext = context.applicationContext
    private val refreshLock = Any()

    private val loggingInterceptor = HttpLoggingInterceptor().apply {
        level = if (BuildConfig.DEBUG) {
            HttpLoggingInterceptor.Level.BASIC
        } else {
            HttpLoggingInterceptor.Level.NONE
        }
    }

    private val refreshClient = OkHttpClient.Builder()
        .addInterceptor(::attachCommonHeaders)
        .apply {
            if (BuildConfig.DEBUG) {
                addInterceptor(loggingInterceptor)
            }
        }
        .build()

    private val refreshRetrofit = Retrofit.Builder()
        .baseUrl(normalizeBaseUrl(BuildConfig.API_BASE_URL))
        .client(refreshClient)
        .addConverterFactory(json.asConverterFactory(JSON_MEDIA_TYPE))
        .build()

    private val refreshAuthApi: AuthApi = refreshRetrofit.create(AuthApi::class.java)

    private val authAwareClient = OkHttpClient.Builder()
        .addInterceptor(::authenticatedRequestInterceptor)
        .apply {
            if (BuildConfig.DEBUG) {
                addInterceptor(loggingInterceptor)
            }
        }
        .build()

    private val retrofit = Retrofit.Builder()
        .baseUrl(normalizeBaseUrl(BuildConfig.API_BASE_URL))
        .client(authAwareClient)
        .addConverterFactory(json.asConverterFactory(JSON_MEDIA_TYPE))
        .build()

    val authApi: AuthApi = retrofit.create(AuthApi::class.java)
    val clientsApi: ClientsApi = retrofit.create(ClientsApi::class.java)
    val uploadApi: UploadApi = retrofit.create(UploadApi::class.java)
    val loansApi: LoansApi = retrofit.create(LoansApi::class.java)

    private fun attachCommonHeaders(chain: okhttp3.Interceptor.Chain): Response =
        chain.proceed(buildRequest(chain.request(), includeAuthorization = false))

    private fun authenticatedRequestInterceptor(chain: okhttp3.Interceptor.Chain): Response {
        val request = buildRequest(chain.request(), includeAuthorization = true)
        val response = chain.proceed(request)

        if (
            response.code != 401 ||
            isAuthRequest(request) ||
            request.header(RETRY_HEADER) == RETRY_HEADER_VALUE
        ) {
            return response
        }

        val refreshedToken = synchronized(refreshLock) {
            val requestToken = request.header("Authorization")
                ?.removePrefix("Bearer ")
                ?.trim()

            sessionStore.accessToken()
                ?.takeIf { latestToken ->
                    latestToken.isNotBlank() && latestToken != requestToken
                }
                ?: refreshAccessToken()
        } ?: return response

        response.close()
        val retriedRequest = buildRequest(
            request.newBuilder()
                .header(RETRY_HEADER, RETRY_HEADER_VALUE)
                .header("Authorization", "Bearer $refreshedToken")
                .build(),
            includeAuthorization = false,
        )
        return chain.proceed(retriedRequest)
    }

    private fun buildRequest(
        request: Request,
        includeAuthorization: Boolean,
    ): Request {
        val baseRequest = rewriteConfiguredBaseUrl(request)
        val session = sessionStore.snapshot()
        val builder = baseRequest.newBuilder()

        if (baseRequest.header("X-Tenant-ID").isNullOrBlank()) {
            builder.header("X-Tenant-ID", session?.tenantId?.takeIf { it.isNotBlank() } ?: BuildConfig.DEFAULT_TENANT_ID)
        }

        if (includeAuthorization) {
            val accessToken = session?.accessToken?.takeIf { it.isNotBlank() }
            if (!accessToken.isNullOrBlank() && baseRequest.header("Authorization").isNullOrBlank()) {
                builder.header("Authorization", "Bearer $accessToken")
            }
        }

        val body = baseRequest.body
        val isMultipart = body?.contentType()?.type == "multipart"
        if (body != null && !isMultipart && baseRequest.header("Content-Type").isNullOrBlank()) {
            builder.header("Content-Type", "application/json")
        }

        return builder.build()
    }

    private fun rewriteConfiguredBaseUrl(request: Request): Request {
        val configuredBaseUrl = appConfigStore.currentConfig.value.apiBaseUrl.toHttpUrlOrNull() ?: return request
        val originalUrl = request.url

        if (
            originalUrl.scheme == configuredBaseUrl.scheme &&
            originalUrl.host == configuredBaseUrl.host &&
            originalUrl.port == configuredBaseUrl.port
        ) {
            return request
        }

        val baseSegments = configuredBaseUrl.pathSegments.filter { it.isNotBlank() }
        val requestSegments = originalUrl.pathSegments.filter { it.isNotBlank() }
        val newUrlBuilder = configuredBaseUrl.newBuilder()
            .encodedPath("/" + (baseSegments + requestSegments).joinToString("/"))

        originalUrl.queryParameterNames.forEach { name ->
            originalUrl.queryParameterValues(name).forEach { value ->
                newUrlBuilder.addQueryParameter(name, value)
            }
        }

        return request.newBuilder()
            .url(newUrlBuilder.build())
            .build()
    }

    private fun refreshAccessToken(): String? {
        val session = sessionStore.snapshot() ?: return null
        val refreshToken = session.refreshToken.takeIf { it.isNotBlank() } ?: return runBlocking(Dispatchers.IO) {
            sessionStore.clear()
            null
        }

        val refreshed = runBlocking(Dispatchers.IO) {
            runCatching {
                refreshAuthApi.refresh(RefreshTokenRequest(token = refreshToken))
            }.getOrNull()
        } ?: return runBlocking(Dispatchers.IO) {
            sessionStore.clear()
            null
        }

        val nextAccessToken = refreshed.token.takeIf { it.isNotBlank() } ?: return runBlocking(Dispatchers.IO) {
            sessionStore.clear()
            null
        }

        runBlocking(Dispatchers.IO) {
            sessionStore.save(
                session.copy(
                    accessToken = nextAccessToken,
                    refreshToken = refreshed.refreshToken?.takeIf { it.isNotBlank() } ?: session.refreshToken,
                    permissions = refreshed.permissions.ifEmpty { session.permissions },
                ),
            )
        }

        return nextAccessToken
    }

    private fun isAuthRequest(request: Request): Boolean {
        val path = request.url.encodedPath
        return path.endsWith("/api/auth/login") || path.endsWith("/api/auth/refresh")
    }

    private companion object {
        val JSON_MEDIA_TYPE = "application/json".toMediaType()
        const val RETRY_HEADER = "X-Auth-Retry"
        const val RETRY_HEADER_VALUE = "1"

        fun normalizeBaseUrl(value: String): String =
            if (value.endsWith("/")) value else "$value/"
    }
}
