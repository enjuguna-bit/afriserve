package com.afriserve.stakeholder.data

import android.content.Context
import com.afriserve.stakeholder.core.Capabilities
import com.afriserve.stakeholder.core.capabilitiesFor
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

data class SignedInUser(
    val id: Long,
    val name: String,
    val email: String,
    val role: String,
    val branchId: Long?,
) {
    val capabilities: Capabilities get() = capabilitiesFor(role)
}

sealed interface AuthState {
    data class SignedOut(val message: String? = null) : AuthState
    data class SignedIn(val user: SignedInUser) : AuthState
}

/** Token in memory only; the e-mail is remembered. Locks after time in the background. */
class Session(context: Context) {
    private val prefs = context.getSharedPreferences("stakeholder_session", Context.MODE_PRIVATE)
    private val _state = MutableStateFlow<AuthState>(AuthState.SignedOut())
    val state: StateFlow<AuthState> = _state.asStateFlow()

    @Volatile
    var token: String? = null
        private set

    private var backgroundedAt: Long? = null

    val savedEmail: String get() = prefs.getString(KEY_EMAIL, "").orEmpty()

    fun signedIn(user: SignedInUser, newToken: String) {
        prefs.edit().putString(KEY_EMAIL, user.email).apply()
        token = newToken
        _state.value = AuthState.SignedIn(user)
    }

    fun signOut(message: String? = null) {
        token = null
        _state.value = AuthState.SignedOut(message)
    }

    fun onBackground(now: Long) {
        backgroundedAt = now
    }

    fun onForeground(now: Long) {
        val since = backgroundedAt ?: return
        backgroundedAt = null
        if (_state.value is AuthState.SignedIn && now - since > AUTO_LOCK_MILLIS) {
            signOut("Signed out after 5 minutes away, to protect financial data.")
        }
    }

    companion object {
        private const val KEY_EMAIL = "email"
        const val AUTO_LOCK_MILLIS = 5 * 60 * 1000L
    }
}
