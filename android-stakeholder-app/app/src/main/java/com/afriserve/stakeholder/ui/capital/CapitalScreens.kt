package com.afriserve.stakeholder.ui.capital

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
        floatingActionButton = {
            if (viewModel.capabilities.capitalSubmit) {
                ExtendedFloatingActionButton(
                    onClick = { showSubmit = true },
                    icon = { Icon(Icons.Outlined.Add, contentDescription = null) },
                    text = { Text("New") },
                )
            }
        },
    ) { padding ->
        Column(Modifier.fillMaxSize().padding(padding)) {
            Row(Modifier.fillMaxWidth().padding(start = 20.dp, end = 12.dp, top = 12.dp), verticalAlignment = Alignment.CenterVertically) {
                Text("Capital", style = MaterialTheme.typography.headlineSmall, modifier = Modifier.weight(1f))
                branchPicker()
            }
            LazyRow(contentPadding = PaddingValues(horizontal = 20.dp), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                items(FILTERS) { (value, label) ->
                    FilterChip(selected = viewModel.statusFilter == value, onClick = { viewModel.setFilter(value) }, label = { Text(label) })
                }
            }
            viewModel.notice?.let {
                Text(it, style = MaterialTheme.typography.bodyMedium, modifier = Modifier.padding(horizontal = 20.dp, vertical = 4.dp).clickable { viewModel.notice = null })
            }
            when (val state = viewModel.state) {
                LoadState.Loading -> LoadingState()
                is LoadState.Error -> MessageState("Could not load capital", state.message, icon = Icons.Outlined.CloudOff, actionLabel = "Try again", onAction = viewModel::load)
                is LoadState.Ready -> PullToRefreshBox(isRefreshing = state.refreshing, onRefresh = viewModel::load, modifier = Modifier.fillMaxSize()) {
                    LazyColumn(contentPadding = PaddingValues(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 96.dp), verticalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.fillMaxSize()) {
                        item { PositionCard(state.data.position) }
                        if (state.data.transactions.isEmpty()) {
                            item { MessageState("No transactions", "Capital deposits and withdrawals will appear here.", icon = Icons.Outlined.Inbox, modifier = Modifier.height(260.dp)) }
                        }
                        items(state.data.transactions, key = { it.id }) { tx ->
                            TransactionRow(tx, needsDecision = viewModel.canDecide(tx), onClick = { selected = tx })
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
private fun PositionCard(position: CapitalPositionDto) {
    SectionCard {
        Text("Net cash position", style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Text(formatMoney(position.net), style = AmountStyle, color = if (position.net < 0) ErrorRed else MaterialTheme.colorScheme.onSurface)
        InfoRow("Pending withdrawals", formatMoney(position.pendingWithdrawals))
        InfoRow("Available after pending", formatMoney(position.availableAfterPending), emphasize = true)
    }
}

@Composable
private fun TransactionRow(tx: CapitalTransactionDto, needsDecision: Boolean, onClick: () -> Unit) {
    SectionCard(Modifier.clickable(onClick = onClick)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(humanize(tx.type), style = MaterialTheme.typography.titleMedium)
                Text(
                    listOfNotNull(tx.branchName ?: "Organisation-wide", formatDay(tx.createdAt)).joinToString(" · "),
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
            Column(horizontalAlignment = Alignment.End) {
                Text(
                    (if (tx.type == "withdrawal") "−" else "+") + formatMoney(tx.amount, tx.currency),
                    fontWeight = FontWeight.SemiBold,
                    color = if (tx.type == "withdrawal") ErrorRed else MaterialTheme.colorScheme.onSurface,
                )
                StatusPill(if (needsDecision) "needs_approval" else tx.status)
            }
        }
    }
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
