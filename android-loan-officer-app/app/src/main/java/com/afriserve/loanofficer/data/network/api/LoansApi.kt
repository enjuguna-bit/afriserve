package com.afriserve.loanofficer.data.network.api

import com.afriserve.loanofficer.data.network.dto.CreateLoanRequest
import com.afriserve.loanofficer.data.network.dto.InstallmentDto
import com.afriserve.loanofficer.data.network.dto.LoanDetailDto
import com.afriserve.loanofficer.data.network.dto.LoanListResponse
import com.afriserve.loanofficer.data.network.dto.LoanProductDto
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

interface LoansApi {
    /**
     * Loans visible to the officer; the backend applies branch scope.
     * statusGroup=active_portfolio: active, restructured and overdue loans.
     * workflowStage=arrears: active loans with overdue installments.
     */
    @GET("/api/loans")
    suspend fun listLoans(
        @Query("officerId") officerId: Long? = null,
        @Query("clientId") clientId: Long? = null,
        @Query("status") status: String? = null,
        @Query("statusGroup") statusGroup: String? = null,
        @Query("workflowStage") workflowStage: String? = null,
        @Query("search") search: String? = null,
        @Query("sortBy") sortBy: String? = null,
        @Query("sortOrder") sortOrder: String? = null,
        @Query("limit") limit: Int = 50,
        @Query("offset") offset: Int = 0,
    ): LoanListResponse

    @GET("/api/loans/{id}")
    suspend fun getLoan(@Path("id") loanId: Long): LoanDetailDto

    @GET("/api/loans/{id}/installments")
    suspend fun getInstallments(@Path("id") loanId: Long): List<InstallmentDto>

    @GET("/api/loan-products")
    suspend fun listProducts(): List<LoanProductDto>

    /** Submits a loan application; it then waits for approval in the backend. */
    @POST("/api/loans")
    suspend fun createLoan(@Body request: CreateLoanRequest): LoanDetailDto
}
