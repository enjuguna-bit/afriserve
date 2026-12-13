package com.afriserve.loanofficer.data.repository

import com.afriserve.loanofficer.data.local.SessionStore
import com.afriserve.loanofficer.data.network.api.AuthApi
import com.afriserve.loanofficer.data.network.dto.ApiOfficer
import com.afriserve.loanofficer.data.network.dto.LoginRequest
import com.afriserve.loanofficer.data.network.dto.RefreshTokenRequest
import com.afriserve.loanofficer.domain.model.OfficerSession
import com.afriserve.loanofficer.domain.repository.AuthRepository
import kotlinx.coroutines.flow.Flow

class AuthRepositoryImpl(
    private val authApi: AuthApi,
    private val sessionStore: SessionStore,
) : AuthRepository {

    override suspend fun login(
        email: String,
        password: String,
        tenantId: String,
    ): OfficerSession {
        val normalizedTenantId = tenantId.trim()
        val response = authApi.login(
            tenantId = normalizedTenantId,
            request = LoginRequest(
                email = email.trim(),
                password = password,
            ),
        )

        val session = response.user.toSession(
            accessToken = response.token,
            refreshToken = response.refreshToken,
            tenantId = normalizedTenantId,
            biometricEnabled = sessionStore.snapshot()?.biometricEnabled == true,
        )
        sessionStore.save(session)
        return session
    }

    override suspend fun logout() {
        runCatching { authApi.logout() }
        sessionStore.clear()
    }

    override suspend fun refreshSession(): OfficerSession? {
        val currentSession = sessionStore.snapshot() ?: return null
        val refreshToken = currentSession.refreshToken.takeIf { it.isNotBlank() } ?: return null

        return runCatching {
            val response = authApi.refresh(RefreshTokenRequest(token = refreshToken))
            val session = currentSession.copy(
                accessToken = response.token,
                refreshToken = response.refreshToken?.takeIf { it.isNotBlank() } ?: currentSession.refreshToken,
                permissions = response.permissions.ifEmpty { currentSession.permissions },
            )
            sessionStore.save(session)
            session
        }.getOrElse {
            sessionStore.clear()
            null
        }
    }

    override fun observeSession(): Flow<OfficerSession?> = sessionStore.currentSession

    private fun ApiOfficer.toSession(
        accessToken: String,
        refreshToken: String,
        tenantId: String,
        biometricEnabled: Boolean = false,
    ) = OfficerSession(
        officerId = id,
        fullName = fullName,
        email = email,
        role = role,
        roles = roles,
        permissions = permissions,
        accessToken = accessToken,
        refreshToken = refreshToken,
        tenantId = tenantId,
        branchId = branchId ?: scope?.branchId,
        primaryRegionId = primaryRegionId ?: scope?.primaryRegionId,
        assignedBranchIds = assignedBranchIds,
        biometricEnabled = biometricEnabled,
    )
}
