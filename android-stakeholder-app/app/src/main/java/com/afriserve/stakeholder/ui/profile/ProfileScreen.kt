package com.afriserve.stakeholder.ui.profile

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
    Column(
        Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(20.dp),
        verticalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        Text("Profile", style = MaterialTheme.typography.headlineSmall)
        SectionCard {
            Text(user.name.ifBlank { user.email }, style = MaterialTheme.typography.titleLarge)
            InfoRow("Role", me?.roleLabel ?: roleLabel(user.role))
            InfoRow("E-mail", user.email)
            me?.branchName?.let { InfoRow("Branch", it) }
            me?.regionName?.let { InfoRow("Region", it) }
        }
        SectionTitle("What you can do here")
        SectionCard {
            InfoRow("Income and cash-flow reports", if (caps.reports) "Yes" else "No")
            InfoRow("See capital transactions", if (caps.capitalRead) "Yes" else "No")
            InfoRow("Submit deposits and withdrawals", if (caps.capitalSubmit) "Yes" else "No")
            InfoRow("Approve or reject capital", if (caps.capitalApprove) "Yes" else "No")
        }
        Text(
            "For your security the app signs you out after 5 minutes in the background. Screenshots are blocked.",
            style = MaterialTheme.typography.bodySmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        OutlinedButton(onClick = onSignOut, modifier = Modifier.fillMaxWidth().height(50.dp)) { Text("Sign out") }
        Text("Version ${BuildConfig.VERSION_NAME}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
    }
}
