package com.afriserve.loanofficer.presentation.screen

import com.afriserve.loanofficer.core.ui.brand.ScreenHeader
import androidx.compose.material3.OutlinedTextFieldDefaults
import com.afriserve.loanofficer.core.ui.brand.brandTopAppBarColors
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
import androidx.compose.foundation.layout.navigationBarsPadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.ArrowBack
import androidx.compose.material.icons.automirrored.outlined.ReceiptLong
import androidx.compose.material.icons.outlined.Close
import androidx.compose.material.icons.outlined.PersonSearch
import androidx.compose.material.icons.outlined.PhoneAndroid
import androidx.compose.material.icons.outlined.RequestQuote
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.Button
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.ExtendedFloatingActionButton
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.ListItem
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.ModalBottomSheet
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.rememberModalBottomSheetState
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.afriserve.loanofficer.core.util.formatDay
import com.afriserve.loanofficer.core.util.formatKes
import com.afriserve.loanofficer.core.util.humanize
import com.afriserve.loanofficer.data.network.dto.ClientLoanSummaryDto
import com.afriserve.loanofficer.data.network.dto.ClientSummaryDto
import com.afriserve.loanofficer.data.network.dto.LoanProductDto
import com.afriserve.loanofficer.presentation.component.EmptyState
import com.afriserve.loanofficer.presentation.component.ErrorState
import com.afriserve.loanofficer.presentation.component.InfoRow
import com.afriserve.loanofficer.presentation.component.LoadingState
import com.afriserve.loanofficer.presentation.component.LoanStatusPill
import com.afriserve.loanofficer.presentation.component.SectionTitle
import com.afriserve.loanofficer.presentation.component.WorkspaceCard
import com.afriserve.loanofficer.presentation.viewmodel.ClientDetailUiState
import com.afriserve.loanofficer.presentation.viewmodel.ClientsUiState
import com.afriserve.loanofficer.presentation.viewmodel.LoanApplicationForm

@Composable
fun ClientsScreen(
    state: ClientsUiState,
    onQueryChange: (String) -> Unit,
    onRetry: () -> Unit,
    onOpenClient: (Long) -> Unit,
) {
    Column(modifier = Modifier.fillMaxSize()) {
        ScreenHeader(title = "Clients", eyebrow = "Field book", subtitle = "Search your branch's clients", bottomSpace = 20.dp)
        Column(modifier = Modifier.padding(start = 20.dp, end = 20.dp, top = 14.dp, bottom = 8.dp)) {
            OutlinedTextField(
                value = state.query,
                onValueChange = onQueryChange,
                modifier = Modifier.fillMaxWidth(),
                placeholder = { Text("Name, phone or ID number") },
                leadingIcon = { Icon(Icons.Outlined.Search, contentDescription = null) },
                trailingIcon = {
                    if (state.query.isNotEmpty()) {
                        IconButton(onClick = { onQueryChange("") }) {
                            Icon(Icons.Outlined.Close, contentDescription = "Clear search")
                        }
                    }
                },
                singleLine = true,
                shape = RoundedCornerShape(16.dp),
                colors = OutlinedTextFieldDefaults.colors(unfocusedContainerColor = MaterialTheme.colorScheme.surface, focusedContainerColor = MaterialTheme.colorScheme.surface),
            )
        }
        if (state.isLoading) {
            LinearProgressIndicator(modifier = Modifier.fillMaxWidth().padding(horizontal = 20.dp))
        }
        when {
            state.error != null && state.results.isEmpty() -> ErrorState(state.error, onRetry)
            !state.isLoading && state.results.isEmpty() -> EmptyState(
                icon = Icons.Outlined.PersonSearch,
                title = if (state.query.isBlank()) "No clients yet" else "No matches",
                message = if (state.query.isBlank()) {
                    "Clients you onboard appear here."
                } else {
                    "Check the spelling, or search by phone or national ID."
                },
            )
            else -> LazyColumn(contentPadding = PaddingValues(bottom = 24.dp)) {
                items(state.results, key = { it.id }) { client ->
                    ClientRow(client = client, onClick = { onOpenClient(client.id) })
                    HorizontalDivider(modifier = Modifier.padding(horizontal = 20.dp))
                }
            }
        }
    }
}

@Composable
private fun ClientRow(client: ClientSummaryDto, onClick: () -> Unit) {
    ListItem(
        modifier = Modifier.clickable(onClick = onClick).padding(horizontal = 4.dp),
        headlineContent = { Text(client.fullName ?: "Client #${client.id}", fontWeight = FontWeight.SemiBold) },
        supportingContent = {
            Text(
                listOfNotNull(client.phone, client.branchName).joinToString(" · ").ifBlank { "—" },
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        },
        trailingContent = {
            client.onboardingStatus?.let { Text(humanize(it), style = MaterialTheme.typography.labelMedium) }
        },
    )
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ClientDetailScreen(
    state: ClientDetailUiState,
    onBack: () -> Unit,
    onRetry: () -> Unit,
    onOpenLoan: (Long) -> Unit,
    onApply: () -> Unit,
    onCloseApplication: () -> Unit,
    onProductSelected: (Long) -> Unit,
    onPrincipalChange: (String) -> Unit,
    onTermChange: (String) -> Unit,
    onPurposeChange: (String) -> Unit,
    onSubmitApplication: () -> Unit,
    onInviteToApp: (() -> Unit)? = null,
) {
    val client = state.data?.client
    Scaffold(
        topBar = {
            TopAppBar(
                colors = brandTopAppBarColors(),
                title = { Text(client?.fullName ?: "Client") },
                navigationIcon = {
                    IconButton(onClick = onBack) {
                        Icon(Icons.AutoMirrored.Outlined.ArrowBack, contentDescription = "Back")
                    }
                },
                actions = {
                    if (client != null && onInviteToApp != null) {
                        IconButton(onClick = onInviteToApp) {
                            Icon(Icons.Outlined.PhoneAndroid, contentDescription = "Invite to customer app")
                        }
                    }
                },
            )
        },
        floatingActionButton = {
            if (client != null) {
                ExtendedFloatingActionButton(
                    onClick = onApply,
                    icon = { Icon(Icons.Outlined.RequestQuote, contentDescription = null) },
                    text = { Text("New loan application") },
                )
            }
        },
    ) { padding ->
        when {
            state.isLoading && client == null -> LoadingState("Loading client", Modifier.padding(padding))
            state.error != null && client == null -> ErrorState(state.error, onRetry, Modifier.padding(padding))
            client != null -> LazyColumn(
                modifier = Modifier.padding(padding),
                contentPadding = PaddingValues(start = 20.dp, end = 20.dp, top = 8.dp, bottom = 96.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                state.message?.let { message ->
                    item {
                        Text(message, color = MaterialTheme.colorScheme.secondary, style = MaterialTheme.typography.bodyMedium)
                    }
                }
                item {
                    WorkspaceCard {
                        InfoRow("Phone", client.phone)
                        InfoRow("National ID", client.nationalId ?: "—")
                        InfoRow("Business", listOfNotNull(client.businessType, client.businessLocation).joinToString(", ").ifBlank { "—" })
                        InfoRow("Branch", client.branchName ?: "—")
                        InfoRow("KYC", humanize(client.kycStatus))
                        InfoRow("Onboarding", humanize(client.onboardingStatus))
                    }
                }
                item { SectionTitle("Loans") }
                val loans = state.data?.loans.orEmpty()
                if (loans.isEmpty()) {
                    item {
                        EmptyState(
                            icon = Icons.AutoMirrored.Outlined.ReceiptLong,
                            title = "No loans yet",
                            message = "Start an application with the button below.",
                        )
                    }
                } else {
                    items(loans, key = { it.id }) { loan ->
                        ClientLoanCard(loan = loan, onClick = { onOpenLoan(loan.id) })
                    }
                }
            }
        }
    }

    state.application?.let { form ->
        val sheetState = rememberModalBottomSheetState(skipPartiallyExpanded = true)
        ModalBottomSheet(onDismissRequest = onCloseApplication, sheetState = sheetState) {
            LoanApplicationSheet(
                form = form,
                products = state.products,
                onProductSelected = onProductSelected,
                onPrincipalChange = onPrincipalChange,
                onTermChange = onTermChange,
                onPurposeChange = onPurposeChange,
                onSubmit = onSubmitApplication,
            )
        }
    }
}

@Composable
private fun ClientLoanCard(loan: ClientLoanSummaryDto, onClick: () -> Unit) {
    WorkspaceCard(modifier = Modifier.clickable(onClick = onClick)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Text("Loan #${loan.id}", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
            LoanStatusPill(loan.status)
        }
        InfoRow("Principal", formatKes(loan.principal))
        InfoRow("Balance", formatKes(loan.balance), emphasize = true)
        loan.disbursedAt?.let { InfoRow("Disbursed", formatDay(it)) }
    }
}

@Composable
private fun LoanApplicationSheet(
    form: LoanApplicationForm,
    products: List<LoanProductDto>,
    onProductSelected: (Long) -> Unit,
    onPrincipalChange: (String) -> Unit,
    onTermChange: (String) -> Unit,
    onPurposeChange: (String) -> Unit,
    onSubmit: () -> Unit,
) {
    val selected = products.firstOrNull { it.id == form.productId }
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .verticalScroll(rememberScrollState())
            .padding(horizontal = 20.dp)
            .imePadding()
            .navigationBarsPadding(),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Text("New loan application", style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
        Text(
            "Fees and interest follow the product's pricing. The application goes to a manager for approval.",
            style = MaterialTheme.typography.bodyMedium,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        if (products.isNotEmpty()) {
            Text("Product", style = MaterialTheme.typography.labelLarge)
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                products.forEach { product ->
                    FilterChip(
                        selected = product.id == form.productId,
                        onClick = { onProductSelected(product.id) },
                        label = { Text(product.name ?: "Product ${product.id}") },
                    )
                }
            }
            selected?.let { product ->
                Text(
                    buildString {
                        append(formatKes(product.minPrincipal))
                        append(" – ")
                        append(formatKes(product.maxPrincipal))
                        if (product.minTermWeeks != null && product.maxTermWeeks != null) {
                            append(" · ${product.minTermWeeks}–${product.maxTermWeeks} weeks")
                        }
                    },
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        OutlinedTextField(
            value = form.principal,
            onValueChange = onPrincipalChange,
            label = { Text("Amount (KES)") },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            value = form.termWeeks,
            onValueChange = onTermChange,
            label = { Text("Term (weeks)") },
            keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
            singleLine = true,
            modifier = Modifier.fillMaxWidth(),
        )
        OutlinedTextField(
            value = form.purpose,
            onValueChange = onPurposeChange,
            label = { Text("Purpose (optional)") },
            minLines = 2,
            modifier = Modifier.fillMaxWidth(),
        )
        form.error?.let {
            Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium)
        }
        Button(
            onClick = onSubmit,
            enabled = !form.isSubmitting,
            modifier = Modifier.fillMaxWidth().height(52.dp),
            shape = RoundedCornerShape(16.dp),
        ) {
            Text(if (form.isSubmitting) "Submitting…" else "Submit for approval")
        }
        Spacer(Modifier.size(12.dp))
    }
}
