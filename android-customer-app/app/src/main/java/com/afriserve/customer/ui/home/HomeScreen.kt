package com.afriserve.customer.ui.home

import android.content.Intent
import android.net.Uri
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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AddCircleOutline
import androidx.compose.material.icons.outlined.CallMade
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.EventAvailable
import androidx.compose.material.icons.outlined.HeadsetMic
import androidx.compose.material.icons.outlined.Payments
import androidx.compose.material.icons.outlined.ReceiptLong
import androidx.compose.material.icons.outlined.Verified
import androidx.compose.material.icons.outlined.WarningAmber
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.material3.pulltorefresh.PullToRefreshBox
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.background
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
import com.afriserve.customer.ui.brand.Avatar
import com.afriserve.customer.ui.brand.BrandButton
import com.afriserve.customer.ui.brand.BrandCard
import com.afriserve.customer.ui.brand.BrandColors
import com.afriserve.customer.ui.brand.BrandHeader
import com.afriserve.customer.ui.brand.IconBadge
import com.afriserve.customer.ui.brand.ListRow
import com.afriserve.customer.ui.brand.MoneyHero
import com.afriserve.customer.ui.brand.MoneyMedium
import com.afriserve.customer.ui.brand.QuickAction
import com.afriserve.customer.ui.brand.RowDivider
import com.afriserve.customer.ui.brand.SectionHeader
import com.afriserve.customer.ui.brand.SkeletonScreen
import com.afriserve.customer.ui.brand.StatusChip
import com.afriserve.customer.ui.brand.Tone
import com.afriserve.customer.ui.brand.TrustNote
import com.afriserve.customer.ui.brand.pullUp
import com.afriserve.customer.ui.brand.toneColor
import com.afriserve.customer.ui.components.LoadState
import com.afriserve.customer.ui.components.MessageState
import com.afriserve.customer.ui.components.StatusPill
import com.afriserve.customer.ui.components.Timeline
import com.afriserve.customer.ui.components.statusLabel
import com.afriserve.customer.ui.components.statusTone
import com.afriserve.customer.ui.components.toLoadState
import java.time.LocalTime
import java.time.ZoneId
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
    onOpenLoans: () -> Unit = {},
) {
    LaunchedEffect(refreshKey) { if (refreshKey > 0) viewModel.load() }
    when (val state = viewModel.state) {
        LoadState.Loading -> SkeletonScreen()
        is LoadState.Error -> Column(Modifier.fillMaxSize()) {
            BrandHeader { Text("Afriserve", style = MaterialTheme.typography.headlineSmall, color = Color.White) }
            MessageState(
                title = "Could not load your account",
                message = state.message,
                icon = Icons.Outlined.CloudOff,
                actionLabel = "Try again",
                onAction = viewModel::load,
            )
        }
        is LoadState.Ready -> PullToRefreshBox(
            isRefreshing = state.refreshing,
            onRefresh = viewModel::load,
            modifier = Modifier.fillMaxSize(),
        ) {
            HomeContent(state.data, onOpenLoan, onApply, onOpenRequests, onOpenLoans)
        }
    }
}

private fun greeting(): String = when (LocalTime.now(ZoneId.of("Africa/Nairobi")).hour) {
    in 5..11 -> "Good morning"
    in 12..16 -> "Good afternoon"
    else -> "Good evening"
}

@Composable
private fun HomeContent(
    data: HomeData,
    onOpenLoan: (Long) -> Unit,
    onApply: () -> Unit,
    onOpenRequests: () -> Unit,
    onOpenLoans: () -> Unit,
) {
    val context = LocalContext.current
    val runningLoan = data.loans.firstOrNull { it.status in RUNNING_LOAN_STATUSES }
    val activeRequest = data.requests.firstOrNull { isRequestInProgress(it.stage) }
    val latestFinished = data.requests.firstOrNull()?.takeIf { !isRequestInProgress(it.stage) && it.stage in setOf("declined", "rejected") }
    val eligibility = data.eligibility
    val branchPhone = data.profile.branchPhone?.takeIf { it.isNotBlank() }

    LazyColumn(
        contentPadding = PaddingValues(bottom = 28.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
        modifier = Modifier.fillMaxSize(),
    ) {
        item {
            BrandHeader(bottomSpace = 64.dp) {
                Row(verticalAlignment = Alignment.CenterVertically) {
                    Avatar(data.profile.fullName)
                    Spacer(Modifier.width(12.dp))
                    Column(Modifier.weight(1f)) {
                        Text(greeting(), style = MaterialTheme.typography.bodySmall, color = Color.White.copy(alpha = 0.72f))
                        Text(firstName(data.profile.fullName).ifBlank { "Welcome" }, style = MaterialTheme.typography.titleLarge, color = Color.White)
                    }
                    data.profile.branchName?.let {
                        Text(
                            it,
                            style = MaterialTheme.typography.labelMedium,
                            color = BrandColors.GoldSoft,
                            modifier = Modifier.clip(RoundedCornerShape(50)).background(Color.White.copy(alpha = 0.10f)).padding(horizontal = 10.dp, vertical = 5.dp),
                        )
                    }
                }
                Spacer(Modifier.height(18.dp))
                if (runningLoan != null) {
                    LoanHero(runningLoan)
                } else if (eligibility.eligible) {
                    Text("You can borrow up to", style = MaterialTheme.typography.bodyMedium, color = Color.White.copy(alpha = 0.75f))
                    Text(formatKes(eligibility.maxPrincipal), style = MoneyHero, color = Color.White)
                    Text("Pre-qualified because you repaid in full", style = MaterialTheme.typography.bodySmall, color = BrandColors.GoldSoft)
                } else {
                    Text("Your Afriserve account", style = MaterialTheme.typography.bodyMedium, color = Color.White.copy(alpha = 0.75f))
                    Text(
                        "${data.loans.count { it.status == "closed" }} loan${if (data.loans.count { it.status == "closed" } == 1) "" else "s"} repaid",
                        style = MoneyHero,
                        color = Color.White,
                    )
                }
            }
        }

        item {
            Column(Modifier.padding(horizontal = 20.dp).pullUp(44.dp), verticalArrangement = Arrangement.spacedBy(14.dp)) {
                if (runningLoan != null) NextPaymentCard(runningLoan) { onOpenLoan(runningLoan.id) }
                BrandCard(elevated = runningLoan == null, contentPadding = PaddingValues(horizontal = 8.dp, vertical = 12.dp)) {
                    Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                        QuickAction(Icons.Outlined.AddCircleOutline, "Apply", onApply, Modifier.weight(1f))
                        QuickAction(Icons.Outlined.Payments, "My loans", onOpenLoans, Modifier.weight(1f))
                        QuickAction(Icons.Outlined.Description, "Applications", onOpenRequests, Modifier.weight(1f))
                        QuickAction(
                            Icons.Outlined.HeadsetMic,
                            "Call branch",
                            {
                                if (branchPhone != null) {
                                    context.startActivity(Intent(Intent.ACTION_DIAL, Uri.parse("tel:$branchPhone")))
                                } else {
                                    onOpenRequests()
                                }
                            },
                            Modifier.weight(1f),
                        )
                    }
                }
            }
        }

        if (activeRequest != null) {
            item {
                Column(Modifier.padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    SectionHeader("Application in progress", actionLabel = "View", onAction = onOpenRequests)
                    BrandCard(onClick = onOpenRequests) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Column(Modifier.weight(1f)) {
                                Text(formatKes(activeRequest.loanPrincipal ?: activeRequest.requestedPrincipal), style = MoneyMedium)
                                Text(requestHeadline(activeRequest.stage), style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
                            }
                            StatusPill(activeRequest.stage)
                        }
                        Timeline(requestTimeline(activeRequest.stage, activeRequest.officerName))
                    }
                }
            }
        } else if (latestFinished != null) {
            item {
                BrandCard(Modifier.padding(horizontal = 20.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        IconBadge(Icons.Outlined.WarningAmber, tone = Tone.Negative)
                        Spacer(Modifier.width(12.dp))
                        Text(requestHeadline(latestFinished.stage), style = MaterialTheme.typography.titleSmall)
                    }
                    Text(
                        (latestFinished.reviewNote ?: latestFinished.rejectionReason)
                            ?.let { "Reason: $it" }
                            ?: "Talk to your loan officer to find out more.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
            }
        }

        if (eligibility.eligible && activeRequest == null) {
            item { OfferCard(eligibility.maxPrincipal, onApply) }
        } else if (!eligibility.eligible && eligibility.reasons.isNotEmpty() && eligibility.pendingRequestId == null && runningLoan == null) {
            item {
                BrandCard(Modifier.padding(horizontal = 20.dp)) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        IconBadge(Icons.Outlined.Verified, tone = Tone.Info)
                        Spacer(Modifier.width(12.dp))
                        Text("How to qualify for a repeat loan", style = MaterialTheme.typography.titleSmall)
                    }
                    eligibility.reasons.take(2).forEach {
                        Text(it, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                    }
                }
            }
        }

        if (data.loans.isNotEmpty()) {
            item {
                Column(Modifier.padding(horizontal = 20.dp), verticalArrangement = Arrangement.spacedBy(10.dp)) {
                    SectionHeader("Your loans", actionLabel = "See all", onAction = onOpenLoans)
                    BrandCard(contentPadding = PaddingValues(vertical = 4.dp), spacing = 0.dp) {
                        data.loans.take(3).forEachIndexed { index, loan ->
                            if (index > 0) RowDivider()
                            ListRow(
                                title = formatKes(loan.principal),
                                subtitle = listOfNotNull(loan.productName, formatDay(loan.disbursedAt ?: loan.createdAt)).joinToString(" · "),
                                icon = if (loan.status == "closed") Icons.Outlined.ReceiptLong else Icons.Outlined.CallMade,
                                iconTone = statusTone(loan.status),
                                trailingTitle = if (loan.status in RUNNING_LOAN_STATUSES) formatKes(loan.balance) else null,
                                trailingSubtitle = statusLabel(loan.status),
                                onClick = { onOpenLoan(loan.id) },
                            )
                        }
                    }
                }
            }
        }

        item {
            Column(Modifier.padding(horizontal = 24.dp, vertical = 6.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
                TrustNote("Your account is protected by your PIN and an encrypted connection.")
                Text(
                    "Afriserve staff will never ask for your PIN.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(start = 20.dp),
                )
            }
        }
    }
}

@Composable
private fun LoanHero(loan: LoanDto) {
    val progress = if (loan.expectedTotal > 0) (loan.repaidTotal / loan.expectedTotal).toFloat().coerceIn(0f, 1f) else 0f
    Row(verticalAlignment = Alignment.CenterVertically) {
        Text("Outstanding balance", style = MaterialTheme.typography.bodyMedium, color = Color.White.copy(alpha = 0.75f), modifier = Modifier.weight(1f))
        StatusChip(statusLabel(loan.status), if (loan.overdueAmount > 0) Tone.Negative else Tone.Positive, Modifier.background(Color.White, RoundedCornerShape(50)))
    }
    Text(formatKes(loan.balance), style = MoneyHero, color = Color.White)
    Spacer(Modifier.height(6.dp))
    LinearProgressIndicator(
        progress = { progress },
        modifier = Modifier.fillMaxWidth().height(6.dp).clip(RoundedCornerShape(3.dp)),
        color = BrandColors.Mint,
        trackColor = Color.White.copy(alpha = 0.16f),
        drawStopIndicator = {},
    )
    Text(
        "${(progress * 100).toInt()}% repaid · ${formatKes(loan.repaidTotal)} of ${formatKes(loan.expectedTotal)}",
        style = MaterialTheme.typography.bodySmall,
        color = Color.White.copy(alpha = 0.8f),
    )
}

@Composable
private fun NextPaymentCard(loan: LoanDto, onOpen: () -> Unit) {
    val overdue = loan.overdueAmount > 0
    BrandCard(onClick = onOpen, elevated = true) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            IconBadge(if (overdue) Icons.Outlined.WarningAmber else Icons.Outlined.EventAvailable, tone = if (overdue) Tone.Negative else Tone.Info)
            Spacer(Modifier.width(12.dp))
            Column(Modifier.weight(1f)) {
                Text(if (overdue) "Payment overdue" else "Next payment", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text(
                    formatKes(if (overdue) loan.overdueAmount else loan.nextDueAmount),
                    style = MoneyMedium,
                    color = if (overdue) toneColor(Tone.Negative) else MaterialTheme.colorScheme.onSurface,
                )
            }
            Column(horizontalAlignment = Alignment.End) {
                Text("Due", style = MaterialTheme.typography.labelMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
                Text(if (overdue) "Now" else formatDay(loan.nextDueDate), style = MaterialTheme.typography.titleSmall)
            }
        }
        if (overdue) {
            Text(
                "Please pay as soon as you can to keep your record clean and stay eligible for repeat loans.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun OfferCard(maxPrincipal: Double, onApply: () -> Unit) {
    Box(
        Modifier
            .padding(horizontal = 20.dp)
            .fillMaxWidth()
            .clip(RoundedCornerShape(20.dp))
            .background(Brush.linearGradient(listOf(Color(0xFF3F2D0C), Color(0xFF6B4E1A), BrandColors.Gold))),
    ) {
        Column(Modifier.padding(20.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                Icon(Icons.Outlined.Verified, contentDescription = null, tint = BrandColors.GoldSoft, modifier = Modifier.size(18.dp))
                Spacer(Modifier.width(6.dp))
                Text("PRE-QUALIFIED OFFER", style = MaterialTheme.typography.labelSmall, color = BrandColors.GoldSoft)
            }
            Text("Repeat loan up to ${formatKes(maxPrincipal)}", style = MaterialTheme.typography.titleLarge, color = Color.White)
            Text(
                "Reviewed by your loan officer, then released by your branch manager.",
                style = MaterialTheme.typography.bodySmall,
                color = Color.White.copy(alpha = 0.8f),
            )
            Spacer(Modifier.height(4.dp))
            BrandButton("Apply now", onApply, secondary = true)
        }
    }
}
