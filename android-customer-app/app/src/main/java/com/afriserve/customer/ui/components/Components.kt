package com.afriserve.customer.ui.components

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CheckCircle
import androidx.compose.material.icons.outlined.ErrorOutline
import androidx.compose.material.icons.outlined.HighlightOff
import androidx.compose.material.icons.outlined.Schedule
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.afriserve.customer.core.StepState
import com.afriserve.customer.core.TimelineStep
import com.afriserve.customer.core.humanize
import com.afriserve.customer.ui.brand.BrandCard
import com.afriserve.customer.ui.brand.EmptyState
import com.afriserve.customer.ui.brand.Figures
import com.afriserve.customer.ui.brand.SectionHeader
import com.afriserve.customer.ui.brand.SkeletonScreen
import com.afriserve.customer.ui.brand.StatusChip
import com.afriserve.customer.ui.brand.Tone

@Composable
fun SectionCard(
    modifier: Modifier = Modifier,
    containerColor: Color = MaterialTheme.colorScheme.surface,
    content: @Composable ColumnScope.() -> Unit,
) {
    BrandCard(modifier = modifier, containerColor = containerColor, content = content)
}

@Composable
fun SectionTitle(text: String, modifier: Modifier = Modifier) {
    SectionHeader(text, modifier)
}

@Composable
fun InfoRow(label: String, value: String, modifier: Modifier = Modifier, emphasize: Boolean = false) {
    Row(modifier.fillMaxWidth().padding(vertical = 2.dp), horizontalArrangement = Arrangement.SpaceBetween, verticalAlignment = Alignment.CenterVertically) {
        Text(label, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant)
        Spacer(Modifier.width(12.dp))
        Text(
            value,
            style = (if (emphasize) MaterialTheme.typography.titleSmall else MaterialTheme.typography.bodyMedium).merge(Figures),
            fontWeight = if (emphasize) FontWeight.Bold else FontWeight.SemiBold,
            textAlign = TextAlign.End,
        )
    }
}

fun statusTone(status: String): Tone = when (status.lowercase()) {
    "active", "disbursed", "paid", "approved", "awaiting_disbursement", "verified", "closed" -> Tone.Positive
    "overdue", "rejected", "declined", "written_off" -> Tone.Negative
    "cancelled" -> Tone.Neutral
    "restructured" -> Tone.Accent
    else -> Tone.Warning
}

fun statusLabel(status: String): String = when (status.lowercase()) {
    "closed" -> "Fully repaid"
    "pending_approval" -> "Awaiting approval"
    "officer_review", "submitted" -> "With your officer"
    "manager_approval", "recommended" -> "With branch manager"
    "awaiting_disbursement" -> "Approved"
    else -> humanize(status)
}

@Composable
fun StatusPill(status: String, modifier: Modifier = Modifier) {
    StatusChip(statusLabel(status), statusTone(status), modifier)
}

@Composable
fun LoadingState(modifier: Modifier = Modifier) {
    SkeletonScreen(modifier, withHeader = false)
}

@Composable
fun MessageState(
    title: String,
    message: String,
    modifier: Modifier = Modifier,
    icon: ImageVector = Icons.Outlined.ErrorOutline,
    actionLabel: String? = null,
    onAction: (() -> Unit)? = null,
) {
    Box(modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
        EmptyState(title = title, message = message, icon = icon, actionLabel = actionLabel, onAction = onAction)
    }
}

@Composable
fun Timeline(steps: List<TimelineStep>, modifier: Modifier = Modifier) {
    Column(modifier, verticalArrangement = Arrangement.spacedBy(10.dp)) {
        steps.forEach { step ->
            val scheme = MaterialTheme.colorScheme
            val (icon, tint) = when (step.state) {
                StepState.DONE -> Icons.Outlined.CheckCircle to scheme.secondary
                StepState.CURRENT -> Icons.Outlined.Schedule to scheme.tertiary
                StepState.PENDING -> Icons.Outlined.Schedule to scheme.outline
                StepState.FAILED -> Icons.Outlined.HighlightOff to scheme.error
            }
            Row(verticalAlignment = Alignment.Top) {
                Box(
                    Modifier.size(30.dp).clip(CircleShape).background(tint.copy(alpha = if (step.state == StepState.PENDING) 0.08f else 0.14f)),
                    contentAlignment = Alignment.Center,
                ) {
                    Icon(icon, contentDescription = null, tint = tint, modifier = Modifier.size(18.dp))
                }
                Spacer(Modifier.width(12.dp))
                Column(Modifier.padding(top = 4.dp)) {
                    Text(
                        step.title,
                        style = MaterialTheme.typography.bodyMedium,
                        fontWeight = if (step.state == StepState.CURRENT) FontWeight.Bold else FontWeight.Normal,
                        color = if (step.state == StepState.PENDING) scheme.onSurfaceVariant else scheme.onSurface,
                    )
                    step.detail?.takeIf { it.isNotBlank() }?.let {
                        Text(it, style = MaterialTheme.typography.bodySmall, color = scheme.onSurfaceVariant)
                    }
                }
            }
        }
    }
}
