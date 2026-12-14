package com.afriserve.stakeholder.ui.profile

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AddCard
import androidx.compose.material.icons.outlined.Gavel
import androidx.compose.material.icons.outlined.Insights
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material3.ButtonDefaults
import androidx.compose.ui.graphics.vector.ImageVector
import com.afriserve.stakeholder.ui.brand.Avatar
import com.afriserve.stakeholder.ui.brand.BrandCard
import com.afriserve.stakeholder.ui.brand.ListRow
import com.afriserve.stakeholder.ui.brand.RowDivider
import com.afriserve.stakeholder.ui.brand.ScreenHeader
import com.afriserve.stakeholder.ui.brand.StatusChip
import com.afriserve.stakeholder.ui.brand.Tone
import com.afriserve.stakeholder.ui.brand.TrustNote
import com.afriserve.stakeholder.ui.brand.pullUp
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.afriserve.stakeholder.BuildConfig
import com.afriserve.stakeholder.core.roleLabel
import com.afriserve.stakeholder.data.ApiResult
import com.afriserve.stakeholder.data.MeDto
import com.afriserve.stakeholder.data.SignedInUser
import com.afriserve.stakeholder.data.StakeholderRepository
import com.afriserve.stakeholder.ui.components.InfoRow
import com.afriserve.stakeholder.ui.components.SectionCard
import com.afriserve.stakeholder.ui.components.SectionTitle

@Composable
fun ProfileScreen(repository: StakeholderRepository, user: SignedInUser, onSignOut: () -> Unit) {
    var me by remember { mutableStateOf<MeDto?>(null) }
    LaunchedEffect(user.id) {
        (repository.me() as? ApiResult.Success)?.let { me = it.data }
    }
    val caps = user.capabilities
    Column(Modifier.fillMaxSize().verticalScroll(rememberScrollState())) {
        ScreenHeader(
            title = user.name.ifBlank { user.email },
            eyebrow = "Profile",
            subtitle = me?.roleLabel ?: roleLabel(user.role),
            bottomSpace = 56.dp,
            trailing = { Avatar(user.name.ifBlank { user.email }, size = 52.dp) },
        )
        Column(Modifier.padding(horizontal = 20.dp).pullUp(40.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
            BrandCard(elevated = true) {
                InfoRow("E-mail", user.email)
                me?.branchName?.let { InfoRow("Branch", it) }
                me?.regionName?.let { InfoRow("Region", it) }
            }
            SectionTitle("What you can do here")
            BrandCard(contentPadding = PaddingValues(vertical = 4.dp), spacing = 0.dp) {
                PermissionRow(Icons.Outlined.Insights, "Income and cash-flow reports", caps.reports)
                RowDivider()
                PermissionRow(Icons.Outlined.Visibility, "See capital transactions", caps.capitalRead)
                RowDivider()
                PermissionRow(Icons.Outlined.AddCard, "Submit deposits and withdrawals", caps.capitalSubmit)
                RowDivider()
                PermissionRow(Icons.Outlined.Gavel, "Approve or reject capital", caps.capitalApprove)
            }
            TrustNote("Signs out after 5 minutes in the background. Screenshots are blocked.")
            OutlinedButton(
                onClick = onSignOut,
                shape = RoundedCornerShape(16.dp),
                colors = ButtonDefaults.outlinedButtonColors(contentColor = MaterialTheme.colorScheme.error),
                modifier = Modifier.fillMaxWidth().height(52.dp),
            ) { Text("Sign out") }
            Text(
                "Afriserve Stakeholders · version ${BuildConfig.VERSION_NAME}",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                modifier = Modifier.padding(bottom = 24.dp),
            )
        }
    }
}

@Composable
private fun PermissionRow(icon: ImageVector, label: String, allowed: Boolean) {
    ListRow(
        title = label,
        icon = icon,
        iconTone = if (allowed) Tone.Positive else Tone.Neutral,
        trailing = {
            StatusChip(if (allowed) "Yes" else "No", if (allowed) Tone.Positive else Tone.Neutral)
        },
    )
}
