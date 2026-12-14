package com.afriserve.stakeholder.ui.capital

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.automirrored.outlined.TrendingDown
import androidx.compose.material.icons.automirrored.outlined.TrendingUp
import androidx.compose.material.icons.outlined.Gavel
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.semantics.Role
import com.afriserve.stakeholder.core.share
import com.afriserve.stakeholder.ui.brand.BrandCard
import com.afriserve.stakeholder.ui.brand.BrandColors
import com.afriserve.stakeholder.ui.brand.EmptyState
import com.afriserve.stakeholder.ui.brand.IconBadge
import com.afriserve.stakeholder.ui.brand.ListRow
import com.afriserve.stakeholder.ui.brand.MoneyLarge
import com.afriserve.stakeholder.ui.brand.RowDivider
import com.afriserve.stakeholder.ui.brand.ScreenHeader
import com.afriserve.stakeholder.ui.brand.SectionHeader
import com.afriserve.stakeholder.ui.brand.SkeletonBlock
import com.afriserve.stakeholder.ui.brand.Tone
import com.afriserve.stakeholder.ui.brand.ValueBar
import com.afriserve.stakeholder.ui.brand.pullUp
import com.afriserve.stakeholder.ui.brand.toneBackground
import com.afriserve.stakeholder.ui.brand.toneColor
import com.afriserve.stakeholder.ui.components.statusLabel
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Add
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.SegmentedButton
import androidx.compose.material3.SegmentedButtonDefaults
import androidx.compose.material3.SingleChoiceSegmentedButtonRow
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.afriserve.stakeholder.core.Capabilities
import com.afriserve.stakeholder.core.capitalSubmitProblem
import com.afriserve.stakeholder.core.formatDay
import com.afriserve.stakeholder.core.formatMoney
import com.afriserve.stakeholder.core.humanize
import com.afriserve.stakeholder.data.ApiResult
import com.afriserve.stakeholder.data.BranchDto
import com.afriserve.stakeholder.data.CapitalPositionDto
import com.afriserve.stakeholder.data.CapitalSubmitBody
import com.afriserve.stakeholder.data.CapitalTransactionDto
import com.afriserve.stakeholder.data.SignedInUser
import com.afriserve.stakeholder.data.StakeholderRepository
import com.afriserve.stakeholder.ui.components.BranchPicker
import com.afriserve.stakeholder.ui.components.InfoRow
import com.afriserve.stakeholder.ui.components.LoadState
import com.afriserve.stakeholder.ui.components.LoadingState
import com.afriserve.stakeholder.ui.components.MessageState
import com.afriserve.stakeholder.ui.components.SectionCard
import com.afriserve.stakeholder.ui.components.StatusPill
import com.afriserve.stakeholder.ui.theme.AmountStyle
import com.afriserve.stakeholder.ui.theme.ErrorRed
import kotlinx.coroutines.async
import kotlinx.coroutines.launch

data class CapitalData(val position: CapitalPositionDto, val transactions: List<CapitalTransactionDto>)

class CapitalViewModel(private val repository: StakeholderRepository, val user: SignedInUser) : ViewModel() {
    val capabilities: Capabilities = user.capabilities
    var state by mutableStateOf<LoadState<CapitalData>>(LoadState.Loading)
        private set
    var statusFilter by mutableStateOf<String?>(null)
        private set
    var notice by mutableStateOf<String?>(null)
    var busy by mutableStateOf(false)
        private set
    private var branchId: Long? = null

    fun setBranch(id: Long?) {
        branchId = id
        load()
    }

    fun setFilter(status: String?) {
        statusFilter = status
        load()
    }

    fun load() {
        val previous = (state as? LoadState.Ready)?.data
        state = if (previous != null) LoadState.Ready(previous, refreshing = true) else LoadState.Loading
        viewModelScope.launch {
            val position = async { repository.capitalPosition(branchId) }
            val list = async { repository.capitalTransactions(branchId, statusFilter) }
            val p = position.await()
            val l = list.await()
            state = when {
                p is ApiResult.Failure -> LoadState.Error(p.message)
                l is ApiResult.Failure -> LoadState.Error(l.message)
                else -> LoadState.Ready(
                    CapitalData((p as ApiResult.Success).data, (l as ApiResult.Success).data),
                )
            }
        }
    }

    fun submit(type: String, amount: String, branch: BranchDto?, reference: String, note: String, onDone: () -> Unit) {
        val branchIdToSend = if (capabilities.branchLocked) null else branch?.id
        capitalSubmitProblem(amount, branchIdToSend, capabilities)?.let { notice = it; return }
        busy = true
        viewModelScope.launch {
            val body = CapitalSubmitBody(
                amount = amount.toDouble(),
                branchId = branchIdToSend,
                reference = reference.trim().takeIf { it.isNotEmpty() },
                note = note.trim().takeIf { it.isNotEmpty() },
            )
            notice = when (val result = repository.submit(type, body)) {
                is ApiResult.Success -> {
                    onDone()
                    load()
                    result.data?.let { "Submitted. Cash-flow warning: $it" }
                        ?: "Submitted for approval by finance."
                }
                is ApiResult.Failure -> result.message
            }
            busy = false
        }
    }

    /** Finance and admins approve; nobody approves their own submission (enforced by the API too). */
    fun canDecide(tx: CapitalTransactionDto): Boolean =
        capabilities.capitalApprove && tx.status == "pending" && tx.submittedByUserId != user.id

    fun approve(tx: CapitalTransactionDto, overrideNote: String, onDone: () -> Unit) = decide(onDone) {
        repository.approve(tx.id, overrideNote)
    }

    fun reject(tx: CapitalTransactionDto, reason: String, onDone: () -> Unit) {
        if (reason.isBlank()) { notice = "Give a reason for rejecting"; return }
        decide(onDone) { repository.reject(tx.id, reason.trim()) }
    }

    private fun decide(onDone: () -> Unit, block: suspend () -> ApiResult<CapitalTransactionDto>) {
        busy = true
        viewModelScope.launch {
            notice = when (val result = block()) {
                is ApiResult.Success -> { onDone(); load(); "Transaction ${humanize(result.data.status).lowercase()}." }
                is ApiResult.Failure -> result.message
            }
            busy = false
        }
    }
}

private val FILTERS = listOf(null to "All", "pending" to "Pending", "approved" to "Approved", "rejected" to "Rejected")

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CapitalScreen(viewModel: CapitalViewModel, branches: List<BranchDto>, branchPicker: @Composable () -> Unit) {
    var showSubmit by remember { mutableStateOf(false) }
    var selected by remember { mutableStateOf<CapitalTransactionDto?>(null) }
    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        floatingActionButton = {
            if (viewModel.capabilities.capitalSubmit) {
                ExtendedFloatingActionButton(
                    onClick = { showSubmit = true },
                    containerColor = MaterialTheme.colorScheme.primary,
                    contentColor = MaterialTheme.colorScheme.onPrimary,
                    icon = { Icon(Icons.Outlined.Add, contentDescription = null) },
                    text = { Text("New") },
                )
            }
        },
    ) { padding ->
        val state = viewModel.state
        val pendingForMe = (state as? LoadState.Ready)?.data?.transactions?.count { viewModel.canDecide(it) } ?: 0
        PullToRefreshBox(
            isRefreshing = (state as? LoadState.Ready)?.refreshing == true,
            onRefresh = viewModel::load,
            modifier = Modifier.fillMaxSize().padding(bottom = padding.calculateBottomPadding()),
        ) {
            LazyColumn(
                contentPadding = PaddingValues(bottom = 96.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
                modifier = Modifier.fillMaxSize(),
            ) {
                item {
                    ScreenHeader(
                        title = "Capital",
                        eyebrow = "Treasury",
                        bottomSpace = 60.dp,
                        extra = {
                            Spacer(Modifier.height(8.dp))
                            branchPicker()
                            Spacer(Modifier.height(4.dp))
                            Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                FILTERS.forEach { (value, label) ->
                                    HeaderFilter(label, viewModel.statusFilter == value) { viewModel.setFilter(value) }
                                }
                            }
                        },
                    )
                }
                item {
                    Column(Modifier.padding(horizontal = 20.dp).pullUp(44.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        when (state) {
                            LoadState.Loading -> SkeletonBlock(Modifier.fillMaxWidth(), height = 170.dp, radius = 20.dp)
                            is LoadState.Error -> BrandCard(elevated = true) {
                                EmptyState("Could not load capital", state.message, Icons.Outlined.CloudOff, tone = Tone.Negative, actionLabel = "Try again", onAction = viewModel::load)
                            }
                            is LoadState.Ready -> PositionCard(state.data.position)
                        }
                        if (pendingForMe > 0) {
                            BrandCard(containerColor = toneBackground(Tone.Accent)) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    IconBadge(Icons.Outlined.Gavel, tone = Tone.Accent)
                                    Spacer(Modifier.width(12.dp))
                                    Column(Modifier.weight(1f)) {
                                        Text("$pendingForMe waiting for your decision", style = MaterialTheme.typography.titleSmall)
                                        Text("Tap a transaction marked \"Needs your approval\".", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                                    }
                                }
                            }
                        }
                        viewModel.notice?.let {
                            BrandCard(onClick = { viewModel.notice = null }) {
                                Text(it, style = MaterialTheme.typography.bodyMedium)
                            }
                        }
                    }
                }
                when (state) {
                    LoadState.Loading -> items(4) {
                        SkeletonBlock(Modifier.padding(horizontal = 20.dp).fillMaxWidth(), height = 64.dp, radius = 16.dp)
                    }
                    is LoadState.Error -> Unit
                    is LoadState.Ready -> {
                        item { SectionHeader("Transactions", Modifier.padding(horizontal = 20.dp)) }
                        if (state.data.transactions.isEmpty()) {
                            item {
                                BrandCard(Modifier.padding(horizontal = 20.dp)) {
                                    EmptyState("No transactions", "Capital deposits and withdrawals will appear here.", Icons.Outlined.Inbox)
                                }
                            }
                        } else {
                            item {
                                BrandCard(Modifier.padding(horizontal = 20.dp), contentPadding = PaddingValues(vertical = 4.dp), spacing = 0.dp) {
                                    state.data.transactions.forEachIndexed { index, tx ->
                                        if (index > 0) RowDivider()
                                        TransactionRow(tx, needsDecision = viewModel.canDecide(tx), onClick = { selected = tx })
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    }
    if (showSubmit) {
        SubmitSheet(viewModel, branches, onDismiss = { showSubmit = false })
    }
    selected?.let { tx -> TransactionSheet(viewModel, tx, onDismiss = { selected = null }) }
}

@Composable
private fun HeaderFilter(label: String, active: Boolean, onClick: () -> Unit) {
    Text(
        label,
        style = MaterialTheme.typography.labelMedium,
        color = if (active) BrandColors.Navy else Color.White.copy(alpha = 0.85f),
        modifier = Modifier
            .clip(RoundedCornerShape(50))
            .background(if (active) Color.White else Color.White.copy(alpha = 0.10f))
            .clickable(role = Role.Tab, onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 7.dp),
    )
}

@Composable
private fun PositionCard(position: CapitalPositionDto) {
    val reserved = share(position.pendingWithdrawals, position.net.coerceAtLeast(0.0) + 0.0001)
    BrandCard(elevated = true, spacing = 12.dp) {
        Text("Net cash position", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(
            formatMoney(position.net),
            style = MoneyLarge,
            color = if (position.net < 0) toneColor(Tone.Negative) else MaterialTheme.colorScheme.onSurface,
        )
        ValueBar(
            "Reserved for pending withdrawals",
            formatMoney(position.pendingWithdrawals),
            reserved,
            toneColor(Tone.Warning),
        )
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        InfoRow("Available after pending", formatMoney(position.availableAfterPending), emphasize = true)
    }
}

@Composable
private fun TransactionRow(tx: CapitalTransactionDto, needsDecision: Boolean, onClick: () -> Unit) {
    val withdrawal = tx.type == "withdrawal"
    ListRow(
        title = humanize(tx.type),
        subtitle = listOfNotNull(tx.branchName ?: "Organisation-wide", formatDay(tx.createdAt)).joinToString(" · "),
        icon = if (withdrawal) Icons.AutoMirrored.Outlined.TrendingDown else Icons.AutoMirrored.Outlined.TrendingUp,
        iconTone = if (withdrawal) Tone.Negative else Tone.Positive,
        trailingTitle = (if (withdrawal) "−" else "+") + formatMoney(tx.amount, tx.currency),
        trailingTone = if (withdrawal) Tone.Negative else Tone.Positive,
        trailingSubtitle = statusLabel(if (needsDecision) "needs_approval" else tx.status),
        onClick = onClick,
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun SubmitSheet(viewModel: CapitalViewModel, branches: List<BranchDto>, onDismiss: () -> Unit) {
    var type by remember { mutableStateOf("deposit") }
    var amount by remember { mutableStateOf("") }
    var branch by remember { mutableStateOf<BranchDto?>(null) }
    var reference by remember { mutableStateOf("") }
    var note by remember { mutableStateOf("") }
    val caps = viewModel.capabilities
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).navigationBarsPadding().imePadding(),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text("New capital transaction", style = MaterialTheme.typography.titleLarge)
            SingleChoiceSegmentedButtonRow(Modifier.fillMaxWidth()) {
                listOf("deposit" to "Deposit", "withdrawal" to "Withdrawal").forEachIndexed { index, (value, label) ->
                    SegmentedButton(selected = type == value, onClick = { type = value }, shape = SegmentedButtonDefaults.itemShape(index, 2)) { Text(label) }
                }
            }
            OutlinedTextField(
                value = amount,
                onValueChange = { value -> amount = value.filter { it.isDigit() || it == '.' }.take(13) },
                label = { Text("Amount (KES)") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                modifier = Modifier.fillMaxWidth(),
            )
            when {
                caps.branchLocked -> Text("Recorded against your assigned branch.", style = MaterialTheme.typography.bodySmall)
                else -> {
                    Text("Branch", style = MaterialTheme.typography.labelLarge)
                    BranchPicker(
                        branches = branches,
                        selected = branch,
                        onSelect = { branch = it },
                        allLabel = if (caps.orgWideSubmit) "Organisation-wide" else "Choose a branch",
                        onHeader = false,
                    )
                }
            }
            OutlinedTextField(value = reference, onValueChange = { reference = it.take(80) }, label = { Text("Reference (optional)") }, singleLine = true, modifier = Modifier.fillMaxWidth())
            OutlinedTextField(value = note, onValueChange = { note = it.take(500) }, label = { Text("Note (optional)") }, minLines = 2, modifier = Modifier.fillMaxWidth())
            if (type == "withdrawal") {
                Text("Withdrawals need finance approval and are checked against available cash.", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            viewModel.notice?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium) }
            Button(
                onClick = { viewModel.submit(type, amount, branch, reference, note, onDone = onDismiss) },
                enabled = !viewModel.busy,
                modifier = Modifier.fillMaxWidth().height(52.dp),
            ) { Text(if (viewModel.busy) "Submitting…" else "Submit for approval") }
            Spacer(Modifier.height(16.dp))
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun TransactionSheet(viewModel: CapitalViewModel, tx: CapitalTransactionDto, onDismiss: () -> Unit) {
    var overrideNote by remember { mutableStateOf("") }
    var rejecting by remember { mutableStateOf(false) }
    var reason by remember { mutableStateOf("") }
    ModalBottomSheet(onDismissRequest = onDismiss) {
        Column(
            Modifier.fillMaxWidth().verticalScroll(rememberScrollState()).padding(horizontal = 24.dp).navigationBarsPadding().imePadding(),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Text("${humanize(tx.type)} · ${formatMoney(tx.amount, tx.currency)}", style = MaterialTheme.typography.titleLarge)
            StatusPill(tx.status)
            InfoRow("Branch", tx.branchName ?: "Organisation-wide")
            InfoRow("Submitted by", listOfNotNull(tx.submittedByName, tx.submittedByRole?.let { humanize(it) }).joinToString(" · ").ifBlank { "—" })
            InfoRow("Submitted", formatDay(tx.createdAt))
            tx.reference?.let { InfoRow("Reference", it) }
            tx.note?.let { InfoRow("Note", it) }
            tx.cashflowNetAtSubmission?.let { InfoRow("Net cash at submission", formatMoney(it)) }
            tx.approvedByName?.let { InfoRow("Approved by", "$it · ${formatDay(tx.approvedAt)}") }
            tx.rejectedByName?.let { InfoRow("Rejected by", "$it · ${formatDay(tx.rejectedAt)}") }
            tx.rejectionReason?.let { InfoRow("Reason", it) }
            tx.cashflowOverrideNote?.let { InfoRow("Override note", it) }
            if (viewModel.canDecide(tx)) {
                HorizontalDivider()
                if (tx.type == "withdrawal") {
                    OutlinedTextField(
                        value = overrideNote,
                        onValueChange = { overrideNote = it.take(500) },
                        label = { Text("Cash-flow override note (if cash is short)") },
                        minLines = 2,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                viewModel.notice?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium) }
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    OutlinedButton(onClick = { rejecting = true }, enabled = !viewModel.busy, modifier = Modifier.weight(1f)) { Text("Reject") }
                    Button(onClick = { viewModel.approve(tx, overrideNote, onDismiss) }, enabled = !viewModel.busy, modifier = Modifier.weight(1f)) { Text("Approve") }
                }
            } else if (tx.status == "pending" && tx.submittedByUserId == viewModel.user.id && viewModel.capabilities.capitalApprove) {
                Text("You submitted this, so another approver must decide it.", style = MaterialTheme.typography.bodySmall)
            }
            Spacer(Modifier.height(20.dp))
        }
    }
    if (rejecting) {
        AlertDialog(
            onDismissRequest = { rejecting = false },
            title = { Text("Reject transaction") },
            text = {
                OutlinedTextField(value = reason, onValueChange = { reason = it.take(500) }, label = { Text("Reason") }, minLines = 2, modifier = Modifier.fillMaxWidth())
            },
            confirmButton = {
                TextButton(onClick = { viewModel.reject(tx, reason) { rejecting = false; onDismiss() } }, enabled = reason.isNotBlank() && !viewModel.busy) { Text("Reject") }
            },
            dismissButton = { TextButton(onClick = { rejecting = false }) { Text("Cancel") } },
        )
    }
}
