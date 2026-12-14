package com.afriserve.loanofficer.presentation.screen

import com.afriserve.loanofficer.core.ui.brand.brandTopAppBarColors
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontFamily
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.afriserve.loanofficer.core.util.formatDay
import com.afriserve.loanofficer.core.util.formatKes
import com.afriserve.loanofficer.core.util.humanize
import com.afriserve.loanofficer.data.network.dto.CustomerLoanRequestDto
import com.afriserve.loanofficer.presentation.component.EmptyState
import com.afriserve.loanofficer.presentation.component.ErrorState
import com.afriserve.loanofficer.presentation.component.InfoRow
import com.afriserve.loanofficer.presentation.component.LoadingState
import com.afriserve.loanofficer.presentation.component.WorkspaceCard
import com.afriserve.loanofficer.presentation.viewmodel.AppInviteUiState
import com.afriserve.loanofficer.presentation.viewmodel.CustomerRequestsUiState
import com.afriserve.loanofficer.presentation.viewmodel.DeclineForm
import com.afriserve.loanofficer.presentation.viewmodel.RecommendForm

/** Shows the one-time customer-app activation code for the officer to hand to the client. */
@Composable
fun AppInviteDialog(state: AppInviteUiState, clientName: String?, onDismiss: () -> Unit) {
    if (!state.isLoading && state.invite == null && state.error == null) return
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Customer app activation") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                when {
                    state.isLoading -> CircularProgressIndicator()
                    state.error != null -> Text(state.error, color = MaterialTheme.colorScheme.error)
                    state.invite != null -> {
                        Text("Give this code to ${clientName ?: "the client"} in person:")
                        Text(
                            state.invite.code.chunked(3).joinToString(" "),
                            fontSize = 36.sp,
                            fontWeight = FontWeight.Bold,
                            fontFamily = FontFamily.Monospace,
                            letterSpacing = 4.sp,
                        )
                        Text(
                            "They open the AfriServe app, enter their phone number${state.invite.phone?.let { " ($it)" } ?: ""}, " +
                                "this code and a PIN of their choice. The code works once and expires ${formatDay(state.invite.expiresAt)}.",
                            style = MaterialTheme.typography.bodyMedium,
                        )
                        Text(
                            "Do not send the code by SMS to a different number, and never ask the client for their PIN.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                }
            }
        },
        confirmButton = { TextButton(onClick = onDismiss) { Text("Done") } },
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun CustomerRequestsScreen(
    state: CustomerRequestsUiState,
    onBack: () -> Unit,
    onRetry: () -> Unit,
    onDismissMessage: () -> Unit,
    onOpenClient: (Long) -> Unit,
    onRecommend: (CustomerLoanRequestDto) -> Unit,
    onDecline: (CustomerLoanRequestDto) -> Unit,
    onCloseRecommend: () -> Unit,
    onPrincipal: (String) -> Unit,
    onTerm: (String) -> Unit,
    onNote: (String) -> Unit,
    onToggleGuarantor: (Long) -> Unit,
    onToggleCollateral: (Long) -> Unit,
    onSubmitRecommend: () -> Unit,
    onCloseDecline: () -> Unit,
    onDeclineNote: (String) -> Unit,
    onSubmitDecline: () -> Unit,
) {
    Scaffold(
        topBar = {
            TopAppBar(
                colors = brandTopAppBarColors(),
                title = { Text("Customer loan requests") },
                navigationIcon = {
                    IconButton(onClick = onBack) { Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "Back") }
                },
            )
        },
    ) { padding ->
        Column(Modifier.padding(padding).fillMaxSize()) {
            when {
                state.isLoading && state.requests.isEmpty() -> LoadingState("Loading requests…")
                state.error != null && state.requests.isEmpty() -> ErrorState(state.error, onRetry)
                else -> LazyColumn(
                    contentPadding = PaddingValues(16.dp),
                    verticalArrangement = Arrangement.spacedBy(12.dp),
                ) {
                    state.message?.let { message ->
                        item {
                            WorkspaceCard {
                                Text(message, style = MaterialTheme.typography.bodyMedium)
                                TextButton(onClick = onDismissMessage) { Text("OK") }
                            }
                        }
                    }
                    item {
                        Text(
                            "Repeat-loan requests from your clients' app. Recommend to create the loan and send it to the branch manager, or decline with a reason the client will see.",
                            style = MaterialTheme.typography.bodySmall,
                            color = MaterialTheme.colorScheme.onSurfaceVariant,
                        )
                    }
                    if (state.requests.isEmpty()) {
                        item {
                            EmptyState(
                                icon = Icons.Outlined.Inbox,
                                title = "No requests waiting",
                                message = "New requests from the customer app will appear here.",
                            )
                        }
                    }
                    items(state.requests, key = { it.id }) { request ->
                        RequestCard(request, onOpenClient, onRecommend, onDecline)
                    }
                }
            }
        }
    }

    state.recommend?.let { form ->
        RecommendSheet(form, onCloseRecommend, onPrincipal, onTerm, onNote, onToggleGuarantor, onToggleCollateral, onSubmitRecommend)
    }
    state.decline?.let { form -> DeclineDialog(form, onCloseDecline, onDeclineNote, onSubmitDecline) }
}

@Composable
private fun RequestCard(
    request: CustomerLoanRequestDto,
    onOpenClient: (Long) -> Unit,
    onRecommend: (CustomerLoanRequestDto) -> Unit,
    onDecline: (CustomerLoanRequestDto) -> Unit,
) {
    WorkspaceCard(Modifier.clickable { onOpenClient(request.clientId) }) {
        Text(request.clientName ?: "Client #${request.clientId}", style = MaterialTheme.typography.titleMedium)
        InfoRow("Requested", formatKes(request.requestedPrincipal), emphasize = true)
        InfoRow("Limit (1.5× last loan)", formatKes(request.maxEligiblePrincipal))
        InfoRow("Term", "${request.requestedTermWeeks} weeks")
        request.productName?.let { InfoRow("Product", it) }
        request.purpose?.let { InfoRow("Purpose", it) }
        InfoRow("Sent", formatDay(request.createdAt))
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.padding(top = 6.dp)) {
            OutlinedButton(onClick = { onDecline(request) }, modifier = Modifier.weight(1f)) { Text("Decline") }
            Button(onClick = { onRecommend(request) }, modifier = Modifier.weight(1f)) { Text("Recommend") }
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
private fun RecommendSheet(
    form: RecommendForm,
    onDismiss: () -> Unit,
    onPrincipal: (String) -> Unit,
    onTerm: (String) -> Unit,
    onNote: (String) -> Unit,
    onToggleGuarantor: (Long) -> Unit,
    onToggleCollateral: (Long) -> Unit,
    onSubmit: () -> Unit,
) {
    ModalBottomSheet(onDismissRequest = onDismiss, sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)) {
        Column(
            Modifier
                .fillMaxWidth()
                .verticalScroll(rememberScrollState())
                .padding(horizontal = 20.dp)
                .navigationBarsPadding(),
            verticalArrangement = Arrangement.spacedBy(12.dp),
        ) {
            Text("Recommend ${form.request.clientName ?: "loan"}", style = MaterialTheme.typography.titleLarge)
            Text(
                "This creates the loan and sends it to the branch manager. You can lower the amount; the limit is ${formatKes(form.request.maxEligiblePrincipal)}.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            OutlinedTextField(
                value = form.principal,
                onValueChange = onPrincipal,
                label = { Text("Amount (KES)") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = form.termWeeks,
                onValueChange = onTerm,
                label = { Text("Term (weeks)") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = form.note,
                onValueChange = onNote,
                label = { Text("Note for the branch manager (optional)") },
                modifier = Modifier.fillMaxWidth(),
            )

            Text("Security for this loan", style = MaterialTheme.typography.titleMedium)
            Text(
                "Tick the guarantor(s) and collateral that secure this loan. The branch manager cannot approve until the product's minimum is linked.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            val security = form.security
            when {
                form.securityError != null -> Text(form.securityError, color = MaterialTheme.colorScheme.error)
                security == null -> CircularProgressIndicator(Modifier.size(24.dp))
                else -> {
                    if (security.guarantors.isEmpty() && security.collaterals.isEmpty()) {
                        Text("No guarantors or collateral on file for this client.", style = MaterialTheme.typography.bodyMedium)
                    }
                    security.guarantors.forEach { guarantor ->
                        CheckRow(
                            checked = guarantor.id in form.selectedGuarantors,
                            title = "Guarantor: ${guarantor.fullName}",
                            subtitle = listOfNotNull(guarantor.phone, guarantor.guaranteeAmount?.let { formatKes(it) }).joinToString(" · "),
                            onToggle = { onToggleGuarantor(guarantor.id) },
                        )
                    }
                    security.collaterals.forEach { collateral ->
                        CheckRow(
                            checked = collateral.id in form.selectedCollaterals,
                            title = "${humanize(collateral.assetType)}: ${collateral.description}",
                            subtitle = collateral.estimatedValue?.let { "Value ${formatKes(it)}" }.orEmpty(),
                            onToggle = { onToggleCollateral(collateral.id) },
                        )
                    }
                }
            }

            form.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            Button(onClick = onSubmit, enabled = !form.isSubmitting, modifier = Modifier.fillMaxWidth().height(50.dp)) {
                if (form.isSubmitting) CircularProgressIndicator(Modifier.size(20.dp), strokeWidth = 2.dp) else Text("Recommend and send for approval")
            }
            Spacer(Modifier.height(12.dp))
        }
    }
}

@Composable
private fun CheckRow(checked: Boolean, title: String, subtitle: String, onToggle: () -> Unit) {
    Row(Modifier.fillMaxWidth().clickable(onClick = onToggle), verticalAlignment = Alignment.CenterVertically) {
        Checkbox(checked = checked, onCheckedChange = { onToggle() })
        Column {
            Text(title, style = MaterialTheme.typography.bodyMedium)
            if (subtitle.isNotBlank()) {
                Text(subtitle, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
        }
    }
}

@Composable
private fun DeclineDialog(form: DeclineForm, onDismiss: () -> Unit, onNote: (String) -> Unit, onSubmit: () -> Unit) {
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Decline request") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text("${form.request.clientName ?: "The client"} will see this reason in their app.")
                OutlinedTextField(value = form.note, onValueChange = onNote, label = { Text("Reason") }, modifier = Modifier.fillMaxWidth())
                form.error?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            }
        },
        confirmButton = { TextButton(onClick = onSubmit, enabled = !form.isSubmitting) { Text("Decline") } },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}
