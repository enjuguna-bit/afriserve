package com.afriserve.customer.ui.auth

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.width
import com.afriserve.customer.ui.brand.BrandButton
import com.afriserve.customer.ui.brand.BrandCard
import com.afriserve.customer.ui.brand.BrandColors
import com.afriserve.customer.ui.brand.BrandHeader
import com.afriserve.customer.ui.brand.BrandMark
import com.afriserve.customer.ui.brand.Tone
import com.afriserve.customer.ui.brand.TrustNote
import com.afriserve.customer.ui.brand.pullUp
import com.afriserve.customer.ui.brand.toneBackground
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.statusBarsPadding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Lock
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.afriserve.customer.core.displayPhone
import com.afriserve.customer.core.normalizeKenyanPhone
import com.afriserve.customer.core.pinProblem
import com.afriserve.customer.data.ApiResult
import com.afriserve.customer.data.AuthState
import com.afriserve.customer.data.CustomerRepository
import com.afriserve.customer.data.Session
import com.afriserve.customer.ui.theme.ForestGreen
import com.afriserve.customer.ui.theme.MidnightBlue
import kotlinx.coroutines.launch

class AuthViewModel(private val repository: CustomerRepository, private val session: Session) : ViewModel() {
    var phone by mutableStateOf(displayPhone(session.savedPhone))
    var code by mutableStateOf("")
    var pin by mutableStateOf("")
    var pinConfirm by mutableStateOf("")
    var busy by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
        private set

    fun clearError() {
        error = null
    }

    fun activate() {
        val normalized = normalizeKenyanPhone(phone)
        error = when {
            normalized == null -> "Enter your phone number, for example 0712 345 678"
            !code.matches(Regex("^\\d{6}$")) -> "Enter the 6-digit code from your loan officer"
            pinProblem(pin) != null -> pinProblem(pin)
            pin != pinConfirm -> "The two PINs do not match"
            else -> null
        }
        if (error != null || normalized == null) return
        submit { repository.activate(normalized, code, pin) }
    }

    fun signIn() {
        val normalized = normalizeKenyanPhone(phone)
        error = when {
            normalized == null -> "Enter your phone number, for example 0712 345 678"
            !pin.matches(Regex("^\\d{4,6}$")) -> "Enter your 4 to 6 digit PIN"
            else -> null
        }
        if (error != null || normalized == null) return
        submit { repository.login(normalized, pin) }
    }

    private fun submit(action: suspend () -> ApiResult<Unit>) {
        busy = true
        viewModelScope.launch {
            when (val result = action()) {
                is ApiResult.Success -> {
                    code = ""
                    pin = ""
                    pinConfirm = ""
                }
                is ApiResult.Failure -> {
                    pin = ""
                    pinConfirm = ""
                    error = result.message
                }
            }
            busy = false
        }
    }

    fun useAnotherNumber() {
        phone = ""
        pin = ""
        error = null
        session.forgetDevice()
        session.showSignIn()
    }

    fun goToActivation() {
        pin = ""
        error = null
        session.showActivation()
    }

    fun goToSignIn() {
        pin = ""
        pinConfirm = ""
        error = null
        session.showSignIn()
    }
}

@Composable
fun AuthScreen(state: AuthState, viewModel: AuthViewModel) {
    val activating = state is AuthState.NeedsActivation
    val lockMessage = (state as? AuthState.Locked)?.message
    Column(
        Modifier
            .fillMaxSize()
            .background(MaterialTheme.colorScheme.background)
            .verticalScroll(rememberScrollState())
            .imePadding(),
    ) {
        BrandHeader(bottomSpace = 72.dp) {
            Spacer(Modifier.height(18.dp))
            Row(verticalAlignment = Alignment.CenterVertically) {
                BrandMark(size = 52.dp)
                Spacer(Modifier.width(12.dp))
                Column {
                    Text("AFRISERVE", style = MaterialTheme.typography.labelLarge, color = Color.White)
                    Text("Customer", style = MaterialTheme.typography.bodySmall, color = BrandColors.GoldSoft)
                }
            }
            Spacer(Modifier.height(22.dp))
            Text(
                if (activating) "Welcome to Afriserve" else "Welcome back",
                color = Color.White,
                style = MaterialTheme.typography.headlineMedium,
            )
            Text(
                if (activating) {
                    "Check your loans, see what you owe and when, and apply for your next loan."
                } else {
                    "Enter your PIN to see your loans."
                },
                color = Color.White.copy(alpha = 0.78f),
                style = MaterialTheme.typography.bodyLarge,
            )
        }

        BrandCard(
            Modifier.padding(horizontal = 16.dp).pullUp(48.dp),
            elevated = true,
            contentPadding = PaddingValues(20.dp),
            spacing = 14.dp,
        ) {
            if (lockMessage != null) {
                Surface(color = toneBackground(Tone.Info), shape = RoundedCornerShape(14.dp)) {
                    Text(lockMessage, Modifier.padding(12.dp), style = MaterialTheme.typography.bodyMedium)
                }
            }
            if (activating) {
                Text("Activate your account", style = MaterialTheme.typography.titleLarge)
                Text(
                    "Ask your loan officer for an activation code. It works once and lasts 24 hours.",
                    style = MaterialTheme.typography.bodyMedium,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }

            OutlinedTextField(
                value = viewModel.phone,
                onValueChange = { viewModel.phone = it.take(16); viewModel.clearError() },
                label = { Text("Phone number") },
                placeholder = { Text("0712 345 678") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Phone, imeAction = ImeAction.Next),
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth(),
            )
            if (activating) {
                OutlinedTextField(
                    value = viewModel.code,
                    onValueChange = { viewModel.code = it.filter(Char::isDigit).take(6); viewModel.clearError() },
                    label = { Text("Activation code") },
                    singleLine = true,
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword, imeAction = ImeAction.Next),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            OutlinedTextField(
                value = viewModel.pin,
                onValueChange = { viewModel.pin = it.filter(Char::isDigit).take(6); viewModel.clearError() },
                label = { Text(if (activating) "Choose a PIN (4–6 digits)" else "PIN") },
                singleLine = true,
                visualTransformation = PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(
                    keyboardType = KeyboardType.NumberPassword,
                    imeAction = if (activating) ImeAction.Next else ImeAction.Done,
                ),
                leadingIcon = { Icon(Icons.Outlined.Lock, contentDescription = null) },
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth(),
            )
            if (activating) {
                OutlinedTextField(
                    value = viewModel.pinConfirm,
                    onValueChange = { viewModel.pinConfirm = it.filter(Char::isDigit).take(6); viewModel.clearError() },
                    label = { Text("Enter the PIN again") },
                    singleLine = true,
                    visualTransformation = PasswordVisualTransformation(),
                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.NumberPassword, imeAction = ImeAction.Done),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.fillMaxWidth(),
                )
            }

            viewModel.error?.let {
                Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium)
            }

            BrandButton(
                text = if (activating) "Activate and sign in" else "Sign in",
                onClick = { if (activating) viewModel.activate() else viewModel.signIn() },
                loading = viewModel.busy,
            )

            if (activating) {
                TextButton(onClick = viewModel::goToSignIn, modifier = Modifier.align(Alignment.CenterHorizontally)) {
                    Text("I already have a PIN")
                }
            } else {
                TextButton(onClick = viewModel::goToActivation, modifier = Modifier.align(Alignment.CenterHorizontally)) {
                    Text("Forgot PIN? Use a new code from your officer")
                }
                TextButton(onClick = viewModel::useAnotherNumber, modifier = Modifier.align(Alignment.CenterHorizontally)) {
                    Text("Use a different phone number")
                }
            }
        }
        Column(
            Modifier.fillMaxWidth().padding(horizontal = 28.dp, vertical = 20.dp),
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(6.dp),
        ) {
            TrustNote("Encrypted connection · PIN never stored on this phone")
            Text(
                "Never share your PIN or activation code. Afriserve staff will never ask for your PIN.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
                textAlign = TextAlign.Center,
            )
        }
    }
}
