package com.afriserve.loanofficer.data.network.api

import com.afriserve.loanofficer.data.network.dto.ClientDetailResponse
import com.afriserve.loanofficer.data.network.dto.ClientListResponse
import com.afriserve.loanofficer.data.network.dto.ClientLoansResponse
import com.afriserve.loanofficer.data.network.dto.ClientLoanSummaryDto
import com.afriserve.loanofficer.data.network.dto.ClientResponse
import com.afriserve.loanofficer.data.network.dto.CollateralRequest
import com.afriserve.loanofficer.data.network.dto.CollateralResponseDto
import com.afriserve.loanofficer.data.network.dto.CreateClientRequest
import com.afriserve.loanofficer.data.network.dto.FeePaymentRequest
import com.afriserve.loanofficer.data.network.dto.GuarantorRequest
import com.afriserve.loanofficer.data.network.dto.GuarantorResponseDto
import com.afriserve.loanofficer.data.network.dto.OnboardingStatusResponse
import com.afriserve.loanofficer.data.network.dto.UpdateClientKycRequest
import com.afriserve.loanofficer.data.network.dto.UpdateClientRequest
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.PATCH
import retrofit2.http.POST
import retrofit2.http.Path
import retrofit2.http.Query

interface ClientsApi {

    /** Create a new client during onboarding. */
    @POST("/api/clients")
    suspend fun createClient(
        @Body request: CreateClientRequest,
    ): ClientResponse

    /**
     * Update an existing client's details.
     * Only call this for *existing* clients — never as a redundant follow-up to createClient.
     */
    @PATCH("/api/clients/{id}")
    suspend fun updateClient(
        @Path("id") clientId: Long,
        @Body request: UpdateClientRequest,
    )

    @PATCH("/api/clients/{id}/kyc")
    suspend fun updateKyc(
        @Path("id") clientId: Long,
        @Body request: UpdateClientKycRequest,
    )

    @POST("/api/clients/{id}/guarantors")
    suspend fun addGuarantor(
        @Path("id") clientId: Long,
        @Body request: GuarantorRequest,
    )

    @POST("/api/clients/{id}/collaterals")
    suspend fun addCollateral(
        @Path("id") clientId: Long,
        @Body request: CollateralRequest,
    )

    @POST("/api/clients/{id}/fees")
    suspend fun recordFee(
        @Path("id") clientId: Long,
        @Body request: FeePaymentRequest,
    )

    @GET("/api/clients/{id}/onboarding-status")
    suspend fun getOnboardingStatus(
        @Path("id") clientId: Long,
    ): OnboardingStatusResponse

    /**
     * List clients visible to the authenticated officer.
     * Results are scoped to the officer's branch/region automatically by the backend.
     */
    @GET("/api/clients")
    suspend fun listClients(
        @Query("page") page: Int = 1,
        @Query("limit") limit: Int = 20,
        @Query("search") search: String? = null,
        @Query("onboarding_status") onboardingStatus: String? = null,
    ): ClientListResponse

    /** Fetch a single fully-hydrated client record by ID. */
    @GET("/api/clients/{id}")
    suspend fun getClient(
        @Path("id") clientId: Long,
    ): ClientDetailResponse

    /** All guarantors linked to this client (persisted on the server). */
    @GET("/api/clients/{id}/guarantors")
    suspend fun getClientGuarantors(
        @Path("id") clientId: Long,
    ): List<GuarantorResponseDto>

    /** All collateral items registered for this client on the server. */
    @GET("/api/clients/{id}/collaterals")
    suspend fun getClientCollaterals(
        @Path("id") clientId: Long,
    ): List<CollateralResponseDto>

    /** Loan applications and active loans associated with this client. */
    @GET("/api/clients/{id}/loans")
    suspend fun getClientLoans(
        @Path("id") clientId: Long,
    ): ClientLoansResponse
}
