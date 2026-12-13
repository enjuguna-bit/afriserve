package com.afriserve.customer.data

import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Path

interface CustomerApi {
    @POST("api/customer/auth/activate")
    suspend fun activate(@Body body: ActivateRequest): TokenResponse

    @POST("api/customer/auth/login")
    suspend fun login(@Body body: LoginRequest): TokenResponse

    @POST("api/customer/auth/logout")
    suspend fun logout(): MessageResponse

    @POST("api/customer/auth/change-pin")
    suspend fun changePin(@Body body: ChangePinRequest): TokenResponse

    @GET("api/customer/me")
    suspend fun me(): ProfileDto

    @GET("api/customer/loans")
    suspend fun loans(): LoanListResponse

    @GET("api/customer/loans/{id}")
    suspend fun loan(@Path("id") id: Long): LoanDetailResponse

    @GET("api/customer/eligibility")
    suspend fun eligibility(): EligibilityDto

    @GET("api/customer/loan-requests")
    suspend fun requests(): RequestListResponse

    @POST("api/customer/loan-requests")
    suspend fun submitRequest(@Body body: LoanRequestBody): LoanRequestDto

    @POST("api/customer/loan-requests/{id}/cancel")
    suspend fun cancelRequest(@Path("id") id: Long): MessageResponse
}
