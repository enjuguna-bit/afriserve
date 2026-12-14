package com.afriserve.stakeholder.ui.components

import com.afriserve.stakeholder.ui.brand.BrandCard
import com.afriserve.stakeholder.ui.brand.EmptyState
import com.afriserve.stakeholder.ui.brand.Figures
import com.afriserve.stakeholder.ui.brand.SectionHeader
import com.afriserve.stakeholder.ui.brand.SkeletonScreen
import com.afriserve.stakeholder.ui.brand.StatusChip
import com.afriserve.stakeholder.ui.brand.Tone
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
import com.afriserve.stakeholder.core.humanize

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
        Text(label, style = MaterialTheme.typography.bodyMedium, color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.weight(1f, fill = false))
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
    "approved" -> Tone.Positive
    "rejected" -> Tone.Negative
    "cancelled" -> Tone.Neutral
    "needs_approval" -> Tone.Accent
    else -> Tone.Warning
}

fun statusLabel(status: String): String = when (status.lowercase()) {
    "pending" -> "Pending approval"
    "needs_approval" -> "Needs your approval"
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

sealed interface LoadState<out T> {
    data object Loading : LoadState<Nothing>
    data class Error(val message: String) : LoadState<Nothing>
    data class Ready<T>(val data: T, val refreshing: Boolean = false) : LoadState<T>
}
