package com.afriserve.customer

import android.content.Context
import com.afriserve.customer.data.CustomerApi
import com.afriserve.customer.data.CustomerRepository
import com.afriserve.customer.data.Session
import com.jakewharton.retrofit2.converter.kotlinx.serialization.asConverterFactory
import java.util.concurrent.TimeUnit
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import retrofit2.Retrofit

class AppContainer(context: Context) {
    val session = Session(context)

    private val json = Json {
        ignoreUnknownKeys = true
        explicitNulls = false
        coerceInputValues = true
    }

    private val httpClient = OkHttpClient.Builder()
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .addInterceptor { chain ->
            val request = chain.request()
            val builder = request.newBuilder()
                .header("Accept", "application/json")
                .header("X-Tenant-ID", BuildConfig.DEFAULT_TENANT_ID)
            session.token?.let { builder.header("Authorization", "Bearer $it") }
            val response = chain.proceed(builder.build())
            val isSignInCall = request.url.encodedPath.contains("/api/customer/auth/activate") ||
                request.url.encodedPath.contains("/api/customer/auth/login")
            if (response.code == 401 && !isSignInCall) {
                session.lock("Your session ended. Enter your PIN to continue.")
            }
            response
        }
        .build()

    private val api: CustomerApi = Retrofit.Builder()
        .baseUrl(BuildConfig.API_BASE_URL)
        .client(httpClient)
        .addConverterFactory(json.asConverterFactory("application/json".toMediaType()))
        .build()
        .create(CustomerApi::class.java)

    val repository = CustomerRepository(api, session, json)
}
