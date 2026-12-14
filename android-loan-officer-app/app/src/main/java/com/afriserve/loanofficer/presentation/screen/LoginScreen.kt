package com.afriserve.loanofficer.presentation.screen

import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.imePadding
import androidx.compose.ui.graphics.Color
import com.afriserve.loanofficer.core.ui.brand.BrandButton
import com.afriserve.loanofficer.core.ui.brand.BrandCard
import com.afriserve.loanofficer.core.ui.brand.BrandColors
import com.afriserve.loanofficer.core.ui.brand.BrandHeader
import com.afriserve.loanofficer.core.ui.brand.BrandMark
import com.afriserve.loanofficer.core.ui.brand.Tone
import com.afriserve.loanofficer.core.ui.brand.TrustNote
import com.afriserve.loanofficer.core.ui.brand.pullUp
import com.afriserve.loanofficer.core.ui.brand.toneBackground
import com.afriserve.loanofficer.core.ui.brand.toneColor
import androidx.compose.animation.AnimatedVisibility
import androidx.compose.animation.core.tween
import androidx.compose.animation.fadeIn
import androidx.compose.animation.slideInVertically
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Visibility
import androidx.compose.material.icons.outlined.VisibilityOff
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.text.input.VisualTransformation
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.afriserve.loanofficer.BuildConfig
import com.afriserve.loanofficer.presentation.component.AfriserveLogo
import com.afriserve.loanofficer.presentation.component.StatusPill
import com.afriserve.loanofficer.presentation.viewmodel.LoginUiState
import kotlinx.coroutines.delay

@Composable
fun LoginScreen(
    state: LoginUiState,
    onEmailChange: (String) -> Unit,
    onPasswordChange: (String) -> Unit,
    onTenantIdChange: (String) -> Unit,
    onLoginClicked: () -> Unit,
) {
    var passwordVisible by remember { mutableStateOf(false) }
    var visible by remember { mutableStateOf(false) }

    LaunchedEffect(Unit) {
        delay(60)
        visible = true
    }

    Column(
        modifier = Modifier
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
                    Text("Loan Officer", style = MaterialTheme.typography.bodySmall, color = BrandColors.GoldSoft)
                }
            }
            Spacer(Modifier.height(22.dp))
            AnimatedVisibility(
                visible = visible,
                enter = fadeIn(tween(350)) + slideInVertically(tween(350)) { 24 },
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    Text("Onboard clients from the field", color = Color.White, style = MaterialTheme.typography.headlineMedium)
                    Text(
                        "Works offline and syncs when you have signal. Use the same account as the Afriserve web system.",
                        color = Color.White.copy(alpha = 0.78f),
                        style = MaterialTheme.typography.bodyLarge,
                    )
                }
            }
        }

        BrandCard(
            Modifier.padding(horizontal = 16.dp).pullUp(48.dp),
            elevated = true,
            contentPadding = PaddingValues(20.dp),
            spacing = 14.dp,
        ) {
            Text("Officer sign-in", style = MaterialTheme.typography.titleLarge)

            OutlinedTextField(
                value = state.email,
                onValueChange = onEmailChange,
                modifier = Modifier.fillMaxWidth(),
                label = { Text("Work email") },
                singleLine = true,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Email),
                shape = RoundedCornerShape(14.dp),
            )

            OutlinedTextField(
                value = state.password,
                onValueChange = onPasswordChange,
                modifier = Modifier.fillMaxWidth(),
                label = { Text("Password") },
                singleLine = true,
                shape = RoundedCornerShape(14.dp),
                visualTransformation = if (passwordVisible) VisualTransformation.None else PasswordVisualTransformation(),
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Password),
                trailingIcon = {
                    IconButton(onClick = { passwordVisible = !passwordVisible }) {
                        Icon(
                            imageVector = if (passwordVisible) Icons.Outlined.VisibilityOff else Icons.Outlined.Visibility,
                            contentDescription = if (passwordVisible) "Hide password" else "Show password",
                        )
                    }
                },
            )

            OutlinedTextField(
                value = state.tenantId,
                onValueChange = onTenantIdChange,
                modifier = Modifier.fillMaxWidth(),
                label = { Text("Organisation ID") },
                singleLine = true,
                shape = RoundedCornerShape(14.dp),
                supportingText = {
                    Text(
                        "Default for this build: ${BuildConfig.DEFAULT_TENANT_ID}",
                        style = MaterialTheme.typography.bodySmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                },
            )

            state.error?.let { error ->
                Surface(shape = RoundedCornerShape(12.dp), color = toneBackground(Tone.Negative)) {
                    Text(
                        text = error,
                        modifier = Modifier.padding(horizontal = 14.dp, vertical = 10.dp),
                        style = MaterialTheme.typography.bodyMedium,
                        color = toneColor(Tone.Negative),
                    )
                }
            }

            BrandButton(
                text = "Open officer workspace",
                onClick = onLoginClicked,
                loading = state.isLoading,
            )
        }

        TrustNote(
            "Encrypted connection · fingerprint lock after 2 minutes away",
            Modifier.padding(horizontal = 28.dp, vertical = 20.dp),
        )
    }
}
