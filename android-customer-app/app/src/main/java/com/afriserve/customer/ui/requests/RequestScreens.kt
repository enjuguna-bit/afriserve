package com.afriserve.customer.ui.requests

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedCard
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.RadioButton
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Slider
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.afriserve.customer.core.formatDay
import com.afriserve.customer.core.formatKes
import com.afriserve.customer.core.loanRequestProblem
import com.afriserve.customer.core.requestHeadline
import com.afriserve.customer.core.requestTimeline
import com.afriserve.customer.data.ApiResult
import com.afriserve.customer.data.CustomerRepository
import com.afriserve.customer.data.EligibilityDto
import com.afriserve.customer.data.LoanRequestBody
import com.afriserve.customer.data.LoanRequestDto
import com.afriserve.customer.data.ProductDto
import com.afriserve.customer.ui.components.InfoRow
import com.afriserve.customer.ui.components.LoadState
import com.afriserve.customer.ui.components.LoadingState
import com.afriserve.customer.ui.components.MessageState
import com.afriserve.customer.ui.components.SectionCard
import com.afriserve.customer.ui.components.StatusPill
import com.afriserve.customer.ui.components.Timeline
import com.afriserve.customer.ui.components.toLoadState
import com.afriserve.customer.ui.theme.AmountStyle
import kotlin.math.roundToInt
import kotlinx.coroutines.launch

// ── Applications list ────────────────────────────────────────────────────────

data class RequestsData(val requests: List<LoanRequestDto>, val eligibility: EligibilityDto)

class RequestsViewModel(private val repository: CustomerRepository) : ViewModel() {
    var state by mutableStateOf<LoadState<RequestsData>>(LoadState.Loading)
        private set
    var message by mutableStateOf<String?>(null)
        private set

    init {
        load()
    }

    fun load() {
        val current = state
        state = if (current is LoadState.Ready) current.copy(refreshing = true) else LoadState.Loading
        viewModelScope.launch {
            val requests = repository.requests()
            val eligibility = repository.eligibility()
            state = when (requests) {
                is ApiResult.Failure -> LoadState.Error(requests.message)
                is ApiResult.Success -> when (eligibility) {
                    is ApiResult.Failure -> LoadState.Error(eligibility.message)
                    is ApiResult.Success -> LoadState.Ready(RequestsData(requests.data, eligibility.data))
                }
            }
        }
    }

    fun cancel(id: Long) {
        viewModelScope.launch {
            message = when (val result = repository.cancelRequest(id)) {
                is ApiResult.Success -> "Request cancelled"
                is ApiResult.Failure -> result.message
            }
            load()
        }
    }

    fun clearMessage() {
        message = null
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun RequestsScreen(viewModel: RequestsViewModel, refreshKey: Int, onApply: () -> Unit) {
    LaunchedEffect(refreshKey) { if (refreshKey > 0) viewModel.load() }
    var confirmCancel by remember { mutableStateOf<LoanRequestDto?>(null) }
    Scaffold(
        topBar = { TopAppBar(title = { Text("Applications") }, colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background)) },
        containerColor = MaterialTheme.colorScheme.background,
    ) { padding ->
        Column(Modifier.padding(padding)) {
            when (val state = viewModel.state) {
                LoadState.Loading -> LoadingState()
                is LoadState.Error -> MessageState("Could not load your applications", state.message, icon = Icons.Outlined.CloudOff, actionLabel = "Try again", onAction = viewModel::load)
                is LoadState.Ready -> PullToRefreshBox(isRefreshing = state.refreshing, onRefresh = viewModel::load, modifier = Modifier.fillMaxSize()) {
                    LazyColumn(
                        contentPadding = PaddingValues(horizontal = 20.dp, vertical = 8.dp),
                        verticalArrangement = Arrangement.spacedBy(12.dp),
                        modifier = Modifier.fillMaxSize(),
                    ) {
                        viewModel.message?.let { text ->
                            item {
                                SectionCard(containerColor = MaterialTheme.colorScheme.secondaryContainer) {
                                    Row(verticalAlignment = Alignment.CenterVertically) {
                                        Text(text, Modifier.weight(1f))
                                        TextButton(onClick = viewModel::clearMessage) { Text("OK") }
                                    }
                                }
                            }
                        }
                        item {
                            val eligibility = state.data.eligibility
                            SectionCard(
                                containerColor = if (eligibility.eligible) MaterialTheme.colorScheme.secondaryContainer else MaterialTheme.colorScheme.surface,
                            ) {
                                if (eligibility.eligible) {
                                    Text("You can apply for up to ${formatKes(eligibility.maxPrincipal)}", style = MaterialTheme.typography.titleMedium)
                                    Button(onClick = onApply, shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth()) {
                                        Text("Apply for a loan")
                                    }
                                } else {
                                    Text("How repeat loans work", style = MaterialTheme.typography.titleMedium)
                                    Text(
                                        "Once you have fully repaid a loan you can request your next one here, up to 1.5 times your last loan. " +
                                            "Your loan officer reviews it first, then your branch manager approves and sends the money.",
                                        style = MaterialTheme.typography.bodyMedium,
                                    )
                                    eligibility.reasons.forEach {
                                        Text("• $it", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                    }
                                }
                            }
                        }
                        if (state.data.requests.isEmpty()) {
                            item {
                                Text(
                                    "You have not made any requests yet.",
                                    style = MaterialTheme.typography.bodyMedium,
                                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                                    modifier = Modifier.padding(8.dp),
                                )
                            }
                        }
                        items(state.data.requests, key = { it.id }) { request ->
                            RequestCard(request, onCancel = { confirmCancel = request })
                        }
                    }
                }
            }
        }
    }
    confirmCancel?.let { request ->
        AlertDialog(
            onDismissRequest = { confirmCancel = null },
            title = { Text("Cancel this request?") },
            text = { Text("Your request for ${formatKes(request.requestedPrincipal)} will be withdrawn. You can make a new one later.") },
            confirmButton = {
                TextButton(onClick = { viewModel.cancel(request.id); confirmCancel = null }) { Text("Cancel request") }
            },
            dismissButton = { TextButton(onClick = { confirmCancel = null }) { Text("Keep it") } },
        )
    }
}

@Composable
private fun RequestCard(request: LoanRequestDto, onCancel: () -> Unit) {
    SectionCard {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(formatKes(request.loanPrincipal ?: request.requestedPrincipal), style = MaterialTheme.typography.titleMedium)
                Text(
                    listOfNotNull(request.productName, "${request.requestedTermWeeks} weeks", formatDay(request.createdAt)).joinToString(" · "),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            StatusPill(request.stage)
        }
        Text(requestHeadline(request.stage), style = MaterialTheme.typography.bodyMedium)
        if (request.loanPrincipal != null && request.loanPrincipal != request.requestedPrincipal) {
            Text(
                "You asked for ${formatKes(request.requestedPrincipal)}; your officer recommended ${formatKes(request.loanPrincipal)}.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Timeline(requestTimeline(request.stage, request.officerName, request.reviewNote, request.rejectionReason))
        if (request.stage == "officer_review") {
            OutlinedButton(onClick = onCancel) { Text("Cancel request") }
        }
    }
}

// ── Apply ───────────────────────────────────────────────────────────────────

class ApplyViewModel(private val repository: CustomerRepository) : ViewModel() {
    var state by mutableStateOf<LoadState<EligibilityDto>>(LoadState.Loading)
        private set
    var product by mutableStateOf<ProductDto?>(null)
        private set
    var amountText by mutableStateOf("")
    var termWeeks by mutableStateOf<Int?>(null)
    var purpose by mutableStateOf("")
    var confirmed by mutableStateOf(false)
    var submitting by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
        private set
    var submitted by mutableStateOf<LoanRequestDto?>(null)
        private set

    init {
        load()
    }

    fun load() {
        state = LoadState.Loading
        viewModelScope.launch {
            state = repository.eligibility().toLoadState()
            (state as? LoadState.Ready)?.data?.products?.firstOrNull()?.let(::selectProduct)
        }
    }

    fun selectProduct(selected: ProductDto) {
        product = selected
        val currentAmount = amountText.toDoubleOrNull()
        if (currentAmount == null || currentAmount > selected.maxPrincipal || currentAmount < selected.minPrincipal) {
            amountText = selected.maxPrincipal.roundToInt().toString()
        }
        val term = termWeeks
        if (term == null || term < selected.minTermWeeks || term > selected.maxTermWeeks) {
            termWeeks = selected.minTermWeeks
        }
        error = null
    }

    val amount: Double?
        get() = amountText.toDoubleOrNull()

    fun submit() {
        val selected = product
        error = when {
            loanRequestProblem(amount, termWeeks, selected) != null -> loanRequestProblem(amount, termWeeks, selected)
            purpose.trim().length < 3 -> "Tell us what the loan is for"
            !confirmed -> "Please confirm the details are correct"
            else -> null
        }
        if (error != null || selected == null) return
        submitting = true
        viewModelScope.launch {
            when (val result = repository.submitRequest(LoanRequestBody(selected.id, amount!!, termWeeks!!, purpose.trim()))) {
                is ApiResult.Success -> submitted = result.data
                is ApiResult.Failure -> error = result.message
            }
            submitting = false
        }
    }
}

private val purposeSuggestions = listOf("Stock for my business", "Farm inputs", "School fees", "Equipment", "Business expansion")

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ApplyScreen(viewModel: ApplyViewModel, onBack: () -> Unit, onSubmitted: () -> Unit) {
    LaunchedEffect(viewModel.submitted) { if (viewModel.submitted != null) onSubmitted() }
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Apply for a loan") },
                navigationIcon = { IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") } },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background),
            )
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { padding ->
        Column(Modifier.padding(padding)) {
            when (val state = viewModel.state) {
                LoadState.Loading -> LoadingState()
                is LoadState.Error -> MessageState("Could not check your limit", state.message, icon = Icons.Outlined.CloudOff, actionLabel = "Try again", onAction = viewModel::load)
                is LoadState.Ready -> if (!state.data.eligible) {
                    MessageState(
                        title = "You cannot apply right now",
                        message = state.data.reasons.joinToString("\n"),
                        icon = Icons.Outlined.Description,
                        actionLabel = "Back",
                        onAction = onBack,
                    )
                } else {
                    ApplyForm(viewModel, state.data)
                }
            }
        }
    }
}

@Composable
private fun ApplyForm(viewModel: ApplyViewModel, eligibility: EligibilityDto) {
    val product = viewModel.product
    Column(
        Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .imePadding()
            .padding(horizontal = 20.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        SectionCard(containerColor = MaterialTheme.colorScheme.secondaryContainer) {
            Text("Your limit", style = MaterialTheme.typography.bodyMedium)
            Text(formatKes(eligibility.maxPrincipal), style = AmountStyle)
            Text(
                "1.5 times your last loan of ${formatKes(eligibility.lastPrincipal)}.",
                style = MaterialTheme.typography.bodySmall,
            )
        }

        if (eligibility.products.size > 1) {
            Text("Loan type", style = MaterialTheme.typography.titleMedium)
            eligibility.products.forEach { option ->
                val selected = option.id == product?.id
                OutlinedCard(
                    modifier = Modifier.fillMaxWidth().clickable { viewModel.selectProduct(option) },
                    border = BorderStroke(if (selected) 2.dp else 1.dp, if (selected) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.outline),
                ) {
                    Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
                        RadioButton(selected = selected, onClick = { viewModel.selectProduct(option) })
                        Column {
                            Text(option.name, style = MaterialTheme.typography.titleSmall)
                            Text(
                                "${formatKes(option.minPrincipal)} – ${formatKes(option.maxPrincipal)} · ${option.minTermWeeks}–${option.maxTermWeeks} weeks",
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                    }
                }
            }
        }

        if (product != null) {
            Text("How much do you need?", style = MaterialTheme.typography.titleMedium)
            OutlinedTextField(
                value = viewModel.amountText,
                onValueChange = { viewModel.amountText = it.filter(Char::isDigit).take(9) },
                prefix = { Text("KES ") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                supportingText = { Text("Between ${formatKes(product.minPrincipal)} and ${formatKes(product.maxPrincipal)}") },
                modifier = Modifier.fillMaxWidth(),
            )
            if (product.maxPrincipal > product.minPrincipal) {
                val amount = (viewModel.amount ?: product.minPrincipal).coerceIn(product.minPrincipal, product.maxPrincipal)
                Slider(
                    value = amount.toFloat(),
                    onValueChange = { viewModel.amountText = ((it / 100f).roundToInt() * 100).toString() },
                    valueRange = product.minPrincipal.toFloat()..product.maxPrincipal.toFloat(),
                )
            }

            Text("For how long?", style = MaterialTheme.typography.titleMedium)
            val term = viewModel.termWeeks ?: product.minTermWeeks
            Text("$term weeks", style = MaterialTheme.typography.headlineSmall)
            if (product.maxTermWeeks > product.minTermWeeks) {
                Slider(
                    value = term.toFloat(),
                    onValueChange = { viewModel.termWeeks = it.roundToInt() },
                    valueRange = product.minTermWeeks.toFloat()..product.maxTermWeeks.toFloat(),
                    steps = (product.maxTermWeeks - product.minTermWeeks - 1).coerceAtLeast(0),
                )
            }

            Text("What is the loan for?", style = MaterialTheme.typography.titleMedium)
            Row(Modifier.horizontalScroll(rememberScrollState()), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                purposeSuggestions.forEach { suggestion ->
                    FilterChip(
                        selected = viewModel.purpose == suggestion,
                        onClick = { viewModel.purpose = suggestion },
                        label = { Text(suggestion) },
                    )
                }
            }
            OutlinedTextField(
                value = viewModel.purpose,
                onValueChange = { viewModel.purpose = it.take(200) },
                label = { Text("Purpose") },
                modifier = Modifier.fillMaxWidth(),
            )

            SectionCard {
                Text("Summary", style = MaterialTheme.typography.titleMedium)
                InfoRow("Loan type", product.name)
                InfoRow("Amount", viewModel.amount?.let(::formatKes) ?: "—", emphasize = true)
                InfoRow("Term", "$term weeks")
                InfoRow("Interest rate", "${product.interestRate.formatRate()}%")
                if (product.registrationFee > 0) InfoRow("Registration fee", formatKes(product.registrationFee))
                if (product.processingFee > 0) InfoRow("Processing fee", formatKes(product.processingFee))
                Row(verticalAlignment = Alignment.Top) {
                    Icon(Icons.Outlined.Info, contentDescription = null, modifier = Modifier.size(18.dp), tint = MaterialTheme.colorScheme.onSurfaceVariant)
                    Spacer(Modifier.size(8.dp))
                    Text(
                        "Your loan officer will confirm the final amount and repayment schedule with you before the branch manager approves it.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }

            Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.clickable { viewModel.confirmed = !viewModel.confirmed }) {
                Checkbox(checked = viewModel.confirmed, onCheckedChange = { viewModel.confirmed = it })
                Text(
                    "I confirm these details are correct. I understand my loan officer and branch manager will review this request.",
                    style = MaterialTheme.typography.bodySmall,
                )
            }

            viewModel.error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium) }

            Button(
                onClick = viewModel::submit,
                enabled = !viewModel.submitting,
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth().height(52.dp),
            ) {
                if (viewModel.submitting) {
                    CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp, color = MaterialTheme.colorScheme.onPrimary)
                } else {
                    Text("Send request")
                }
            }
            Spacer(Modifier.height(16.dp))
        }
    }
}

private fun Double.formatRate(): String = if (this % 1.0 == 0.0) toInt().toString() else toString()
