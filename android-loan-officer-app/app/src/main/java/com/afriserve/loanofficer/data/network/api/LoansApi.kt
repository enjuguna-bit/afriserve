package com.afriserve.loanofficer.data.network.api

import com.afriserve.loanofficer.data.network.dto.AppInviteResponse
import com.afriserve.loanofficer.data.network.dto.CreateLoanRequest
import com.afriserve.loanofficer.data.network.dto.CustomerLoanRequestListResponse
import com.afriserve.loanofficer.data.network.dto.DeclineCustomerRequestBody
import com.afriserve.loanofficer.data.network.dto.LinkLoanCollateralBody
import com.afriserve.loanofficer.data.network.dto.LinkLoanGuarantorBody
import com.afriserve.loanofficer.data.network.dto.RecommendCustomerRequestBody
import com.afriserve.loanofficer.data.network.dto.RecommendCustomerRequestResponse
import com.afriserve.loanofficer.data.network.dto.SimpleMessageResponse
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

    /** One-time activation code for the customer app (24 hours, single use). */
    @POST("/api/clients/{id}/app-invite")
    suspend fun inviteToCustomerApp(@Path("id") clientId: Long): AppInviteResponse

    /** Repeat-loan requests from the customer app; officers see their own clients. */
    @GET("/api/customer-loan-requests")
    suspend fun listCustomerRequests(@Query("status") status: String = "submitted"): CustomerLoanRequestListResponse

    @POST("/api/customer-loan-requests/{id}/recommend")
    suspend fun recommendCustomerRequest(
        @Path("id") requestId: Long,
        @Body body: RecommendCustomerRequestBody,
    ): RecommendCustomerRequestResponse

    @POST("/api/customer-loan-requests/{id}/decline")
    suspend fun declineCustomerRequest(
        @Path("id") requestId: Long,
        @Body body: DeclineCustomerRequestBody,
    ): SimpleMessageResponse

    @POST("/api/loans/{id}/guarantors")
    suspend fun linkGuarantor(@Path("id") loanId: Long, @Body body: LinkLoanGuarantorBody): kotlinx.serialization.json.JsonElement

    @POST("/api/loans/{id}/collaterals")
    suspend fun linkCollateral(@Path("id") loanId: Long, @Body body: LinkLoanCollateralBody): kotlinx.serialization.json.JsonElement
}
