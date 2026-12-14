package com.afriserve.stakeholder.ui.reports

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyListScope
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.ArrowForward
import androidx.compose.material.icons.automirrored.outlined.TrendingDown
import androidx.compose.material.icons.automirrored.outlined.TrendingUp
import androidx.compose.material.icons.outlined.AccountBalanceWallet
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.HourglassTop
import androidx.compose.material.icons.outlined.IosShare
import androidx.compose.material.icons.outlined.Sell
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.afriserve.stakeholder.core.currentMonth
import com.afriserve.stakeholder.core.formatCompact
import com.afriserve.stakeholder.core.formatMoney
import com.afriserve.stakeholder.core.formatMonth
import com.afriserve.stakeholder.core.share
import com.afriserve.stakeholder.data.ApiResult
import com.afriserve.stakeholder.data.CashFlowDto
import com.afriserve.stakeholder.data.MonthlyIncomeDto
import com.afriserve.stakeholder.data.StakeholderRepository
import com.afriserve.stakeholder.ui.brand.BrandCard
import com.afriserve.stakeholder.ui.brand.BrandColors
import com.afriserve.stakeholder.ui.brand.DonutChart
import com.afriserve.stakeholder.ui.brand.EmptyState
import com.afriserve.stakeholder.ui.brand.KpiTile
import com.afriserve.stakeholder.ui.brand.LegendRow
import com.afriserve.stakeholder.ui.brand.ListRow
import com.afriserve.stakeholder.ui.brand.MoneyLarge
import com.afriserve.stakeholder.ui.brand.RowDivider
import com.afriserve.stakeholder.ui.brand.ScreenHeader
import com.afriserve.stakeholder.ui.brand.SectionHeader
import com.afriserve.stakeholder.ui.brand.SkeletonBlock
import com.afriserve.stakeholder.ui.brand.Tone
import com.afriserve.stakeholder.ui.brand.ValueBar
import com.afriserve.stakeholder.ui.brand.pullUp
import com.afriserve.stakeholder.ui.brand.toneColor
import com.afriserve.stakeholder.ui.components.LoadState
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
    val tab = viewModel.tab
    val income = viewModel.income
    val cashFlow = viewModel.cashFlow
    val month = viewModel.month
    PullToRefreshBox(isRefreshing = false, onRefresh = viewModel::load, modifier = Modifier.fillMaxSize()) {
        LazyColumn(
            contentPadding = PaddingValues(bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
            modifier = Modifier.fillMaxSize(),
        ) {
            item {
                ScreenHeader(
                    title = "Performance",
                    eyebrow = "Stakeholder reports",
                    bottomSpace = 60.dp,
                    trailing = {
                        Box {
                            IconButton(onClick = { exportMenu = true }) {
                                Icon(Icons.Outlined.IosShare, contentDescription = "Export report", tint = Color.White)
                            }
                            DropdownMenu(expanded = exportMenu, onDismissRequest = { exportMenu = false }) {
                                DropdownMenuItem(text = { Text("Share as CSV") }, onClick = { exportMenu = false; viewModel.export("csv", onShareFile) })
                                DropdownMenuItem(text = { Text("Share as Excel") }, onClick = { exportMenu = false; viewModel.export("xlsx", onShareFile) })
                            }
                        }
                    },
                    extra = {
                        Spacer(Modifier.height(8.dp))
                        branchPicker()
                        Spacer(Modifier.height(4.dp))
                        HeaderTabs(ReportTab.entries.map { it.label }, tab.ordinal) { viewModel.selectTab(ReportTab.entries[it]) }
                    },
                )
            }
            when (tab) {
                ReportTab.INCOME -> incomeItems(income, month, viewModel)
                ReportTab.CASHFLOW -> cashFlowItems(cashFlow, viewModel)
            }
            viewModel.exportMessage?.let { message ->
                item {
                    BrandCard(Modifier.padding(horizontal = 20.dp)) {
                        Text(message, style = MaterialTheme.typography.bodyMedium)
                    }
                }
            }
        }
    }
}

/** Two-option switch drawn on the navy header. */
@Composable
fun HeaderTabs(options: List<String>, selected: Int, onSelect: (Int) -> Unit) {
    Row(
        Modifier.fillMaxWidth().clip(RoundedCornerShape(14.dp)).background(Color.White.copy(alpha = 0.10f)).padding(4.dp),
    ) {
        options.forEachIndexed { index, label ->
            val active = index == selected
            Box(
                Modifier
                    .weight(1f)
                    .clip(RoundedCornerShape(11.dp))
                    .background(if (active) Color.White else Color.Transparent)
                    .clickable(role = Role.Tab) { onSelect(index) }
                    .padding(vertical = 10.dp),
                contentAlignment = Alignment.Center,
            ) {
                Text(
                    label,
                    style = MaterialTheme.typography.labelLarge,
                    color = if (active) BrandColors.Navy else Color.White.copy(alpha = 0.8f),
                )
            }
        }
    }
}

private fun LazyListScope.incomeItems(state: LoadState<MonthlyIncomeDto>, month: YearMonth, viewModel: ReportsViewModel) {
    item {
        BrandCard(Modifier.padding(horizontal = 20.dp).pullUp(44.dp), elevated = true, spacing = 14.dp) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = { viewModel.shiftMonth(-1) }) {
                    Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "Previous month")
                }
                Column(Modifier.weight(1f), horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("Income for", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Text(formatMonth(month), style = MaterialTheme.typography.titleMedium)
                }
                IconButton(onClick = { viewModel.shiftMonth(1) }, enabled = month.isBefore(currentMonth())) {
                    Icon(Icons.AutoMirrored.Outlined.ArrowForward, contentDescription = "Next month")
                }
            }
            when (state) {
                LoadState.Loading -> {
                    SkeletonBlock(Modifier.fillMaxWidth(0.6f), height = 30.dp)
                    SkeletonBlock(Modifier.fillMaxWidth(), height = 132.dp, radius = 16.dp)
                }
                is LoadState.Error -> EmptyState("Could not load income", state.message, Icons.Outlined.CloudOff, tone = Tone.Negative, actionLabel = "Try again", onAction = viewModel::load)
                is LoadState.Ready -> IncomeSummary(state.data)
            }
        }
    }
    val data = (state as? LoadState.Ready)?.data ?: return
    if (data.interestByProduct.isNotEmpty()) {
        item { SectionHeader("Interest by product", Modifier.padding(horizontal = 20.dp)) }
        item {
            val tiers = data.interestByProduct.values.sortedByDescending { it.amount }
            BrandCard(Modifier.padding(horizontal = 20.dp), contentPadding = PaddingValues(vertical = 4.dp), spacing = 0.dp) {
                tiers.forEachIndexed { index, tier ->
                    if (index > 0) RowDivider()
                    ListRow(
                        title = tier.label,
                        subtitle = "${tier.loanCount} loan${if (tier.loanCount == 1) "" else "s"} · ${(share(tier.amount, data.interestIncome) * 100).toInt()}% of interest",
                        icon = Icons.Outlined.Sell,
                        iconTone = Tone.Info,
                        trailingTitle = formatMoney(tier.amount),
                    )
                }
            }
        }
    }
}

@Composable
private fun IncomeSummary(data: MonthlyIncomeDto) {
    val interestColor = MaterialTheme.colorScheme.primary
    val feeColor = BrandColors.Green
    val penaltyColor = BrandColors.Gold
    Row(verticalAlignment = Alignment.CenterVertically) {
        DonutChart(
            slices = listOf(data.interestIncome to interestColor, data.feeIncome to feeColor, data.penaltyIncome to penaltyColor),
            size = 124.dp,
            stroke = 14.dp,
        ) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                Text("Total", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text(formatCompact(data.totalIncome), style = MaterialTheme.typography.titleMedium, textAlign = TextAlign.Center)
            }
        }
        Spacer(Modifier.width(18.dp))
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(4.dp)) {
            Text("Total income", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(formatMoney(data.totalIncome), style = MoneyLarge, maxLines = 1)
        }
    }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        LegendRow(interestColor, "Interest", formatMoney(data.interestIncome), "${(share(data.interestIncome, data.totalIncome) * 100).toInt()}%")
        LegendRow(feeColor, "Fees", formatMoney(data.feeIncome), "${(share(data.feeIncome, data.totalIncome) * 100).toInt()}%")
        LegendRow(penaltyColor, "Penalties", formatMoney(data.penaltyIncome), "${(share(data.penaltyIncome, data.totalIncome) * 100).toInt()}%")
    }
}

private fun LazyListScope.cashFlowItems(state: LoadState<CashFlowDto>, viewModel: ReportsViewModel) {
    item {
        BrandCard(Modifier.padding(horizontal = 20.dp).pullUp(44.dp), elevated = true, spacing = 12.dp) {
            when (state) {
                LoadState.Loading -> {
                    SkeletonBlock(Modifier.fillMaxWidth(0.4f), height = 14.dp)
                    SkeletonBlock(Modifier.fillMaxWidth(0.7f), height = 32.dp)
                    SkeletonBlock(Modifier.fillMaxWidth(), height = 60.dp)
                }
                is LoadState.Error -> EmptyState("Could not load cash flow", state.message, Icons.Outlined.CloudOff, tone = Tone.Negative, actionLabel = "Try again", onAction = viewModel::load)
                is LoadState.Ready -> {
                    val data = state.data
                    val max = maxOf(data.totalInflow, data.totalOutflow, 1.0)
                    Text("Net cash flow", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    Text(
                        formatMoney(data.netCashFlow),
                        style = MoneyLarge,
                        color = if (data.netCashFlow < 0) toneColor(Tone.Negative) else MaterialTheme.colorScheme.onSurface,
                    )
                    data.period?.let { Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant) }
                    Spacer(Modifier.height(4.dp))
                    ValueBar("Money in", formatMoney(data.totalInflow), (data.totalInflow / max).toFloat(), toneColor(Tone.Positive))
                    ValueBar("Money out", formatMoney(data.totalOutflow), (data.totalOutflow / max).toFloat(), toneColor(Tone.Negative))
                }
            }
        }
    }
    val data = (state as? LoadState.Ready)?.data ?: return
    item { SectionHeader("Capital movements", Modifier.padding(horizontal = 20.dp)) }
    item {
        Row(Modifier.padding(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            KpiTile("Deposits", formatMoney(data.capitalDeposits), Modifier.weight(1f), tone = Tone.Positive, icon = Icons.AutoMirrored.Outlined.TrendingUp)
            KpiTile("Withdrawals", formatMoney(data.capitalWithdrawals), Modifier.weight(1f), tone = Tone.Negative, icon = Icons.AutoMirrored.Outlined.TrendingDown)
        }
    }
    item {
        KpiTile(
            "Pending withdrawals",
            formatMoney(data.pendingWithdrawals),
            Modifier.padding(horizontal = 20.dp),
            caption = if (data.pendingWithdrawals > 0) "Awaiting finance approval" else "Nothing waiting",
            tone = if (data.pendingWithdrawals > 0) Tone.Warning else Tone.Neutral,
            icon = if (data.pendingWithdrawals > 0) Icons.Outlined.HourglassTop else Icons.Outlined.AccountBalanceWallet,
        )
    }
}
