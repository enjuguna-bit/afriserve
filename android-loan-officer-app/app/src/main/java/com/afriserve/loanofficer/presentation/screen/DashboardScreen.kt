package com.afriserve.loanofficer.presentation.screen

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.outlined.Logout
import androidx.compose.material.icons.outlined.AccountBalanceWallet
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.CloudDone
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.EditNote
import androidx.compose.material.icons.outlined.HourglassEmpty
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material.icons.outlined.PendingActions
import androidx.compose.material.icons.outlined.PersonAdd
import androidx.compose.material.icons.outlined.Inbox
import androidx.compose.material.icons.outlined.PersonSearch
import androidx.compose.material.icons.outlined.SyncAlt
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Switch
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.afriserve.loanofficer.core.util.humanize
import com.afriserve.loanofficer.domain.model.DraftLifecycleStatus
import com.afriserve.loanofficer.domain.model.OnboardingDraftSummary
import com.afriserve.loanofficer.domain.model.OnboardingStep
import com.afriserve.loanofficer.presentation.component.DraftStatusPill
import com.afriserve.loanofficer.presentation.component.MetricCard
import com.afriserve.loanofficer.presentation.component.MetricRow
import com.afriserve.loanofficer.presentation.component.SectionTitle
import com.afriserve.loanofficer.presentation.component.StatusPill
import com.afriserve.loanofficer.presentation.viewmodel.DashboardUiState
import java.time.LocalTime

@Composable
fun DashboardScreen(
    state: DashboardUiState,
    isOnline: Boolean,
    onCreateDraft: () -> Unit,
    onOpenDraft: (String) -> Unit,
    onFindClient: () -> Unit,
    onOpenPortfolio: () -> Unit,
    onLogout: () -> Unit,
    onBiometricToggled: (Boolean) -> Unit,
    onClearDrafts: () -> Unit,
    biometricAvailable: Boolean,
    onOpenCustomerRequests: () -> Unit = {},
) {
    var showClearDraftsDialog by remember { mutableStateOf(false) }
    var showLogoutDialog by remember { mutableStateOf(false) }

    if (showClearDraftsDialog && state.dashboard.clearableDrafts > 0) {
        AlertDialog(
            onDismissRequest = { showClearDraftsDialog = false },
            title = { Text("Clear local drafts?") },
            text = {
                Text(
                    "This removes ${state.dashboard.clearableDrafts} draft(s) saved on this phone that are not syncing. " +
                        "Onboardings already queued for upload are kept.",
                )
            },
            confirmButton = {
                TextButton(onClick = { showClearDraftsDialog = false; onClearDrafts() }) { Text("Clear drafts") }
            },
            dismissButton = { TextButton(onClick = { showClearDraftsDialog = false }) { Text("Cancel") } },
        )
    }

    if (showLogoutDialog) {
        AlertDialog(
            onDismissRequest = { showLogoutDialog = false },
            title = { Text("Sign out?") },
            text = {
                Text(
                    if (state.dashboard.pendingSync > 0) {
                        "${state.dashboard.pendingSync} onboarding(s) have not uploaded yet. They stay on this phone and upload after the next sign-in."
                    } else {
                        "You'll need your email and password to sign back in."
                    },
                )
            },
            confirmButton = { TextButton(onClick = { showLogoutDialog = false; onLogout() }) { Text("Sign out") } },
            dismissButton = { TextButton(onClick = { showLogoutDialog = false }) { Text("Cancel") } },
        )
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(start = 20.dp, end = 20.dp, top = 20.dp, bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        item {
            Header(state = state, isOnline = isOnline)
        }

        state.error?.takeIf { it.isNotBlank() }?.let { error ->
            item { Notice(text = error, isError = true) }
        }
        state.bannerMessage?.takeIf { it.isNotBlank() }?.let { message ->
            item { Notice(text = message, isError = false) }
        }

        item {
            Button(
                onClick = onCreateDraft,
                modifier = Modifier
                    .fillMaxWidth()
                    .height(60.dp),
                shape = RoundedCornerShape(18.dp),
                enabled = !state.isLoading,
            ) {
                Icon(Icons.Outlined.PersonAdd, contentDescription = null)
                Text(
                    "Onboard a new client",
                    style = MaterialTheme.typography.titleMedium,
                    modifier = Modifier.padding(start = 10.dp),
                )
            }
        }

        item {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                QuickAction(
                    icon = Icons.Outlined.PersonSearch,
                    label = "Find a client",
                    onClick = onFindClient,
                    modifier = Modifier.weight(1f),
                )
                QuickAction(
                    icon = Icons.Outlined.AccountBalanceWallet,
                    label = "My portfolio",
                    onClick = onOpenPortfolio,
                    modifier = Modifier.weight(1f),
                )
            }
        }

        item {
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                QuickAction(
                    icon = Icons.Outlined.Inbox,
                    label = "Customer loan requests",
                    onClick = onOpenCustomerRequests,
                    modifier = Modifier.weight(1f),
                )
            }
        }

        item { SectionTitle("Today") }
        item {
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                MetricRow {
                    MetricCard(
                        title = "Completed",
                        value = state.dashboard.completedToday.toString(),
                        supportingText = "Loan-ready clients",
                        icon = Icons.Outlined.CheckCircle,
                        modifier = Modifier.weight(1f),
                    )
                    MetricCard(
                        title = "Pending",
                        value = state.dashboard.pendingOnboardings.toString(),
                        supportingText = "Need follow-up",
                        icon = Icons.Outlined.PendingActions,
                        highlight = state.dashboard.pendingOnboardings > 0,
                        modifier = Modifier.weight(1f),
                    )
                }
                MetricRow {
                    MetricCard(
                        title = "Drafts",
                        value = state.dashboard.drafts.toString(),
                        supportingText = "Saved on phone",
                        icon = Icons.Outlined.HourglassEmpty,
                        modifier = Modifier.weight(1f),
                    )
                    MetricCard(
                        title = "To upload",
                        value = state.dashboard.pendingSync.toString(),
                        supportingText = if (isOnline) "Uploading" else "Waiting for signal",
                        icon = Icons.Outlined.SyncAlt,
                        highlight = state.dashboard.pendingSync > 0 && !isOnline,
                        modifier = Modifier.weight(1f),
                    )
                }
            }
        }

        item {
            SectionTitle(
                text = "Continue where you left off",
                trailing = if (state.dashboard.clearableDrafts > 0) {
                    { TextButton(onClick = { showClearDraftsDialog = true }) { Text("Clear") } }
                } else {
                    null
                },
            )
        }
        if (state.dashboard.recentDrafts.isEmpty()) {
            item {
                Notice(
                    text = "No drafts in progress. Onboardings you start are saved here, even without signal.",
                    isError = false,
                    muted = true,
                )
            }
        } else {
            items(state.dashboard.recentDrafts, key = { it.localId }) { draft ->
                DraftCard(draft = draft, onClick = { onOpenDraft(draft.localId) })
            }
        }

        item { SectionTitle("Security") }
        item {
            Card(
                shape = RoundedCornerShape(20.dp),
                colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface),
                elevation = CardDefaults.cardElevation(defaultElevation = 1.dp),
            ) {
                Column {
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(18.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(Icons.Outlined.Lock, contentDescription = null, tint = MaterialTheme.colorScheme.primary)
                        Column(modifier = Modifier.weight(1f)) {
                            Text("Fingerprint unlock", style = MaterialTheme.typography.titleSmall)
                            Text(
                                if (biometricAvailable) {
                                    "Unlock with fingerprint or face after 2 minutes away."
                                } else {
                                    "Set up fingerprint or face unlock on this phone first."
                                },
                                style = MaterialTheme.typography.bodySmall,
                                color = MaterialTheme.colorScheme.onSurfaceVariant,
                            )
                        }
                        Switch(
                            checked = state.officer?.biometricEnabled == true,
                            onCheckedChange = onBiometricToggled,
                            enabled = biometricAvailable,
                        )
                    }
                    HorizontalDivider()
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clickable { showLogoutDialog = true }
                            .padding(18.dp),
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(Icons.AutoMirrored.Outlined.Logout, contentDescription = null, tint = MaterialTheme.colorScheme.error)
                        Text("Sign out", style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.error)
                    }
                }
            }
        }
    }
}

@Composable
private fun Header(state: DashboardUiState, isOnline: Boolean) {
    val officer = state.officer
    val firstName = officer?.fullName?.trim()?.substringBefore(' ')?.ifBlank { null } ?: "Officer"
    val greeting = when (LocalTime.now().hour) {
        in 0..11 -> "Good morning"
        in 12..16 -> "Good afternoon"
        else -> "Good evening"
    }
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(14.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Box(
            modifier = Modifier
                .size(52.dp)
                .background(MaterialTheme.colorScheme.primary, CircleShape),
            contentAlignment = Alignment.Center,
        ) {
            Text(
                text = initials(officer?.fullName),
                style = MaterialTheme.typography.titleMedium,
                color = MaterialTheme.colorScheme.onPrimary,
                fontWeight = FontWeight.Bold,
            )
        }
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(greeting, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
            Text(firstName, style = MaterialTheme.typography.headlineSmall, fontWeight = FontWeight.Bold)
            Text(
                listOfNotNull(officer?.role?.let(::humanize), officer?.branchId?.let { "Branch $it" }).joinToString(" · "),
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        StatusPill(
            label = if (isOnline) "Online" else "Offline",
            backgroundColor = if (isOnline) MaterialTheme.colorScheme.secondaryContainer else MaterialTheme.colorScheme.tertiaryContainer,
            contentColor = if (isOnline) MaterialTheme.colorScheme.onSecondaryContainer else MaterialTheme.colorScheme.onTertiaryContainer,
        )
    }
}

@Composable
private fun QuickAction(
    icon: ImageVector,
    label: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Card(
        modifier = modifier.clickable(onClick = onClick),
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.primaryContainer),
    ) {
        Column(
            modifier = Modifier.padding(16.dp),
            verticalArrangement = Arrangement.spacedBy(10.dp),
        ) {
            Icon(icon, contentDescription = null, tint = MaterialTheme.colorScheme.onPrimaryContainer)
            Text(label, style = MaterialTheme.typography.titleSmall, color = MaterialTheme.colorScheme.onPrimaryContainer)
        }
    }
}

@Composable
private fun DraftCard(draft: OnboardingDraftSummary, onClick: () -> Unit) {
    val totalSteps = OnboardingStep.entries.size
    Card(
        modifier = Modifier
            .fillMaxWidth()
            .clickable(onClick = onClick),
        shape = RoundedCornerShape(18.dp),
        colors = CardDefaults.cardColors(
            containerColor = if (draft.status == DraftLifecycleStatus.FAILED) {
                MaterialTheme.colorScheme.errorContainer.copy(alpha = 0.5f)
            } else {
                MaterialTheme.colorScheme.surface
            },
        ),
        elevation = CardDefaults.cardElevation(defaultElevation = 1.dp),
    ) {
        Row(
            modifier = Modifier.padding(16.dp),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Icon(
                if (draft.status == DraftLifecycleStatus.SYNCED || draft.status == DraftLifecycleStatus.COMPLETED) {
                    Icons.Outlined.CloudDone
                } else if (draft.status == DraftLifecycleStatus.FAILED) {
                    Icons.Outlined.CloudOff
                } else {
                    Icons.Outlined.EditNote
                },
                contentDescription = null,
                tint = MaterialTheme.colorScheme.primary,
            )
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    draft.customerName.ifBlank { "Unnamed client" },
                    style = MaterialTheme.typography.titleMedium,
                    fontWeight = FontWeight.SemiBold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                Text(
                    "Step ${draft.activeStep.position} of $totalSteps · ${draft.activeStep.label}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
                draft.syncError?.takeIf { it.isNotBlank() }?.let {
                    Text(it, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.error)
                }
            }
            DraftStatusPill(status = draft.status)
        }
    }
}

@Composable
private fun Notice(text: String, isError: Boolean, muted: Boolean = false) {
    Card(
        shape = RoundedCornerShape(16.dp),
        colors = CardDefaults.cardColors(
            containerColor = when {
                isError -> MaterialTheme.colorScheme.errorContainer
                muted -> MaterialTheme.colorScheme.surfaceVariant.copy(alpha = 0.6f)
                else -> MaterialTheme.colorScheme.secondaryContainer
            },
        ),
    ) {
        Text(
            text = text,
            modifier = Modifier.padding(16.dp),
            style = MaterialTheme.typography.bodyMedium,
            color = when {
                isError -> MaterialTheme.colorScheme.onErrorContainer
                muted -> MaterialTheme.colorScheme.onSurfaceVariant
                else -> MaterialTheme.colorScheme.onSecondaryContainer
            },
        )
    }
}

private fun initials(name: String?): String =
    name.orEmpty()
        .split(' ')
        .filter { it.isNotBlank() }
        .take(2)
        .joinToString("") { it.first().uppercase() }
        .ifBlank { "AO" }
