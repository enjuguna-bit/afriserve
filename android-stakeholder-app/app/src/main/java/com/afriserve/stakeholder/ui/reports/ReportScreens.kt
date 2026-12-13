package com.afriserve.stakeholder.ui.reports

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.ArrowForward
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.IosShare
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.afriserve.stakeholder.core.currentMonth
import com.afriserve.stakeholder.core.formatMoney
import com.afriserve.stakeholder.core.formatMonth
import com.afriserve.stakeholder.core.share
import com.afriserve.stakeholder.data.ApiResult
import com.afriserve.stakeholder.data.CashFlowDto
import com.afriserve.stakeholder.data.MonthlyIncomeDto
import com.afriserve.stakeholder.data.StakeholderRepository
import com.afriserve.stakeholder.ui.components.InfoRow
import com.afriserve.stakeholder.ui.components.LoadState
import com.afriserve.stakeholder.ui.components.LoadingState
import com.afriserve.stakeholder.ui.components.MessageState
import com.afriserve.stakeholder.ui.components.SectionCard
import com.afriserve.stakeholder.ui.components.SectionTitle
import com.afriserve.stakeholder.ui.theme.AmountStyle
import com.afriserve.stakeholder.ui.theme.ErrorRed
import com.afriserve.stakeholder.ui.theme.ForestGreen
import com.afriserve.stakeholder.ui.theme.GoldOchre
import com.afriserve.stakeholder.ui.theme.HarborBlue
import java.io.File
import java.time.YearMonth
import kotlinx.coroutines.launch

enum class ReportTab(val label: String, val key: String) { INCOME("Income", "monthly"), CASHFLOW("Cash flow", "cashflow") }

class ReportsViewModel(private val repository: StakeholderRepository) : ViewModel() {
    var tab by mutableStateOf(ReportTab.INCOME)
        private set
    var month by mutableStateOf(currentMonth())
        private set
    var income by mutableStateOf<LoadState<MonthlyIncomeDto>>(LoadState.Loading)
        private set
    var cashFlow by mutableStateOf<LoadState<CashFlowDto>>(LoadState.Loading)
        private set
    var exportMessage by mutableStateOf<String?>(null)
        private set
    private var branchId: Long? = null

    fun setBranch(id: Long?) {
        branchId = id
        load()
    }

    fun selectTab(value: ReportTab) {
        tab = value
    }

    fun shiftMonth(delta: Long) {
        val next = month.plusMonths(delta)
        if (next.isAfter(currentMonth())) return
        month = next
        loadIncome()
    }

    fun load() {
        loadIncome()
        cashFlow = LoadState.Loading
        viewModelScope.launch {
            cashFlow = when (val result = repository.cashFlow(branchId)) {
                is ApiResult.Success -> LoadState.Ready(result.data)
                is ApiResult.Failure -> LoadState.Error(result.message)
            }
        }
    }

    private fun loadIncome() {
        income = LoadState.Loading
        val requested: YearMonth = month
        viewModelScope.launch {
            income = when (val result = repository.monthlyIncome(requested, branchId)) {
                is ApiResult.Success -> LoadState.Ready(result.data)
                is ApiResult.Failure -> LoadState.Error(result.message)
            }
        }
    }

    fun export(format: String, onFile: (File) -> Unit) {
        exportMessage = "Preparing ${format.uppercase()}…"
        viewModelScope.launch {
            val monthParam = if (tab == ReportTab.INCOME) month else null
            exportMessage = when (val result = repository.export(tab.key, format, monthParam, branchId)) {
                is ApiResult.Success -> { onFile(result.data); null }
                is ApiResult.Failure -> result.message
            }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ReportsScreen(viewModel: ReportsViewModel, branchPicker: @Composable () -> Unit, onShareFile: (File) -> Unit) {
    var exportMenu by remember { mutableStateOf(false) }
    Column(Modifier.fillMaxSize()) {
        Row(
            Modifier.fillMaxWidth().padding(start = 20.dp, end = 8.dp, top = 12.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Reports", style = MaterialTheme.typography.headlineSmall, modifier = Modifier.weight(1f))
            branchPicker()
            Box {
                IconButton(onClick = { exportMenu = true }) { Icon(Icons.Outlined.IosShare, contentDescription = "Export") }
                DropdownMenu(expanded = exportMenu, onDismissRequest = { exportMenu = false }) {
                    DropdownMenuItem(text = { Text("Share as CSV") }, onClick = { exportMenu = false; viewModel.export("csv", onShareFile) })
                    DropdownMenuItem(text = { Text("Share as Excel") }, onClick = { exportMenu = false; viewModel.export("xlsx", onShareFile) })
                }
            }
        }
        SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth().padding(horizontal = 20.dp, vertical = 8.dp)) {
            ReportTab.entries.forEachIndexed { index, tab ->
                SegmentedButton(
                    selected = viewModel.tab == tab,
                    onClick = { viewModel.selectTab(tab) },
                    shape = SegmentedButtonDefaults.itemShape(index, ReportTab.entries.size),
                ) { Text(tab.label) }
            }
        }
        viewModel.exportMessage?.let {
            Text(it, style = MaterialTheme.typography.bodySmall, modifier = Modifier.padding(horizontal = 20.dp))
        }
        when (viewModel.tab) {
            ReportTab.INCOME -> IncomeContent(viewModel)
            ReportTab.CASHFLOW -> CashFlowContent(viewModel)
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun IncomeContent(viewModel: ReportsViewModel) {
    Column(Modifier.fillMaxSize()) {
        Row(Modifier.fillMaxWidth().padding(horizontal = 8.dp), verticalAlignment = Alignment.CenterVertically) {
            IconButton(onClick = { viewModel.shiftMonth(-1) }) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "Previous month") }
            Text(formatMonth(viewModel.month), style = MaterialTheme.typography.titleMedium, modifier = Modifier.weight(1f))
            IconButton(onClick = { viewModel.shiftMonth(1) }, enabled = viewModel.month.isBefore(currentMonth())) {
                Icon(Icons.AutoMirrored.Outlined.ArrowForward, contentDescription = "Next month")
            }
        }
        when (val state = viewModel.income) {
            LoadState.Loading -> LoadingState()
            is LoadState.Error -> MessageState("Could not load income", state.message, icon = Icons.Outlined.CloudOff, actionLabel = "Try again", onAction = viewModel::load)
            is LoadState.Ready -> PullToRefreshBox(isRefreshing = false, onRefresh = viewModel::load, modifier = Modifier.fillMaxSize()) {
                val data = state.data
                LazyColumn(contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.fillMaxSize()) {
                    item {
                        SectionCard {
                            Text("Total income", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            Text(formatMoney(data.totalIncome), style = AmountStyle)
                            ShareBar("Interest", data.interestIncome, data.totalIncome, HarborBlue)
                            ShareBar("Fees", data.feeIncome, data.totalIncome, ForestGreen)
                            ShareBar("Penalties", data.penaltyIncome, data.totalIncome, GoldOchre)
                        }
                    }
                    if (data.interestByProduct.isNotEmpty()) {
                        item { SectionTitle("Interest by product") }
                        item {
                            SectionCard {
                                data.interestByProduct.values.sortedByDescending { it.amount }.forEach { tier ->
                                    InfoRow("${tier.label} · ${tier.loanCount} loans", formatMoney(tier.amount))
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun ShareBar(label: String, amount: Double, total: Double, color: Color) {
    val fraction = share(amount, total)
    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row {
            Text(label, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.weight(1f))
            Text("${formatMoney(amount)} · ${(fraction * 100).toInt()}%", style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
        }
        LinearProgressIndicator(progress = { fraction }, color = color, modifier = Modifier.fillMaxWidth().height(6.dp))
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun CashFlowContent(viewModel: ReportsViewModel) {
    when (val state = viewModel.cashFlow) {
        LoadState.Loading -> LoadingState()
        is LoadState.Error -> MessageState("Could not load cash flow", state.message, icon = Icons.Outlined.CloudOff, actionLabel = "Try again", onAction = viewModel::load)
        is LoadState.Ready -> PullToRefreshBox(isRefreshing = false, onRefresh = viewModel::load, modifier = Modifier.fillMaxSize()) {
            val data = state.data
            LazyColumn(contentPadding = PaddingValues(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.fillMaxSize()) {
                item {
                    SectionCard {
                        Text("Net cash flow", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                        Text(
                            formatMoney(data.netCashFlow),
                            style = AmountStyle,
                            color = if (data.netCashFlow < 0) ErrorRed else MaterialTheme.colorScheme.onSurface,
                        )
                        data.period?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                        InfoRow("Money in", formatMoney(data.totalInflow))
                        InfoRow("Money out", formatMoney(data.totalOutflow))
                    }
                }
                item { SectionTitle("Capital") }
                item {
                    SectionCard {
                        InfoRow("Deposits", formatMoney(data.capitalDeposits))
                        InfoRow("Withdrawals", formatMoney(data.capitalWithdrawals))
                        InfoRow("Pending withdrawals", formatMoney(data.pendingWithdrawals), emphasize = data.pendingWithdrawals > 0)
                    }
                }
            }
        }
    }
}
