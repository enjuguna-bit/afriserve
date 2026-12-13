package com.afriserve.customer.ui.home

import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.Info
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.afriserve.customer.core.RUNNING_LOAN_STATUSES
import com.afriserve.customer.core.firstName
import com.afriserve.customer.core.formatDay
import com.afriserve.customer.core.formatKes
import com.afriserve.customer.core.isRequestInProgress
import com.afriserve.customer.core.requestHeadline
import com.afriserve.customer.core.requestTimeline
import com.afriserve.customer.data.CustomerRepository
import com.afriserve.customer.data.HomeData
import com.afriserve.customer.data.LoanDto
import com.afriserve.customer.ui.components.LoadState
import com.afriserve.customer.ui.components.LoadingState
import com.afriserve.customer.ui.components.MessageState
import com.afriserve.customer.ui.components.SectionCard
import com.afriserve.customer.ui.components.SectionTitle
import com.afriserve.customer.ui.components.StatusPill
import com.afriserve.customer.ui.components.Timeline
import com.afriserve.customer.ui.components.toLoadState
import com.afriserve.customer.ui.theme.AmountStyle
import com.afriserve.customer.ui.theme.MidnightBlue
import kotlinx.coroutines.launch

class HomeViewModel(private val repository: CustomerRepository) : ViewModel() {
    var state by mutableStateOf<LoadState<HomeData>>(LoadState.Loading)
        private set

    init {
        load()
    }

    fun load() {
        val current = state
        state = if (current is LoadState.Ready) current.copy(refreshing = true) else LoadState.Loading
        viewModelScope.launch { state = repository.loadHome().toLoadState() }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun HomeScreen(
    viewModel: HomeViewModel,
    refreshKey: Int,
    onOpenLoan: (Long) -> Unit,
    onApply: () -> Unit,
    onOpenRequests: () -> Unit,
) {
    LaunchedEffect(refreshKey) { if (refreshKey > 0) viewModel.load() }
    when (val state = viewModel.state) {
        LoadState.Loading -> LoadingState()
        is LoadState.Error -> MessageState(
            title = "Could not load your account",
            message = state.message,
            icon = Icons.Outlined.CloudOff,
            actionLabel = "Try again",
            onAction = viewModel::load,
        )
        is LoadState.Ready -> PullToRefreshBox(
            isRefreshing = state.refreshing,
            onRefresh = viewModel::load,
            modifier = Modifier.fillMaxSize(),
        ) {
            HomeContent(state.data, onOpenLoan, onApply, onOpenRequests)
        }
    }
}

@Composable
private fun HomeContent(
    data: HomeData,
    onOpenLoan: (Long) -> Unit,
    onApply: () -> Unit,
    onOpenRequests: () -> Unit,
) {
    val runningLoan = data.loans.firstOrNull { it.status in RUNNING_LOAN_STATUSES }
    val activeRequest = data.requests.firstOrNull { isRequestInProgress(it.stage) }
    val latestFinished = data.requests.firstOrNull()?.takeIf { !isRequestInProgress(it.stage) && it.stage in setOf("declined", "rejected") }

    LazyColumn(
        contentPadding = PaddingValues(start = 20.dp, end = 20.dp, bottom = 24.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
        modifier = Modifier.fillMaxSize(),
    ) {
        item {
            Column(Modifier.statusBarsPadding().padding(top = 20.dp, bottom = 4.dp)) {
                Text("Hello, ${firstName(data.profile.fullName)}", style = MaterialTheme.typography.headlineMedium)
                data.profile.officerName?.let {
                    Text(
                        "Your loan officer: $it",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }

        if (runningLoan != null) {
            item { RunningLoanCard(runningLoan) { onOpenLoan(runningLoan.id) } }
        }

        if (activeRequest != null) {
            item {
                SectionCard(Modifier.clickable(onClick = onOpenRequests)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("Your loan application", style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
                        StatusPill(activeRequest.stage)
                    }
                    Text(
                        "${formatKes(activeRequest.loanPrincipal ?: activeRequest.requestedPrincipal)} · ${requestHeadline(activeRequest.stage)}",
                        style = MaterialTheme.typography.bodyMedium,
                    )
                    Timeline(requestTimeline(activeRequest.stage, activeRequest.officerName))
                }
            }
        } else if (latestFinished != null) {
            item {
                SectionCard(containerColor = MaterialTheme.colorScheme.errorContainer) {
                    Text(requestHeadline(latestFinished.stage), style = MaterialTheme.typography.titleMedium)
                    Text(
                        (latestFinished.reviewNote ?: latestFinished.rejectionReason)
                            ?.let { "Reason: $it" }
                            ?: "Talk to your loan officer to find out more.",
                        style = MaterialTheme.typography.bodyMedium,
                    )
                }
            }
        }

        item { EligibilityCard(data, onApply) }

        if (runningLoan == null && data.loans.isNotEmpty()) {
            item {
                SectionTitle("Past loans")
            }
            items(data.loans.take(3).size) { index ->
                val loan = data.loans[index]
                SectionCard(Modifier.clickable { onOpenLoan(loan.id) }) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Column(Modifier.weight(1f)) {
                            Text(formatKes(loan.principal), style = MaterialTheme.typography.titleMedium)
                            Text(
                                listOfNotNull(loan.productName, formatDay(loan.disbursedAt ?: loan.createdAt)).joinToString(" · "),
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        StatusPill(loan.status)
                    }
                }
            }
        }

        item {
            SectionCard(containerColor = MaterialTheme.colorScheme.surfaceVariant) {
                Row(verticalAlignment = Alignment.Top) {
                    Icon(Icons.Outlined.Info, contentDescription = null, tint = MaterialTheme.colorScheme.onSurfaceVariant)
                    Spacer(Modifier.width(10.dp))
                    Text(
                        listOfNotNull(
                            "Need help with a payment or your loan?",
                            data.profile.officerName?.let { "Talk to $it" },
                            data.profile.branchName?.let { "or visit $it branch" + (data.profile.branchPhone?.let { phone -> " ($phone)" } ?: "") },
                        ).joinToString(" ") + ".",
                        style = MaterialTheme.typography.bodySmall,
                    )
                }
            }
        }
    }
}

@Composable
private fun RunningLoanCard(loan: LoanDto, onOpen: () -> Unit) {
    val progress = if (loan.expectedTotal > 0) (loan.repaidTotal / loan.expectedTotal).toFloat().coerceIn(0f, 1f) else 0f
    SectionCard(Modifier.clickable(onClick = onOpen), containerColor = MidnightBlue) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("Balance to pay", color = Color.White.copy(alpha = 0.8f), style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
            StatusPill(loan.status)
        }
        Text(formatKes(loan.balance), style = AmountStyle, color = Color.White)
        LinearProgressIndicator(
            progress = { progress },
            modifier = Modifier.fillMaxWidth().height(8.dp),
            color = Color(0xFF52AF5F),
            trackColor = Color.White.copy(alpha = 0.2f),
        )
        Text(
            "${formatKes(loan.repaidTotal)} paid of ${formatKes(loan.expectedTotal)}",
            color = Color.White.copy(alpha = 0.85f),
            style = MaterialTheme.typography.bodySmall,
        )
        if (loan.nextDueDate != null) {
            Spacer(Modifier.height(4.dp))
            Row {
                Column(Modifier.weight(1f)) {
                    Text("Next payment", color = Color.White.copy(alpha = 0.75f), style = MaterialTheme.typography.bodySmall)
                    Text(formatKes(loan.nextDueAmount), color = Color.White, style = MaterialTheme.typography.titleMedium)
                }
                Column(horizontalAlignment = Alignment.End) {
                    Text("Due", color = Color.White.copy(alpha = 0.75f), style = MaterialTheme.typography.bodySmall)
                    Text(formatDay(loan.nextDueDate), color = Color.White, style = MaterialTheme.typography.titleMedium)
                }
            }
        }
        if (loan.overdueAmount > 0) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.WarningAmber, contentDescription = null, tint = Color(0xFFF3E2BF), modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(6.dp))
                Text(
                    "${formatKes(loan.overdueAmount)} is overdue. Please pay as soon as you can.",
                    color = Color(0xFFF3E2BF),
                    style = MaterialTheme.typography.bodySmall,
                )
            }
        }
    }
}

@Composable
private fun EligibilityCard(data: HomeData, onApply: () -> Unit) {
    val eligibility = data.eligibility
    if (eligibility.eligible) {
        SectionCard(containerColor = MaterialTheme.colorScheme.secondaryContainer) {
            Text("You qualify for a repeat loan", style = MaterialTheme.typography.titleMedium)
            Text(
                "Thank you for repaying in full. You can request up to ${formatKes(eligibility.maxPrincipal)}.",
                style = MaterialTheme.typography.bodyMedium,
            )
            Button(onClick = onApply, shape = RoundedCornerShape(12.dp), modifier = Modifier.fillMaxWidth()) {
                Text("Apply for a loan")
            }
        }
    } else if (eligibility.reasons.isNotEmpty() && eligibility.pendingRequestId == null) {
        SectionCard {
            Text("Repeat loans", style = MaterialTheme.typography.titleMedium)
            eligibility.reasons.take(2).forEach {
                Text("• $it", style = MaterialTheme.typography.bodyMedium)
            }
            TextButton(onClick = onApply) { Text("See how repeat loans work") }
        }
    }
}
