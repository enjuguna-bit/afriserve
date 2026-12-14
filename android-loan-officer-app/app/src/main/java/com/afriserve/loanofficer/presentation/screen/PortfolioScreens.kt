package com.afriserve.loanofficer.presentation.screen

import com.afriserve.loanofficer.core.ui.brand.ScreenHeader
import com.afriserve.loanofficer.core.ui.brand.brandTopAppBarColors
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material.icons.outlined.Refresh
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.afriserve.loanofficer.core.util.formatDay
import com.afriserve.loanofficer.core.util.formatKes
import com.afriserve.loanofficer.core.util.humanize
import com.afriserve.loanofficer.core.util.parseBusinessDate
import com.afriserve.loanofficer.core.util.todayInNairobi
import com.afriserve.loanofficer.data.network.dto.InstallmentDto
import com.afriserve.loanofficer.data.network.dto.LoanListItemDto
import com.afriserve.loanofficer.data.network.dto.RepaymentDto
import com.afriserve.loanofficer.data.repository.PortfolioFilter
import com.afriserve.loanofficer.presentation.component.EmptyState
import com.afriserve.loanofficer.presentation.component.ErrorState
import com.afriserve.loanofficer.presentation.component.InfoRow
import com.afriserve.loanofficer.presentation.component.LoadingState
import com.afriserve.loanofficer.presentation.component.LoanStatusPill
import com.afriserve.loanofficer.presentation.component.MetricCard
import com.afriserve.loanofficer.presentation.component.MetricRow
import com.afriserve.loanofficer.presentation.component.SectionTitle
import com.afriserve.loanofficer.presentation.component.WorkspaceCard
import com.afriserve.loanofficer.presentation.viewmodel.LoanDetailUiState
import com.afriserve.loanofficer.presentation.viewmodel.PortfolioUiState

@Composable
fun PortfolioScreen(
    state: PortfolioUiState,
    onFilterSelected: (PortfolioFilter) -> Unit,
    onRefresh: () -> Unit,
    onOpenLoan: (Long) -> Unit,
) {
    Column(modifier = Modifier.fillMaxSize()) {
        ScreenHeader(
            title = "Portfolio",
            eyebrow = "My loans",
            subtitle = "Balances, arrears and collections",
            bottomSpace = 20.dp,
            trailing = {
                IconButton(onClick = onRefresh) {
                    Icon(Icons.Outlined.Refresh, contentDescription = "Refresh", tint = androidx.compose.ui.graphics.Color.White)
                }
            },
        )
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .horizontalScroll(rememberScrollState())
                .padding(horizontal = 20.dp, vertical = 12.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            PortfolioFilter.entries.forEach { filter ->
                FilterChip(
                    selected = filter == state.filter,
                    onClick = { onFilterSelected(filter) },
                    label = { Text(filter.label) },
                )
            }
        }
        if (state.isLoading) LinearProgressIndicator(modifier = Modifier.fillMaxWidth())
        when {
            state.error != null && state.loans.isEmpty() -> ErrorState(state.error, onRefresh)
            state.isLoading && state.loans.isEmpty() -> LoadingState("Loading loans")
            state.loans.isEmpty() -> EmptyState(
                icon = if (state.filter == PortfolioFilter.ARREARS) Icons.Outlined.CheckCircle else Icons.Outlined.Inbox,
                title = when (state.filter) {
                    PortfolioFilter.ARREARS -> "Nobody is in arrears"
                    PortfolioFilter.ACTIVE -> "No active loans"
                    PortfolioFilter.PENDING -> "No applications waiting"
                },
                message = when (state.filter) {
                    PortfolioFilter.ARREARS -> "Every active loan is up to date."
                    PortfolioFilter.ACTIVE -> "Disbursed loans appear here."
                    PortfolioFilter.PENDING -> "Applications you submit appear here until a manager decides."
                },
            )
            else -> LazyColumn(
                contentPadding = PaddingValues(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 24.dp),
                verticalArrangement = Arrangement.spacedBy(12.dp),
            ) {
                item {
                    MetricRow {
                        MetricCard(
                            title = "Loans",
                            value = state.loans.size.toString(),
                            supportingText = state.filter.label,
                            modifier = Modifier.weight(1f),
                        )
                        MetricCard(
                            title = if (state.filter == PortfolioFilter.ARREARS) "Overdue" else "Outstanding",
                            value = formatKes(
                                if (state.filter == PortfolioFilter.ARREARS) state.totalOverdue else state.totalBalance,
                            ),
                            supportingText = if (state.filter == PortfolioFilter.ARREARS) "To collect now" else "Total balance",
                            highlight = state.filter == PortfolioFilter.ARREARS,
                            modifier = Modifier.weight(1f),
                        )
                    }
                }
                items(state.loans, key = { it.id }) { loan ->
                    PortfolioLoanCard(loan = loan, onClick = { onOpenLoan(loan.id) })
                }
            }
        }
    }
}

@Composable
private fun PortfolioLoanCard(loan: LoanListItemDto, onClick: () -> Unit) {
    WorkspaceCard(modifier = Modifier.clickable(onClick = onClick)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(loan.clientName ?: "Loan #${loan.id}", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                Text(
                    listOfNotNull("Loan #${loan.id}", loan.productName).joinToString(" · "),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            LoanStatusPill(loan.workflowStage ?: loan.status)
        }
        InfoRow("Balance", formatKes(loan.balance), emphasize = true)
        if ((loan.overdueAmount ?: 0.0) > 0.0) {
            InfoRow("Overdue", "${formatKes(loan.overdueAmount)} · ${loan.overdueInstallments ?: 0} instalment(s)")
        }
        loan.nextDueDate?.let { InfoRow("Next due", formatDay(it)) }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun LoanDetailScreen(
    state: LoanDetailUiState,
    onBack: () -> Unit,
    onRetry: () -> Unit,
    onOpenClient: (Long) -> Unit,
) {
    val loan = state.data?.loan
    Scaffold(
        topBar = {
            TopAppBar(
                colors = brandTopAppBarColors(),
                title = { Text("Loan #${state.loanId}") },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "Back")
                    }
                },
                actions = {
                    IconButton(onClick = onRetry) { Icon(Icons.Outlined.Refresh, contentDescription = "Refresh") }
                },
            )
        },
    ) { padding ->
        when {
            state.isLoading && loan == null -> LoadingState("Loading loan", Modifier.padding(padding))
            state.error != null && loan == null -> ErrorState(state.error, onRetry, Modifier.padding(padding))
            loan != null -> LazyColumn(
                modifier = Modifier.padding(padding),
                contentPadding = PaddingValues(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 32.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                item {
                    WorkspaceCard {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text(
                                loan.clientName ?: "Client",
                                style = MaterialTheme.typography.titleLarge,
                                fontWeight = FontWeight.SemiBold,
                                modifier = Modifier
                                    .weight(1f)
                                    .clickable(enabled = loan.clientId != null) { loan.clientId?.let(onOpenClient) },
                            )
                            LoanStatusPill(loan.status)
                        }
                        InfoRow("Balance", formatKes(loan.balance), emphasize = true)
                        InfoRow("Repaid", formatKes(loan.repaidTotal))
                        InfoRow("Expected total", formatKes(loan.expectedTotal))
                        InfoRow("Principal", formatKes(loan.principal))
                        loan.termWeeks?.let { InfoRow("Term", "$it weeks") }
                        loan.disbursedAt?.let { InfoRow("Disbursed", formatDay(it)) }
                        loan.rejectionReason?.let { InfoRow("Rejected because", it) }
                    }
                }
                val installments = state.data?.installments.orEmpty()
                if (installments.isNotEmpty()) {
                    item { SectionTitle("Schedule") }
                    item {
                        WorkspaceCard {
                            installments.forEachIndexed { index, installment ->
                                InstallmentRow(installment)
                                if (index < installments.lastIndex) HorizontalDivider()
                            }
                        }
                    }
                }
                item { SectionTitle("Repayments") }
                if (loan.repayments.isEmpty()) {
                    item {
                        Text(
                            "No repayments recorded yet.",
                            style = MaterialTheme.typography.bodyMedium,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                } else {
                    item {
                        WorkspaceCard {
                            loan.repayments.forEachIndexed { index, repayment ->
                                RepaymentRow(repayment)
                                if (index < loan.repayments.lastIndex) HorizontalDivider()
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun InstallmentRow(installment: InstallmentDto) {
    val due = installment.amountDue ?: 0.0
    val paid = installment.amountPaid ?: 0.0
    val dueDate = parseBusinessDate(installment.dueDate)
    val isPaid = installment.status.equals("paid", ignoreCase = true) || paid >= due && due > 0
    val isLate = !isPaid && dueDate != null && dueDate.isBefore(todayInNairobi())
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 8.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column {
            Text("#${installment.installmentNumber ?: "-"} · ${formatDay(installment.dueDate)}", style = MaterialTheme.typography.bodyLarge)
            Text(
                "Paid ${formatKes(paid)} of ${formatKes(due)}",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Text(
            text = when {
                isPaid -> "Paid"
                isLate -> "Late"
                else -> humanize(installment.status ?: "pending")
            },
            style = MaterialTheme.typography.labelLarge,
            color = when {
                isPaid -> MaterialTheme.colorScheme.secondary
                isLate -> MaterialTheme.colorScheme.error
                else -> Color.Unspecified
            },
        )
    }
}

@Composable
private fun RepaymentRow(repayment: RepaymentDto) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(vertical = 8.dp),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(modifier = Modifier.weight(1f)) {
            Text(formatDay(repayment.paidAt), style = MaterialTheme.typography.bodyLarge)
            Text(
                listOfNotNull(repayment.paymentChannel?.let(::humanize), repayment.externalReceipt).joinToString(" · ").ifBlank { "Recorded" },
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        Text(formatKes(repayment.amount), style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
    }
}
