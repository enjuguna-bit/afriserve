package com.afriserve.loanofficer.data.network.api

import com.afriserve.loanofficer.data.network.dto.ApiOfficer
import com.afriserve.loanofficer.data.network.dto.LoginRequest
import com.afriserve.loanofficer.data.network.dto.LoginResponse
import com.afriserve.loanofficer.data.network.dto.LogoutResponse
import com.afriserve.loanofficer.data.network.dto.RefreshTokenRequest
import com.afriserve.loanofficer.data.network.dto.RefreshTokenResponse
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.Header
import retrofit2.http.POST

interface AuthApi {
    @POST("/api/auth/login")
    suspend fun login(
        @Header("X-Tenant-ID") tenantId: String,
        @Body request: LoginRequest,
    ): LoginResponse

    @POST("/api/auth/refresh")
    suspend fun refresh(
        @Body request: RefreshTokenRequest,
    ): RefreshTokenResponse

    @GET("/api/auth/me")
    suspend fun me(): ApiOfficer

    /**
     * Blacklists the current access token, revokes the refresh token, and bumps
     * token_version on the server. Always call this before clearing the local session
     * so the old JWT cannot be replayed until it expires naturally.
     */
    @POST("/api/auth/logout")
    suspend fun logout(): LogoutResponse
}
