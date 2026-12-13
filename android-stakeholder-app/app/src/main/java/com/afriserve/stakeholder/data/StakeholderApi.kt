package com.afriserve.stakeholder.data

import okhttp3.ResponseBody
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query
import retrofit2.http.Streaming

interface StakeholderApi {
    @POST("api/auth/login")
    suspend fun login(@Body body: LoginRequest): LoginResponse

    @POST("api/auth/logout")
    suspend fun logout(): ErrorResponse

    @GET("api/auth/me")
    suspend fun me(): MeDto

    @GET("api/branches")
    suspend fun branches(@Query("isActive") isActive: Boolean = true, @Query("limit") limit: Int = 200): BranchListResponse

    @GET("api/reports/performance/monthly")
    suspend fun monthlyIncome(@Query("month") month: String, @Query("branchId") branchId: Long?): MonthlyIncomeDto

    @GET("api/reports/performance/cashflow")
    suspend fun cashFlow(@Query("branchId") branchId: Long?): CashFlowDto

    @Streaming
    @GET("api/reports/performance/{report}")
    suspend fun export(
        @Path("report") report: String,
        @Query("format") format: String,
        @Query("month") month: String?,
        @Query("branchId") branchId: Long?,
    ): ResponseBody

    @GET("api/capital/cashflow-position")
    suspend fun capitalPosition(@Query("branchId") branchId: Long?): CapitalPositionDto

    @GET("api/capital/transactions")
    suspend fun capitalTransactions(
        @Query("branchId") branchId: Long?,
        @Query("status") status: String?,
        @Query("limit") limit: Int = 100,
    ): CapitalListResponse

    @POST("api/capital/deposits")
    suspend fun deposit(@Body body: CapitalSubmitBody): CapitalTransactionDto

    @POST("api/capital/withdrawals")
    suspend fun withdraw(@Body body: CapitalSubmitBody): WithdrawalResponse

    @POST("api/capital/transactions/{id}/approve")
    suspend fun approve(@Path("id") id: Long, @Body body: ApproveBody): CapitalTransactionDto

    @POST("api/capital/transactions/{id}/reject")
    suspend fun reject(@Path("id") id: Long, @Body body: RejectBody): CapitalTransactionDto
}
