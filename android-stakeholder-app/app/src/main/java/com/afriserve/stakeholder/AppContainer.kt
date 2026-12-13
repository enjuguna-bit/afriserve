package com.afriserve.stakeholder

import android.content.Context
import com.afriserve.stakeholder.data.BranchDto
import com.afriserve.stakeholder.data.Session
import com.afriserve.stakeholder.data.StakeholderApi
import com.afriserve.stakeholder.data.StakeholderRepository
import com.jakewharton.retrofit2.converter.kotlinx.serialization.asConverterFactory
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import retrofit2.Retrofit

class AppContainer(context: Context) {
    val session = Session(context)

    /** Branch filter shared by all screens; null means every branch the user can see. */
    val selectedBranch = MutableStateFlow<BranchDto?>(null)

    private val json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
        coerceInputValues = true
        isLenient = true
    }

    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(60, TimeUnit.SECONDS)
        .addInterceptor { chain ->
            val request = chain.request()
            val builder = request.newBuilder()
                .header("X-Tenant-ID", BuildConfig.DEFAULT_TENANT_ID)
            session.token?.let { builder.header("Authorization", "Bearer $it") }
            val response = chain.proceed(builder.build())
            if (response.code == 401 && !request.url.encodedPath.endsWith("/api/auth/login")) {
                session.signOut("Your session has ended. Please sign in again.")
            }
            response
        }
        .build()

    private val api: StakeholderApi = Retrofit.Builder()
        .baseUrl(BuildConfig.API_BASE_URL)
        .client(httpClient)
        .addConverterFactory(json.asConverterFactory("application/json".toMediaType()))
        .build()
        .create(StakeholderApi::class.java)

    val repository = StakeholderRepository(context.applicationContext, api, session, json)
}
