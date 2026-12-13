package com.afriserve.loanofficer.data.repository

import com.afriserve.loanofficer.data.network.dto.AppInviteResponse
import com.afriserve.loanofficer.data.network.dto.CollateralResponseDto
import com.afriserve.loanofficer.data.network.dto.CustomerLoanRequestDto
import com.afriserve.loanofficer.data.network.dto.DeclineCustomerRequestBody
import com.afriserve.loanofficer.data.network.dto.GuarantorResponseDto
import com.afriserve.loanofficer.data.network.dto.LinkLoanCollateralBody
import com.afriserve.loanofficer.data.network.dto.LinkLoanGuarantorBody
import com.afriserve.loanofficer.data.network.dto.RecommendCustomerRequestBody
import com.afriserve.loanofficer.data.network.dto.RecommendCustomerRequestResponse
import com.afriserve.loanofficer.data.network.api.ClientsApi
import com.afriserve.loanofficer.data.network.api.LoansApi
import com.afriserve.loanofficer.data.network.dto.ClientDetailResponse
import com.afriserve.loanofficer.data.network.dto.ClientLoanSummaryDto
import com.afriserve.loanofficer.data.network.dto.ClientSummaryDto
import com.afriserve.loanofficer.data.network.dto.CreateLoanRequest
import com.afriserve.loanofficer.data.network.dto.InstallmentDto
import com.afriserve.loanofficer.data.network.dto.LoanDetailDto
import com.afriserve.loanofficer.data.network.dto.LoanListItemDto
import com.afriserve.loanofficer.data.network.dto.LoanProductDto
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.withContext

/** Which slice of the officer's book to show. */
enum class PortfolioFilter(val label: String) {
    ARREARS("In arrears"),
    ACTIVE("Active"),
    PENDING("Awaiting approval"),
}

data class ClientWithLoans(
    val client: ClientDetailResponse,
    val loans: List<ClientLoanSummaryDto>,
)

data class LoanWithSchedule(
    val loan: LoanDetailDto,
    val installments: List<InstallmentDto>,
)

/**
 * Online read/write access to clients and loans. Onboarding keeps its own
 * offline-first repository; these screens need live data.
 */
class PortfolioRepository(
    private val clientsApi: ClientsApi,
    private val loansApi: LoansApi,
) {
    suspend fun searchClients(query: String, limit: Int = 30): List<ClientSummaryDto> =
        withContext(Dispatchers.IO) {
            clientsApi.listClients(
                page = 1,
                limit = limit,
                search = query.trim().ifBlank { null },
            ).data
        }

    suspend fun loadClient(clientId: Long): ClientWithLoans = withContext(Dispatchers.IO) {
        coroutineScope {
            val client = async { clientsApi.getClient(clientId) }
            val loans = async { clientsApi.getClientLoans(clientId).loans }
            ClientWithLoans(client.await(), loans.await())
        }
    }

    suspend fun loadPortfolio(officerId: Long?, filter: PortfolioFilter): List<LoanListItemDto> =
        withContext(Dispatchers.IO) {
            val response = when (filter) {
                PortfolioFilter.ARREARS -> loansApi.listLoans(
                    officerId = officerId,
                    workflowStage = "arrears",
                    sortBy = "balance",
                    sortOrder = "desc",
                    limit = 200,
                )
                PortfolioFilter.ACTIVE -> loansApi.listLoans(
                    officerId = officerId,
                    statusGroup = "active_portfolio",
                    sortBy = "balance",
                    sortOrder = "desc",
                    limit = 200,
                )
                PortfolioFilter.PENDING -> loansApi.listLoans(
                    officerId = officerId,
                    status = "pending_approval",
                    limit = 200,
                )
            }
            response.data
        }

    suspend fun loadLoan(loanId: Long): LoanWithSchedule = withContext(Dispatchers.IO) {
        coroutineScope {
            val loan = async { loansApi.getLoan(loanId) }
            val installments = async { loansApi.getInstallments(loanId) }
            LoanWithSchedule(loan.await(), installments.await())
        }
    }

    suspend fun loadProducts(): List<LoanProductDto> = withContext(Dispatchers.IO) {
        loansApi.listProducts()
    }

    suspend fun applyForLoan(request: CreateLoanRequest): LoanDetailDto = withContext(Dispatchers.IO) {
        loansApi.createLoan(request)
    }

    suspend fun inviteToCustomerApp(clientId: Long): AppInviteResponse = withContext(Dispatchers.IO) {
        loansApi.inviteToCustomerApp(clientId)
    }

    suspend fun customerRequests(): List<CustomerLoanRequestDto> = withContext(Dispatchers.IO) {
        loansApi.listCustomerRequests().data
    }

    suspend fun clientSecurity(clientId: Long): ClientSecurity = withContext(Dispatchers.IO) {
        coroutineScope {
            val guarantors = async { clientsApi.getClientGuarantors(clientId) }
            val collaterals = async { clientsApi.getClientCollaterals(clientId) }
            ClientSecurity(guarantors.await(), collaterals.await())
        }
    }

    suspend fun recommendCustomerRequest(
        requestId: Long,
        body: RecommendCustomerRequestBody,
    ): RecommendCustomerRequestResponse = withContext(Dispatchers.IO) {
        loansApi.recommendCustomerRequest(requestId, body)
    }

    suspend fun declineCustomerRequest(requestId: Long, note: String) = withContext(Dispatchers.IO) {
        loansApi.declineCustomerRequest(requestId, DeclineCustomerRequestBody(note))
    }

    suspend fun linkGuarantor(loanId: Long, guarantorId: Long) = withContext(Dispatchers.IO) {
        loansApi.linkGuarantor(loanId, LinkLoanGuarantorBody(guarantorId))
    }

    suspend fun linkCollateral(loanId: Long, collateralAssetId: Long) = withContext(Dispatchers.IO) {
        loansApi.linkCollateral(loanId, LinkLoanCollateralBody(collateralAssetId))
    }
}

data class ClientSecurity(
    val guarantors: List<GuarantorResponseDto>,
    val collaterals: List<CollateralResponseDto>,
)
