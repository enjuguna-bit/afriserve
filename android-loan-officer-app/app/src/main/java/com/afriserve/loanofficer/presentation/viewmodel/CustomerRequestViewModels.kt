package com.afriserve.loanofficer.presentation.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.afriserve.loanofficer.core.util.formatKes
import com.afriserve.loanofficer.data.network.ApiErrorParser
import com.afriserve.loanofficer.data.network.dto.AppInviteResponse
import com.afriserve.loanofficer.data.network.dto.CustomerLoanRequestDto
import com.afriserve.loanofficer.data.network.dto.RecommendCustomerRequestBody
import com.afriserve.loanofficer.data.repository.ClientSecurity
import com.afriserve.loanofficer.data.repository.PortfolioRepository
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

private fun Throwable.userText(): String = ApiErrorParser.normalize(this).userMessage

// ─── Customer app invite ────────────────────────────────────────────────────

data class AppInviteUiState(
    val isLoading: Boolean = false,
    val invite: AppInviteResponse? = null,
    val error: String? = null,
)

class AppInviteViewModel(private val repository: PortfolioRepository) : ViewModel() {
    private val _uiState = MutableStateFlow(AppInviteUiState())
    val uiState: StateFlow<AppInviteUiState> = _uiState.asStateFlow()

    fun invite(clientId: Long) {
        _uiState.value = AppInviteUiState(isLoading = true)
        viewModelScope.launch {
            runCatching { repository.inviteToCustomerApp(clientId) }
                .onSuccess { invite -> _uiState.value = AppInviteUiState(invite = invite) }
                .onFailure { error -> _uiState.value = AppInviteUiState(error = error.userText()) }
        }
    }

    fun dismiss() {
        _uiState.value = AppInviteUiState()
    }
}

// ─── Customer repeat-loan requests ─────────────────────────────────────────

data class RecommendForm(
    val request: CustomerLoanRequestDto,
    val principal: String,
    val termWeeks: String,
    val note: String = "",
    val security: ClientSecurity? = null,
    val securityError: String? = null,
    val selectedGuarantors: Set<Long> = emptySet(),
    val selectedCollaterals: Set<Long> = emptySet(),
    val isSubmitting: Boolean = false,
    val error: String? = null,
)

data class DeclineForm(
    val request: CustomerLoanRequestDto,
    val note: String = "",
    val isSubmitting: Boolean = false,
    val error: String? = null,
)

data class CustomerRequestsUiState(
    val isLoading: Boolean = true,
    val requests: List<CustomerLoanRequestDto> = emptyList(),
    val error: String? = null,
    val message: String? = null,
    val recommend: RecommendForm? = null,
    val decline: DeclineForm? = null,
)

/** Pure validation for the recommend form, kept outside the view model for unit tests. */
internal fun recommendProblem(principal: Double?, termWeeks: Int?, maxEligible: Double): String? = when {
    principal == null || principal <= 0.0 -> "Enter the amount to recommend"
    principal > maxEligible -> "The customer's limit is ${formatKes(maxEligible)}"
    termWeeks == null || termWeeks <= 0 -> "Enter the term in weeks"
    else -> null
}

class CustomerRequestsViewModel(private val repository: PortfolioRepository) : ViewModel() {
    private val _uiState = MutableStateFlow(CustomerRequestsUiState())
    val uiState: StateFlow<CustomerRequestsUiState> = _uiState.asStateFlow()

    init {
        load()
    }

    fun load() {
        _uiState.update { it.copy(isLoading = true, error = null) }
        viewModelScope.launch {
            runCatching { repository.customerRequests() }
                .onSuccess { requests -> _uiState.update { it.copy(isLoading = false, requests = requests) } }
                .onFailure { error -> _uiState.update { it.copy(isLoading = false, error = error.userText()) } }
        }
    }

    fun clearMessage() = _uiState.update { it.copy(message = null) }

    fun openRecommend(request: CustomerLoanRequestDto) {
        _uiState.update {
            it.copy(
                recommend = RecommendForm(
                    request = request,
                    principal = request.requestedPrincipal.toLong().toString(),
                    termWeeks = request.requestedTermWeeks.toString(),
                ),
            )
        }
        viewModelScope.launch {
            runCatching { repository.clientSecurity(request.clientId) }
                .onSuccess { security -> updateRecommend { form -> form.copy(security = security) } }
                .onFailure { error -> updateRecommend { form -> form.copy(securityError = error.userText()) } }
        }
    }

    fun closeRecommend() = _uiState.update { it.copy(recommend = null) }

    private fun updateRecommend(change: (RecommendForm) -> RecommendForm) =
        _uiState.update { state -> state.copy(recommend = state.recommend?.let(change)) }

    fun onPrincipal(value: String) = updateRecommend { it.copy(principal = value.filter(Char::isDigit).take(9), error = null) }
    fun onTerm(value: String) = updateRecommend { it.copy(termWeeks = value.filter(Char::isDigit).take(3), error = null) }
    fun onNote(value: String) = updateRecommend { it.copy(note = value.take(500)) }
    fun toggleGuarantor(id: Long) = updateRecommend {
        it.copy(selectedGuarantors = if (id in it.selectedGuarantors) it.selectedGuarantors - id else it.selectedGuarantors + id)
    }
    fun toggleCollateral(id: Long) = updateRecommend {
        it.copy(selectedCollaterals = if (id in it.selectedCollaterals) it.selectedCollaterals - id else it.selectedCollaterals + id)
    }

    fun submitRecommend() {
        val form = _uiState.value.recommend ?: return
        val principal = form.principal.toDoubleOrNull()
        val term = form.termWeeks.toIntOrNull()
        val problem = recommendProblem(principal, term, form.request.maxEligiblePrincipal)
        if (problem != null) {
            updateRecommend { it.copy(error = problem) }
            return
        }
        updateRecommend { it.copy(isSubmitting = true, error = null) }
        viewModelScope.launch {
            val result = runCatching {
                repository.recommendCustomerRequest(
                    form.request.id,
                    RecommendCustomerRequestBody(principal, term, form.note.trim().ifBlank { null }),
                )
            }
            val response = result.getOrElse { error ->
                updateRecommend { it.copy(isSubmitting = false, error = error.userText()) }
                return@launch
            }
            // The loan exists now; link the security the officer selected. Approval waits until
            // the product's guarantor and collateral minimums are linked.
            val loanId = response.loanId
            val failures = mutableListOf<String>()
            if (loanId != null) {
                form.selectedGuarantors.forEach { id ->
                    runCatching { repository.linkGuarantor(loanId, id) }.onFailure { failures += "guarantor: ${it.userText()}" }
                }
                form.selectedCollaterals.forEach { id ->
                    runCatching { repository.linkCollateral(loanId, id) }.onFailure { failures += "collateral: ${it.userText()}" }
                }
            }
            val message = when {
                failures.isNotEmpty() -> "Loan #$loanId created and sent for approval, but some security could not be linked (${failures.joinToString("; ")}). Link it from the web dashboard before the branch manager approves."
                form.selectedGuarantors.isEmpty() && form.selectedCollaterals.isEmpty() ->
                    "Loan #$loanId sent to the branch manager. Remember to link guarantors and collateral: approval waits for them."
                else -> "Loan #$loanId sent to the branch manager for approval."
            }
            _uiState.update { it.copy(recommend = null, message = message) }
            load()
        }
    }

    fun openDecline(request: CustomerLoanRequestDto) = _uiState.update { it.copy(decline = DeclineForm(request)) }
    fun closeDecline() = _uiState.update { it.copy(decline = null) }
    fun onDeclineNote(value: String) = _uiState.update { state ->
        state.copy(decline = state.decline?.copy(note = value.take(500), error = null))
    }

    fun submitDecline() {
        val form = _uiState.value.decline ?: return
        if (form.note.trim().length < 3) {
            _uiState.update { it.copy(decline = form.copy(error = "Tell the customer why (they will see this)")) }
            return
        }
        _uiState.update { it.copy(decline = form.copy(isSubmitting = true, error = null)) }
        viewModelScope.launch {
            runCatching { repository.declineCustomerRequest(form.request.id, form.note.trim()) }
                .onSuccess {
                    _uiState.update { it.copy(decline = null, message = "Request declined. The customer can see your reason in their app.") }
                    load()
                }
                .onFailure { error ->
                    _uiState.update { state -> state.copy(decline = state.decline?.copy(isSubmitting = false, error = error.userText())) }
                }
        }
    }
}
