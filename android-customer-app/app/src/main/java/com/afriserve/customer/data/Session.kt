package com.afriserve.customer.data

import android.content.Context
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

sealed interface AuthState {
    /** No phone on this device yet: the customer activates with the code from their officer. */
    data object NeedsActivation : AuthState

    /** Phone known; the customer enters their PIN. */
    data class Locked(val phone: String, val message: String? = null) : AuthState

    data class SignedIn(val phone: String) : AuthState
}

/**
 * The access token lives in memory only: every app start, and every return after
 * [AUTO_LOCK_MILLIS] in the background, asks for the PIN again. Only the phone
 * number is remembered on the device.
 */
class Session(context: Context) {
    private val prefs = context.getSharedPreferences("customer_session", Context.MODE_PRIVATE)
    private val _state = MutableStateFlow(initialState())
    val state: StateFlow<AuthState> = _state.asStateFlow()

    @Volatile
    var token: String? = null
        private set

    private var backgroundedAt: Long? = null

    private fun initialState(): AuthState {
        val phone = prefs.getString(KEY_PHONE, null)
        return if (phone.isNullOrBlank()) AuthState.NeedsActivation else AuthState.Locked(phone)
    }

    val savedPhone: String?
        get() = prefs.getString(KEY_PHONE, null)

    fun signedIn(phone: String, newToken: String) {
        prefs.edit().putString(KEY_PHONE, phone).apply()
        token = newToken
        _state.value = AuthState.SignedIn(phone)
    }

    fun replaceToken(newToken: String) {
        token = newToken
    }

    fun lock(message: String? = null) {
        token = null
        val phone = savedPhone
        _state.value = if (phone.isNullOrBlank()) AuthState.NeedsActivation else AuthState.Locked(phone, message)
    }

    fun forgetDevice() {
        token = null
        prefs.edit().remove(KEY_PHONE).apply()
        _state.value = AuthState.NeedsActivation
    }

    /** Sign in with an existing PIN (also after reinstalling, when no phone is saved). */
    fun showSignIn() {
        token = null
        _state.value = AuthState.Locked(savedPhone.orEmpty())
    }

    fun showActivation() {
        token = null
        _state.value = AuthState.NeedsActivation
    }

    fun onBackground(now: Long) {
        backgroundedAt = now
    }

    fun onForeground(now: Long) {
        val since = backgroundedAt ?: return
        backgroundedAt = null
        if (_state.value is AuthState.SignedIn && now - since > AUTO_LOCK_MILLIS) {
            lock("Locked for your security. Enter your PIN to continue.")
        }
    }

    companion object {
        private const val KEY_PHONE = "phone"
        const val AUTO_LOCK_MILLIS = 3 * 60 * 1000L
    }
}
