package com.afriserve.customer.data.repository

import com.afriserve.customer.data.local.TokenStore
import com.afriserve.customer.data.remote.api.ClientApi
import com.afriserve.customer.data.remote.dto.asDoubleValue
import com.afriserve.customer.data.remote.dto.client.ClientHistoryResponse
import com.afriserve.customer.data.remote.dto.client.ClientResponse
import com.afriserve.customer.domain.model.ClientGuarantor
import com.afriserve.customer.domain.model.ClientProfile
import com.afriserve.customer.domain.model.CollateralAsset
import com.afriserve.customer.domain.model.OnboardingChecklist
import com.afriserve.customer.domain.model.ProfileVersion
import com.afriserve.customer.domain.model.Repayment
import com.afriserve.customer.domain.model.Loan
import com.afriserve.customer.utils.NetworkResult
import javax.inject.Inject
import javax.inject.Singleton
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope

data class Customer360Bundle(
  val profile: ClientProfile,
  val onboarding: OnboardingChecklist,
  val loans: List<Loan>,
  val recentRepayments: List<Repayment>,
  val guarantors: List<ClientGuarantor>,
  val collaterals: List<CollateralAsset>,
  val profileVersions: List<ProfileVersion>,
)

interface ClientRepository {
  suspend fun getCurrentClientProfile(): NetworkResult<ClientProfile>
  suspend fun getClientLoans(clientId: Long? = null): NetworkResult<List<Loan>>
  suspend fun getCustomer360(): NetworkResult<Customer360Bundle>
}

@Singleton
class ClientRepositoryImpl @Inject constructor(
  private val clientApi: ClientApi,
  private val authRepository: AuthRepository,
  private val tokenStore: TokenStore,
) : ClientRepository {
  override suspend fun getCurrentClientProfile(): NetworkResult<ClientProfile> =
    safeApiCall(tokenStore, "/api/clients/me") {
      val baseProfile: ClientResponse = clientApi.getCurrentClient()
      require(baseProfile.id > 0L) { "Institution returned an invalid customer profile." }
      val history = runCatching {
        clientApi.getHistory(baseProfile.id)
      }.getOrNull()

      baseProfile.toDomain(
        branchNameOverride = history?.clientProfile?.branchName,
        officerNameOverride = history?.clientProfile?.assignedOfficerName,
      )
    }

  override suspend fun getClientLoans(clientId: Long?): NetworkResult<List<Loan>> =
    safeApiCall(tokenStore, "/api/clients/{id}/loans") {
      val resolvedId = authRepository.resolveClientId().getOrNull() ?: error("Customer profile not found.")
      require(clientId == null || clientId == resolvedId) { "Requested customer does not match the signed-in account." }
      val baseLoans = clientApi.getClientLoans(resolvedId).loans.orEmpty().map { it.toDomain() }
      val historyLoans = runCatching { clientApi.getHistory(resolvedId).loans.orEmpty().map { it.toDomain() } }
        .getOrDefault(emptyList())
      mergeLoanSupplements(baseLoans, historyLoans)
    }

  override suspend fun getCustomer360(): NetworkResult<Customer360Bundle> =
    safeApiCall(tokenStore, "/api/clients/customer360") {
      coroutineScope {
        val baseProfile: ClientResponse = clientApi.getCurrentClient()
        val clientId = baseProfile.id
        require(clientId > 0L) { "Institution returned an invalid customer profile." }

        val historyDeferred = async { runCatching { clientApi.getHistory(clientId) }.getOrNull() }
        val onboardingDeferred = async {
          runCatching { clientApi.getOnboardingStatus(clientId).toDomain() }.getOrDefault(
            OnboardingChecklist(
              readyForLoanApplication = false,
              blockers = emptyList(),
              nextStep = null,
              guarantorCount = 0,
              collateralCount = 0,
              feesPaidAt = null,
            ),
          )
        }
        val loansDeferred = async {
          runCatching { clientApi.getClientLoans(clientId).loans.orEmpty().map { it.toDomain() } }
            .getOrDefault(emptyList())
        }
        val guarantorsDeferred = async {
          runCatching { clientApi.getGuarantors(clientId).map { it.toDomain() } }.getOrDefault(emptyList())
        }
        val collateralsDeferred = async {
          runCatching { clientApi.getCollaterals(clientId).map { it.toDomain() } }.getOrDefault(emptyList())
        }
        val profileVersionsDeferred = async {
          runCatching { clientApi.getProfileVersions(clientId).versions.orEmpty().map { it.toDomain() } }.getOrDefault(emptyList())
        }

        val history = historyDeferred.await()
        val loans = mergeLoanSupplements(loansDeferred.await(), history?.loans.orEmpty().map { it.toDomain() })
        val profileVersions = history?.profileVersions
          .orEmpty()
          .map { it.toDomain() }
          ?.takeIf { it.isNotEmpty() }
          ?: profileVersionsDeferred.await()
        Customer360Bundle(
          profile = baseProfile.toDomain(
            branchNameOverride = history?.clientProfile?.branchName,
            officerNameOverride = history?.clientProfile?.assignedOfficerName,
          ),
          onboarding = onboardingDeferred.await(),
          loans = loans,
          recentRepayments = history?.repaymentHistory.orEmpty().map { item ->
            Repayment(
              id = item.id,
              amount = item.amount.asDoubleValue(),
              appliedAmount = item.amount.asDoubleValue(),
              penaltyAmount = 0.0,
              interestAmount = 0.0,
              principalAmount = item.amount.asDoubleValue(),
              paidAt = item.paidAt.orEmpty(),
              paymentChannel = item.paymentChannel.orEmpty(),
              externalReceipt = item.externalReceipt,
              payerPhone = null,
            )
          },
          guarantors = guarantorsDeferred.await(),
          collaterals = collateralsDeferred.await(),
          profileVersions = profileVersions,
        )
      }
    }

  private fun mergeLoanSupplements(
    primaryLoans: List<Loan>,
    supplementalLoans: List<Loan>,
  ): List<Loan> {
    if (primaryLoans.isEmpty() && supplementalLoans.isNotEmpty()) return supplementalLoans
    if (supplementalLoans.isEmpty()) return primaryLoans
    val supplementalById = supplementalLoans.associateBy { it.id }
    return primaryLoans.map { loan ->
      val supplement = supplementalById[loan.id] ?: return@map loan
      loan.copy(
        officerName = loan.officerName ?: supplement.officerName,
        installmentCount = supplement.installmentCount.takeIf { it > 0 } ?: loan.installmentCount,
        paidInstallmentCount = supplement.paidInstallmentCount.takeIf { it > 0 } ?: loan.paidInstallmentCount,
        overdueInstallmentCount = supplement.overdueInstallmentCount.takeIf { it > 0 } ?: loan.overdueInstallmentCount,
        overdueAmount = supplement.overdueAmount.takeIf { it > 0.0 } ?: loan.overdueAmount,
      )
    }
  }
}
