package com.afriserve.customer.ui.loans

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.Payments
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.afriserve.customer.core.formatDay
import com.afriserve.customer.core.formatKes
import com.afriserve.customer.core.humanize
import com.afriserve.customer.core.parseBusinessDate
import com.afriserve.customer.core.today
import com.afriserve.customer.data.CustomerRepository
import com.afriserve.customer.data.InstallmentDto
import com.afriserve.customer.data.LoanDetailResponse
import com.afriserve.customer.data.LoanDto
import com.afriserve.customer.ui.components.InfoRow
import com.afriserve.customer.ui.components.LoadState
import com.afriserve.customer.ui.components.LoadingState
import com.afriserve.customer.ui.components.MessageState
import com.afriserve.customer.ui.components.SectionCard
import com.afriserve.customer.ui.components.SectionTitle
import com.afriserve.customer.ui.components.StatusPill
import com.afriserve.customer.ui.components.toLoadState
import kotlinx.coroutines.launch

class LoansViewModel(private val repository: CustomerRepository) : ViewModel() {
    var state by mutableStateOf<LoadState<List<LoanDto>>>(LoadState.Loading)
        private set

    init {
        load()
    }

    fun load() {
        val current = state
        state = if (current is LoadState.Ready) current.copy(refreshing = true) else LoadState.Loading
        viewModelScope.launch { state = repository.loans().toLoadState() }
    }
}

class LoanDetailViewModel(private val repository: CustomerRepository, private val loanId: Long) : ViewModel() {
    var state by mutableStateOf<LoadState<LoanDetailResponse>>(LoadState.Loading)
        private set

    init {
        load()
    }

    fun load() {
        val current = state
        state = if (current is LoadState.Ready) current.copy(refreshing = true) else LoadState.Loading
        viewModelScope.launch { state = repository.loan(loanId).toLoadState() }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LoansScreen(viewModel: LoansViewModel, onOpenLoan: (Long) -> Unit) {
    Scaffold(
        topBar = { TopAppBar(title = { Text("My loans") }, colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background)) },
        containerColor = MaterialTheme.colorScheme.background,
    ) { padding ->
        Column(Modifier.padding(padding)) {
            when (val state = viewModel.state) {
                LoadState.Loading -> LoadingState()
                is LoadState.Error -> MessageState("Could not load your loans", state.message, icon = Icons.Outlined.CloudOff, actionLabel = "Try again", onAction = viewModel::load)
                is LoadState.Ready -> if (state.data.isEmpty()) {
                    MessageState("No loans yet", "Your loans will appear here once your first loan is approved.", icon = Icons.Outlined.Payments)
                } else {
                    PullToRefreshBox(isRefreshing = state.refreshing, onRefresh = viewModel::load, modifier = Modifier.fillMaxSize()) {
                        LazyColumn(
                            contentPadding = PaddingValues(horizontal = 20.dp, vertical = 8.dp),
                            verticalArrangement = Arrangement.spacedBy(12.dp),
                            modifier = Modifier.fillMaxSize(),
                        ) {
                            items(state.data, key = { it.id }) { loan -> LoanCard(loan) { onOpenLoan(loan.id) } }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun LoanCard(loan: LoanDto, onClick: () -> Unit) {
    SectionCard(Modifier.clickable(onClick = onClick)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(formatKes(loan.principal), style = MaterialTheme.typography.titleMedium)
                Text(
                    listOfNotNull(loan.productName, loan.termWeeks?.let { "$it weeks" }).joinToString(" · "),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            StatusPill(loan.status)
        }
        if (loan.status in setOf("active", "overdue", "restructured")) {
            val progress = if (loan.expectedTotal > 0) (loan.repaidTotal / loan.expectedTotal).toFloat().coerceIn(0f, 1f) else 0f
            LinearProgressIndicator(progress = { progress }, modifier = Modifier.fillMaxWidth().height(6.dp))
            InfoRow("Balance", formatKes(loan.balance), emphasize = true)
            loan.nextDueDate?.let { InfoRow("Next payment", "${formatKes(loan.nextDueAmount)} on ${formatDay(it)}") }
        } else {
            InfoRow("Date", formatDay(loan.disbursedAt ?: loan.createdAt))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LoanDetailScreen(viewModel: LoanDetailViewModel, onBack: () -> Unit) {
    Scaffold(
        topBar = {
            TopAppBar(
                title = { Text("Loan details") },
                navigationIcon = {
                    IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back") }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background),
            )
        },
        containerColor = MaterialTheme.colorScheme.background,
    ) { padding ->
        Column(Modifier.padding(padding)) {
            when (val state = viewModel.state) {
                LoadState.Loading -> LoadingState()
                is LoadState.Error -> MessageState("Could not load this loan", state.message, icon = Icons.Outlined.CloudOff, actionLabel = "Try again", onAction = viewModel::load)
                is LoadState.Ready -> PullToRefreshBox(isRefreshing = state.refreshing, onRefresh = viewModel::load, modifier = Modifier.fillMaxSize()) {
                    LoanDetailContent(state.data)
                }
            }
        }
    }
}

@Composable
private fun LoanDetailContent(detail: LoanDetailResponse) {
    val loan = detail.loan
    LazyColumn(
        contentPadding = PaddingValues(horizontal = 20.dp, vertical = 8.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
        modifier = Modifier.fillMaxSize(),
    ) {
        item {
            SectionCard {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Text(loan.productName ?: "Loan", style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                    StatusPill(loan.status)
                }
                InfoRow("Amount borrowed", formatKes(loan.principal))
                InfoRow("Total to repay", formatKes(loan.expectedTotal))
                InfoRow("Paid so far", formatKes(loan.repaidTotal))
                InfoRow("Balance", formatKes(loan.balance), emphasize = true)
                if (loan.overdueAmount > 0) InfoRow("Overdue", formatKes(loan.overdueAmount), emphasize = true)
                loan.termWeeks?.let { InfoRow("Term", "$it weeks") }
                loan.disbursedAt?.let { InfoRow("Received on", formatDay(it)) }
                loan.purpose?.let { InfoRow("Purpose", it) }
            }
        }
        if (detail.installments.isNotEmpty()) {
            item { SectionTitle("Payment schedule (${loan.paidInstallments} of ${loan.totalInstallments} paid)") }
            item {
                SectionCard {
                    detail.installments.forEachIndexed { index, installment ->
                        if (index > 0) HorizontalDivider()
                        InstallmentRow(installment)
                    }
                }
            }
        }
        item { SectionTitle("Payments received") }
        item {
            SectionCard {
                if (detail.repayments.isEmpty()) {
                    Text("No payments yet.", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                }
                detail.repayments.forEachIndexed { index, repayment ->
                    if (index > 0) HorizontalDivider()
                    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(formatDay(repayment.paidAt), style = MaterialTheme.typography.bodyMedium)
                            Text(
                                listOfNotNull(repayment.channel?.let(::humanize), repayment.receipt).joinToString(" · ").ifBlank { "Payment" },
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        Text(formatKes(repayment.amount), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
                    }
                }
            }
        }
    }
}

@Composable
private fun InstallmentRow(installment: InstallmentDto) {
    val due = parseBusinessDate(installment.dueDate)
    val remaining = (installment.amountDue - installment.amountPaid).coerceAtLeast(0.0)
    val late = installment.status == "overdue" || (installment.status != "paid" && due != null && due.isBefore(today()))
    Row(Modifier.fillMaxWidth().padding(vertical = 4.dp), verticalAlignment = Alignment.CenterVertically) {
        Column(Modifier.weight(1f)) {
            Text("Payment ${installment.number} · ${formatDay(installment.dueDate)}", style = MaterialTheme.typography.bodyMedium)
            Text(
                when {
                    installment.status == "paid" -> "Paid ${formatDay(installment.paidAt)}"
                    installment.amountPaid > 0 -> "${formatKes(installment.amountPaid)} paid, ${formatKes(remaining)} left"
                    else -> "Not paid yet"
                },
                style = MaterialTheme.typography.bodySmall,
                color = if (late) MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Column(horizontalAlignment = Alignment.End) {
            Text(formatKes(installment.amountDue), style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.SemiBold)
            StatusPill(if (late && installment.status != "paid") "overdue" else installment.status)
        }
    }
}
