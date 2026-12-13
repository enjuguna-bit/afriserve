package com.afriserve.loanofficer.presentation.viewmodel

import androidx.lifecycle.SavedStateHandle
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.afriserve.loanofficer.data.local.SessionStore
import com.afriserve.loanofficer.data.network.ApiErrorParser
import com.afriserve.loanofficer.data.network.dto.ClientSummaryDto
import com.afriserve.loanofficer.data.network.dto.CreateLoanRequest
import com.afriserve.loanofficer.data.network.dto.LoanListItemDto
import com.afriserve.loanofficer.data.network.dto.LoanProductDto
import com.afriserve.loanofficer.data.repository.ClientWithLoans
import com.afriserve.loanofficer.data.repository.LoanWithSchedule
import com.afriserve.loanofficer.data.repository.PortfolioFilter
import com.afriserve.loanofficer.data.repository.PortfolioRepository
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharedFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asSharedFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

private fun Throwable.userMessage(): String = ApiErrorParser.normalize(this).userMessage

// ─── Client search ───────────────────────────────────────────────────────────

data class ClientsUiState(
    val query: String = "",
    val results: List<ClientSummaryDto> = emptyList(),
    val isLoading: Boolean = false,
    val error: String? = null,
)

class ClientsViewModel(
    private val repository: PortfolioRepository,
) : ViewModel() {
    private val _uiState = MutableStateFlow(ClientsUiState())
    val uiState: StateFlow<ClientsUiState> = _uiState.asStateFlow()
    private var searchJob: Job? = null

    init {
        search(immediate = true)
    }

    fun onQueryChange(query: String) {
        _uiState.update { it.copy(query = query) }
        search(immediate = false)
    }

    fun retry() = search(immediate = true)

    private fun search(immediate: Boolean) {
        searchJob?.cancel()
        searchJob = viewModelScope.launch {
            if (!immediate) delay(SEARCH_DEBOUNCE_MS)
            val query = _uiState.value.query
            _uiState.update { it.copy(isLoading = true, error = null) }
            runCatching { repository.searchClients(query) }
                .onSuccess { results -> _uiState.update { it.copy(results = results, isLoading = false) } }
                .onFailure { error -> _uiState.update { it.copy(isLoading = false, error = error.userMessage()) } }
        }
    }

    private companion object {
        const val SEARCH_DEBOUNCE_MS = 350L
    }
}

// ─── Client detail and loan application ──────────────────────────────────────

data class LoanApplicationForm(
    val productId: Long? = null,
    val principal: String = "",
    val termWeeks: String = "",
    val purpose: String = "",
    val isSubmitting: Boolean = false,
    val error: String? = null,
)

data class ClientDetailUiState(
    val clientId: Long,
    val data: ClientWithLoans? = null,
    val isLoading: Boolean = true,
    val error: String? = null,
    val products: List<LoanProductDto> = emptyList(),
    val application: LoanApplicationForm? = null,
    val message: String? = null,
)

sealed interface ClientDetailEvent {
    data class LoanSubmitted(val loanId: Long) : ClientDetailEvent
}

class ClientDetailViewModel(
    savedStateHandle: SavedStateHandle,
    private val repository: PortfolioRepository,
) : ViewModel() {
    private val clientId: Long = checkNotNull(savedStateHandle.get<String>("clientId")).toLong()
    private val _uiState = MutableStateFlow(ClientDetailUiState(clientId = clientId))
    val uiState: StateFlow<ClientDetailUiState> = _uiState.asStateFlow()
    private val _events = MutableSharedFlow<ClientDetailEvent>()
    val events: SharedFlow<ClientDetailEvent> = _events.asSharedFlow()

    init {
        load()
    }

    fun load() {
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, error = null) }
            runCatching { repository.loadClient(clientId) }
                .onSuccess { data -> _uiState.update { it.copy(data = data, isLoading = false) } }
                .onFailure { error -> _uiState.update { it.copy(isLoading = false, error = error.userMessage()) } }
        }
    }

    fun openApplication() {
        _uiState.update { it.copy(application = LoanApplicationForm(), message = null) }
        if (_uiState.value.products.isNotEmpty()) {
            selectDefaultProduct()
            return
        }
        viewModelScope.launch {
            runCatching { repository.loadProducts() }
                .onSuccess { products ->
                    _uiState.update { it.copy(products = products) }
                    selectDefaultProduct()
                }
                .onFailure { error -> updateForm { it.copy(error = error.userMessage()) } }
        }
    }

    fun closeApplication() {
        _uiState.update { it.copy(application = null) }
    }

    fun onProductSelected(productId: Long) {
        val product = _uiState.value.products.firstOrNull { it.id == productId }
        updateForm { form ->
            form.copy(
                productId = productId,
                termWeeks = product?.minTermWeeks?.toString() ?: form.termWeeks,
                error = null,
            )
        }
    }

    fun onPrincipalChange(value: String) = updateForm { it.copy(principal = value.filter(Char::isDigit).take(9), error = null) }

    fun onTermChange(value: String) = updateForm { it.copy(termWeeks = value.filter(Char::isDigit).take(3), error = null) }

    fun onPurposeChange(value: String) = updateForm { it.copy(purpose = value.take(500), error = null) }

    fun submitApplication() {
        val form = _uiState.value.application ?: return
        val product = _uiState.value.products.firstOrNull { it.id == form.productId }
        val principal = form.principal.toDoubleOrNull()
        val term = form.termWeeks.toIntOrNull()
        val problem = validateApplication(principal, term, product)
        if (problem != null) {
            updateForm { it.copy(error = problem) }
            return
        }
        viewModelScope.launch {
            updateForm { it.copy(isSubmitting = true, error = null) }
            runCatching {
                repository.applyForLoan(
                    CreateLoanRequest(
                        clientId = clientId,
                        principal = requireNotNull(principal),
                        termWeeks = requireNotNull(term),
                        productId = form.productId,
                        purpose = form.purpose.trim().ifBlank { null },
                    ),
                )
            }.onSuccess { loan ->
                _uiState.update { it.copy(application = null, message = "Application submitted for approval.") }
                load()
                _events.emit(ClientDetailEvent.LoanSubmitted(loan.id))
            }.onFailure { error ->
                updateForm { it.copy(isSubmitting = false, error = error.userMessage()) }
            }
        }
    }

    private fun selectDefaultProduct() {
        val first = _uiState.value.products.firstOrNull() ?: return
        if (_uiState.value.application?.productId == null) onProductSelected(first.id)
    }

    private fun updateForm(transform: (LoanApplicationForm) -> LoanApplicationForm) {
        _uiState.update { state -> state.application?.let { state.copy(application = transform(it)) } ?: state }
    }
}

/** Mirrors the backend's checks so officers see problems before submitting. */
internal fun validateApplication(principal: Double?, termWeeks: Int?, product: LoanProductDto?): String? {
    if (principal == null || principal <= 0.0) return "Enter the amount the client is asking for."
    if (termWeeks == null || termWeeks <= 0) return "Enter the loan term in weeks."
    if (product != null) {
        product.minPrincipal?.takeIf { it > 0 && principal < it }?.let {
            return "The minimum for ${product.name ?: "this product"} is KES ${it.toLong()}."
        }
        product.maxPrincipal?.takeIf { it > 0 && principal > it }?.let {
            return "The maximum for ${product.name ?: "this product"} is KES ${it.toLong()}."
        }
        product.minTermWeeks?.takeIf { it > 0 && termWeeks < it }?.let { return "The shortest term is $it weeks." }
        product.maxTermWeeks?.takeIf { it > 0 && termWeeks > it }?.let { return "The longest term is $it weeks." }
    }
    return null
}

// ─── Portfolio ───────────────────────────────────────────────────────────────

data class PortfolioUiState(
    val filter: PortfolioFilter = PortfolioFilter.ARREARS,
    val loans: List<LoanListItemDto> = emptyList(),
    val isLoading: Boolean = true,
    val error: String? = null,
) {
    val totalBalance: Double get() = loans.sumOf { it.balance ?: 0.0 }
    val totalOverdue: Double get() = loans.sumOf { it.overdueAmount ?: 0.0 }
}

class PortfolioViewModel(
    private val repository: PortfolioRepository,
    private val sessionStore: SessionStore,
) : ViewModel() {
    private val _uiState = MutableStateFlow(PortfolioUiState())
    val uiState: StateFlow<PortfolioUiState> = _uiState.asStateFlow()
    private var loadJob: Job? = null

    init {
        load()
    }

    fun onFilterSelected(filter: PortfolioFilter) {
        if (filter == _uiState.value.filter) return
        _uiState.update { it.copy(filter = filter, loans = emptyList()) }
        load()
    }

    fun load() {
        loadJob?.cancel()
        loadJob = viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, error = null) }
            // Loan officers see their own book; managers see everything in their scope.
            val session = sessionStore.snapshot()
            val officerId = session?.officerId?.takeIf { session.role.equals("loan_officer", ignoreCase = true) }
            runCatching { repository.loadPortfolio(officerId, _uiState.value.filter) }
                .onSuccess { loans -> _uiState.update { it.copy(loans = loans, isLoading = false) } }
                .onFailure { error -> _uiState.update { it.copy(isLoading = false, error = error.userMessage()) } }
        }
    }
}

// ─── Loan detail ─────────────────────────────────────────────────────────────

data class LoanDetailUiState(
    val loanId: Long,
    val data: LoanWithSchedule? = null,
    val isLoading: Boolean = true,
    val error: String? = null,
)

class LoanDetailViewModel(
    savedStateHandle: SavedStateHandle,
    private val repository: PortfolioRepository,
) : ViewModel() {
    private val loanId: Long = checkNotNull(savedStateHandle.get<String>("loanId")).toLong()
    private val _uiState = MutableStateFlow(LoanDetailUiState(loanId = loanId))
    val uiState: StateFlow<LoanDetailUiState> = _uiState.asStateFlow()

    init {
        load()
    }

    fun load() {
        viewModelScope.launch {
            _uiState.update { it.copy(isLoading = true, error = null) }
            runCatching { repository.loadLoan(loanId) }
                .onSuccess { data -> _uiState.update { it.copy(data = data, isLoading = false) } }
                .onFailure { error -> _uiState.update { it.copy(isLoading = false, error = error.userMessage()) } }
        }
    }
}
