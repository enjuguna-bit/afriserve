package com.afriserve.loanofficer.presentation.screen

import androidx.compose.ui.graphics.Color
import java.time.ZoneId
import com.afriserve.loanofficer.core.ui.brand.Avatar
import com.afriserve.loanofficer.core.ui.brand.BrandButton
import com.afriserve.loanofficer.core.ui.brand.BrandCard
import com.afriserve.loanofficer.core.ui.brand.BrandColors
import com.afriserve.loanofficer.core.ui.brand.BrandHeader
import com.afriserve.loanofficer.core.ui.brand.IconBadge
import com.afriserve.loanofficer.core.ui.brand.MoneyLarge
import com.afriserve.loanofficer.core.ui.brand.Tone
import com.afriserve.loanofficer.core.ui.brand.pullUp
import com.afriserve.loanofficer.core.ui.brand.toneBackground
import com.afriserve.loanofficer.core.ui.brand.toneColor
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.width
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
        contentPadding = PaddingValues(bottom = 32.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        item {
            Header(state = state, isOnline = isOnline)
        }

        item {
            BrandCard(Modifier.padding(horizontal = 20.dp).pullUp(48.dp), elevated = true, spacing = 14.dp) {
                BrandButton(
                    text = "Onboard a new client",
                    onClick = onCreateDraft,
                    enabled = !state.isLoading,
                    icon = Icons.Outlined.PersonAdd,
                )
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                    BrandQuickAction(Icons.Outlined.PersonSearch, "Find client", onFindClient, Modifier.weight(1f))
                    BrandQuickAction(Icons.Outlined.AccountBalanceWallet, "Portfolio", onOpenPortfolio, Modifier.weight(1f))
                    BrandQuickAction(Icons.Outlined.Inbox, "Customer requests", onOpenCustomerRequests, Modifier.weight(1f))
                }
            }
        }

        state.error?.takeIf { it.isNotBlank() }?.let { error ->
            item { Box(Modifier.padding(horizontal = 20.dp)) { Notice(text = error, isError = true) } }
        }
        state.bannerMessage?.takeIf { it.isNotBlank() }?.let { message ->
            item { Box(Modifier.padding(horizontal = 20.dp)) { Notice(text = message, isError = false) } }
        }

        item { SectionTitle("Today", Modifier.padding(horizontal = 20.dp)) }
        item {
            Column(Modifier.padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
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
                modifier = Modifier.padding(horizontal = 20.dp),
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
                Box(Modifier.padding(horizontal = 20.dp)) { Notice(
                    text = "No drafts in progress. Onboardings you start are saved here, even without signal.",
                    isError = false,
                    muted = true,
                ) }
            }
        } else {
            items(state.dashboard.recentDrafts, key = { it.localId }) { draft ->
                Box(Modifier.padding(horizontal = 20.dp)) { DraftCard(draft = draft, onClick = { onOpenDraft(draft.localId) }) }
            }
        }

        item { SectionTitle("Security", Modifier.padding(horizontal = 20.dp)) }
        item {
            BrandCard(Modifier.padding(horizontal = 20.dp), contentPadding = PaddingValues(0.dp), spacing = 0.dp) {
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
                    HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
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
    val greeting = when (LocalTime.now(ZoneId.of("Africa/Nairobi")).hour) {
        in 0..11 -> "Good morning"
        in 12..16 -> "Good afternoon"
        else -> "Good evening"
    }
    BrandHeader(bottomSpace = 68.dp) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Avatar(officer?.fullName ?: "Afriserve Officer", size = 48.dp)
            Spacer(Modifier.width(12.dp))
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(1.dp)) {
                Text(greeting, style = MaterialTheme.typography.bodySmall, color = Color.White.copy(alpha = 0.72f))
                Text(firstName, style = MaterialTheme.typography.titleLarge, color = Color.White)
            }
            Row(
                Modifier.background(Color.White.copy(alpha = 0.12f), RoundedCornerShape(50)).padding(horizontal = 10.dp, vertical = 6.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Box(Modifier.size(8.dp).background(if (isOnline) BrandColors.Mint else BrandColors.Gold, CircleShape))
                Spacer(Modifier.width(6.dp))
                Text(if (isOnline) "Online" else "Offline", style = MaterialTheme.typography.labelMedium, color = Color.White)
            }
        }
        Spacer(Modifier.height(16.dp))
        Text(
            listOfNotNull("LOAN OFFICER WORKSPACE", officer?.role?.let(::humanize)?.uppercase()).distinct().joinToString(" · "),
            style = MaterialTheme.typography.labelSmall,
            color = BrandColors.GoldSoft,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(28.dp)) {
            HeaderFigure(state.dashboard.completedToday.toString(), "completed today")
            HeaderFigure(state.dashboard.pendingOnboardings.toString(), "need follow-up")
            HeaderFigure(state.dashboard.pendingSync.toString(), "to upload")
        }
    }
}

@Composable
private fun HeaderFigure(value: String, label: String) {
    Column {
        Text(value, style = MoneyLarge, color = Color.White)
        Text(label, style = MaterialTheme.typography.bodySmall, color = Color.White.copy(alpha = 0.72f))
    }
}

@Composable
private fun BrandQuickAction(icon: ImageVector, label: String, onClick: () -> Unit, modifier: Modifier = Modifier) {
    com.afriserve.loanofficer.core.ui.brand.QuickAction(icon, label, onClick, modifier)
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
    BrandCard(onClick = onClick, contentPadding = PaddingValues(0.dp), spacing = 0.dp) {
        Row(
            modifier = Modifier.padding(16.dp),
            horizontalArrangement = Arrangement.spacedBy(14.dp),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            IconBadge(
                if (draft.status == DraftLifecycleStatus.SYNCED || draft.status == DraftLifecycleStatus.COMPLETED) {
                    Icons.Outlined.CloudDone
                } else if (draft.status == DraftLifecycleStatus.FAILED) {
                    Icons.Outlined.CloudOff
                } else {
                    Icons.Outlined.EditNote
                },
                tone = when (draft.status) {
                    DraftLifecycleStatus.FAILED -> Tone.Negative
                    DraftLifecycleStatus.SYNCED, DraftLifecycleStatus.COMPLETED -> Tone.Positive
                    else -> Tone.Info
                },
            )
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    draft.customerName.ifBlank { "Unnamed client" },
                    style = MaterialTheme.typography.titleSmall,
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
    val tone = when {
        isError -> Tone.Negative
        muted -> Tone.Neutral
        else -> Tone.Positive
    }
    BrandCard(containerColor = toneBackground(tone)) {
        Text(text = text, style = MaterialTheme.typography.bodyMedium, color = if (muted) MaterialTheme.colorScheme.onSurfaceVariant else toneColor(tone))
    }
}

private fun initials(name: String?): String =
    name.orEmpty()
        .split(' ')
        .filter { it.isNotBlank() }
        .take(2)
        .joinToString("") { it.first().uppercase() }
        .ifBlank { "AO" }
