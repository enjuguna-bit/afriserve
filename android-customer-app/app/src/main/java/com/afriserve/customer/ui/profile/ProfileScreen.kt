package com.afriserve.customer.ui.profile

import com.afriserve.customer.ui.brand.ScreenHeader
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.CloudOff
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.afriserve.customer.BuildConfig
import com.afriserve.customer.core.displayPhone
import com.afriserve.customer.core.formatDay
import com.afriserve.customer.core.humanize
import com.afriserve.customer.core.pinProblem
import com.afriserve.customer.data.ApiResult
import com.afriserve.customer.data.CustomerRepository
import com.afriserve.customer.data.ProfileDto
import com.afriserve.customer.data.Session
import com.afriserve.customer.ui.components.InfoRow
import com.afriserve.customer.ui.components.LoadState
import com.afriserve.customer.ui.components.LoadingState
import com.afriserve.customer.ui.components.MessageState
import com.afriserve.customer.ui.components.SectionCard
import com.afriserve.customer.ui.components.StatusPill
import com.afriserve.customer.ui.components.toLoadState
import kotlinx.coroutines.launch

class ProfileViewModel(private val repository: CustomerRepository, private val session: Session) : ViewModel() {
    var state by mutableStateOf<LoadState<ProfileDto>>(LoadState.Loading)
        private set
    var pinMessage by mutableStateOf<String?>(null)
        private set
    var pinBusy by mutableStateOf(false)
        private set

    init {
        load()
    }

    fun load() {
        state = LoadState.Loading
        viewModelScope.launch { state = repository.profile().toLoadState() }
    }

    /** Returns null when the request was sent; otherwise the reason it was not. */
    fun changePin(current: String, new: String, confirm: String, onDone: () -> Unit): String? {
        pinProblem(new)?.let { return it }
        if (new != confirm) return "The two new PINs do not match"
        if (!current.matches(Regex("^\\d{4,6}$"))) return "Enter your current PIN"
        pinBusy = true
        viewModelScope.launch {
            when (val result = repository.changePin(current, new)) {
                is ApiResult.Success -> {
                    pinMessage = "Your PIN has been changed."
                    onDone()
                }
                is ApiResult.Failure -> pinMessage = result.message
            }
            pinBusy = false
        }
        return null
    }

    fun signOut() {
        viewModelScope.launch { repository.logout() }
    }

    fun forgetDevice() {
        viewModelScope.launch {
            repository.logout()
            session.forgetDevice()
        }
    }
}

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun ProfileScreen(viewModel: ProfileViewModel) {
    var showPinDialog by remember { mutableStateOf(false) }
    var confirmForget by remember { mutableStateOf(false) }
    Scaffold(
        topBar = { ScreenHeader("Profile", eyebrow = "Account", subtitle = "Your details, security and support", bottomSpace = 22.dp) },
        containerColor = MaterialTheme.colorScheme.background,
    ) { padding ->
        when (val state = viewModel.state) {
            LoadState.Loading -> LoadingState(Modifier.padding(padding))
            is LoadState.Error -> MessageState("Could not load your profile", state.message, Modifier.padding(padding), icon = Icons.Outlined.CloudOff, actionLabel = "Try again", onAction = viewModel::load)
            is LoadState.Ready -> Column(
                Modifier
                    .padding(padding)
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState())
                    .padding(horizontal = 20.dp, vertical = 8.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                val profile = state.data
                SectionCard {
                    Text(profile.fullName, style = MaterialTheme.typography.titleLarge)
                    InfoRow("Phone", displayPhone(profile.phone))
                    profile.nationalIdMasked?.let { InfoRow("National ID", it) }
                    InfoRow("Identity check", humanize(profile.kycStatus))
                    profile.memberSince?.let { InfoRow("Customer since", formatDay(it)) }
                }
                SectionCard {
                    Text("Your branch", style = MaterialTheme.typography.titleMedium)
                    InfoRow("Branch", profile.branchName ?: "—")
                    profile.branchPhone?.let { InfoRow("Branch phone", it) }
                    InfoRow("Loan officer", profile.officerName ?: "—")
                    Text(
                        "To change your phone number or ID details, visit your branch. Changes are checked by our staff.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                SectionCard {
                    Text("Security", style = MaterialTheme.typography.titleMedium)
                    Text(
                        "The app locks itself after 3 minutes in the background. Screenshots are blocked to protect your details.",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                    viewModel.pinMessage?.let { Text(it, style = MaterialTheme.typography.bodyMedium) }
                    OutlinedButton(onClick = { showPinDialog = true }, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(12.dp)) {
                        Text("Change PIN")
                    }
                    OutlinedButton(onClick = viewModel::signOut, modifier = Modifier.fillMaxWidth(), shape = RoundedCornerShape(12.dp)) {
                        Text("Sign out")
                    }
                    TextButton(onClick = { confirmForget = true }, modifier = Modifier.fillMaxWidth()) {
                        Text("Remove my account from this phone", color = MaterialTheme.colorScheme.error)
                    }
                }
                Text(
                    "AfriServe ${BuildConfig.VERSION_NAME}",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                    modifier = Modifier.padding(bottom = 16.dp),
                )
            }
        }
    }

    if (showPinDialog) {
        ChangePinDialog(viewModel, onDismiss = { showPinDialog = false })
    }
    if (confirmForget) {
        AlertDialog(
            onDismissRequest = { confirmForget = false },
            title = { Text("Remove account from this phone?") },
            text = { Text("You will need a new activation code from your loan officer, or your phone number and PIN, to sign in again.") },
            confirmButton = { TextButton(onClick = { confirmForget = false; viewModel.forgetDevice() }) { Text("Remove") } },
            dismissButton = { TextButton(onClick = { confirmForget = false }) { Text("Keep") } },
        )
    }
}

@Composable
private fun ChangePinDialog(viewModel: ProfileViewModel, onDismiss: () -> Unit) {
    var current by remember { mutableStateOf("") }
    var new by remember { mutableStateOf("") }
    var confirm by remember { mutableStateOf("") }
    var problem by remember { mutableStateOf<String?>(null) }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Change PIN") },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                listOf(
                    Triple("Current PIN", current) { value: String -> current = value },
                    Triple("New PIN", new) { value: String -> new = value },
                    Triple("New PIN again", confirm) { value: String -> confirm = value },
                ).forEach { (label, value, update) ->
                    OutlinedTextField(
                        value = value,
                        onValueChange = { update(it.filter(Char::isDigit).take(6)); problem = null },
                        label = { Text(label) },
                        singleLine = true,
                        visualTransformation = PasswordVisualTransformation(),
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword),
                    )
                }
                problem?.let { Text(it, color = MaterialTheme.colorScheme.error) }
            }
        },
        confirmButton = {
            TextButton(enabled = !viewModel.pinBusy, onClick = {
                problem = viewModel.changePin(current, new, confirm, onDone = onDismiss)
            }) { Text("Save") }
        },
        dismissButton = { TextButton(onClick = onDismiss) { Text("Cancel") } },
    )
}
