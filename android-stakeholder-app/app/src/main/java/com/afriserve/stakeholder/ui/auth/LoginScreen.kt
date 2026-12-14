package com.afriserve.stakeholder.ui.auth

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.width
import androidx.compose.ui.Alignment
import com.afriserve.stakeholder.ui.brand.BrandButton
import com.afriserve.stakeholder.ui.brand.BrandCard
import com.afriserve.stakeholder.ui.brand.BrandColors
import com.afriserve.stakeholder.ui.brand.BrandHeader
import com.afriserve.stakeholder.ui.brand.BrandMark
import com.afriserve.stakeholder.ui.brand.Tone
import com.afriserve.stakeholder.ui.brand.TrustNote
import com.afriserve.stakeholder.ui.brand.pullUp
import com.afriserve.stakeholder.ui.brand.toneBackground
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
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.unit.dp
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.afriserve.stakeholder.data.ApiResult
import com.afriserve.stakeholder.data.Session
import com.afriserve.stakeholder.data.StakeholderRepository
import com.afriserve.stakeholder.ui.theme.GoldOchre
import com.afriserve.stakeholder.ui.theme.MidnightBlue
import kotlinx.coroutines.launch

class LoginViewModel(private val repository: StakeholderRepository, session: Session) : ViewModel() {
    var email by mutableStateOf(session.savedEmail)
    var password by mutableStateOf("")
    var showPassword by mutableStateOf(false)
    var busy by mutableStateOf(false)
        private set
    var error by mutableStateOf<String?>(null)
        private set

    fun clearError() {
        error = null
    }

    fun signIn() {
        error = when {
            !email.contains('@') -> "Enter your work e-mail"
            password.isBlank() -> "Enter your password"
            else -> null
        }
        if (error != null) return
        busy = true
        viewModelScope.launch {
            when (val result = repository.login(email, password)) {
                is ApiResult.Success -> password = ""
                is ApiResult.Failure -> error = result.message
            }
            busy = false
        }
    }
}

@Composable
fun LoginScreen(viewModel: LoginViewModel, notice: String?) {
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
                    Text("Stakeholders", style = MaterialTheme.typography.bodySmall, color = BrandColors.GoldSoft)
                }
            }
            Spacer(Modifier.height(22.dp))
            Text("Income, cash flow and capital", color = Color.White, style = MaterialTheme.typography.headlineMedium)
            Text(
                "Sign in with the account you use on the Afriserve web app.",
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
            notice?.let {
                Surface(color = toneBackground(Tone.Info), shape = RoundedCornerShape(14.dp)) {
                    Text(it, Modifier.padding(12.dp), style = MaterialTheme.typography.bodyMedium)
                }
            }
            OutlinedTextField(
                value = viewModel.email,
                onValueChange = { viewModel.email = it.trim().take(120); viewModel.clearError() },
                label = { Text("Work e-mail") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email, imeAction = ImeAction.Next),
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = viewModel.password,
                onValueChange = { viewModel.password = it.take(200); viewModel.clearError() },
                label = { Text("Password") },
                singleLine = true,
                visualTransformation = if (viewModel.showPassword) VisualTransformation.None else PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password, imeAction = ImeAction.Done),
                trailingIcon = {
                    IconButton(onClick = { viewModel.showPassword = !viewModel.showPassword }) {
                        Icon(
                            if (viewModel.showPassword) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility,
                            contentDescription = if (viewModel.showPassword) "Hide password" else "Show password",
                        )
                    }
                },
                shape = RoundedCornerShape(14.dp),
                modifier = Modifier.fillMaxWidth(),
            )
            viewModel.error?.let { Text(it, color = MaterialTheme.colorScheme.error, style = MaterialTheme.typography.bodyMedium) }
            BrandButton("Sign in", onClick = viewModel::signIn, loading = viewModel.busy)
            Text(
                "Forgot your password? Ask an administrator to reset it, or use \"Forgot password\" on the web app.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
        TrustNote(
            "Encrypted connection · signs out after 5 minutes away",
            Modifier.padding(horizontal = 28.dp, vertical = 20.dp),
        )
    }
}
