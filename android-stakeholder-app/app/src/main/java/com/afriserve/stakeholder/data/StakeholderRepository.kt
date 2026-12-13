package com.afriserve.stakeholder.data

import android.content.Context
import java.io.File
import java.io.IOException
import java.time.YearMonth
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import kotlinx.serialization.json.Json
import retrofit2.HttpException

sealed interface ApiResult<out T> {
    data class Success<T>(val data: T) : ApiResult<T>
    data class Failure(val message: String, val code: Int? = null) : ApiResult<Nothing>
}

class StakeholderRepository(
    private val context: Context,
    private val api: StakeholderApi,
    private val session: Session,
    private val json: Json,
) {
    private suspend fun <T> call(block: suspend () -> T): ApiResult<T> = try {
        ApiResult.Success(block())
    } catch (error: HttpException) {
        val body = runCatching { error.response()?.errorBody()?.string() }.getOrNull()
        val serverMessage = body?.let { runCatching { json.decodeFromString(ErrorResponse.serializer(), it).message }.getOrNull() }
        ApiResult.Failure(
            serverMessage?.takeIf { it.isNotBlank() } ?: when (error.code()) {
                401 -> "Your session has ended. Please sign in again."
                403 -> "You do not have access to this for your role or branch."
                in 500..599 -> "The service is having trouble. Please try again shortly."
                else -> "Request failed (${error.code()})."
            },
            error.code(),
        )
    } catch (_: IOException) {
        ApiResult.Failure("No internet connection. Check your network and try again.")
    } catch (error: Exception) {
        ApiResult.Failure(error.message ?: "Something went wrong.")
    }

    suspend fun login(email: String, password: String): ApiResult<SignedInUser> {
        val result = call { api.login(LoginRequest(email.trim(), password)) }
        if (result is ApiResult.Failure) return result
        val response = (result as ApiResult.Success).data
        val token = response.token ?: return ApiResult.Failure("Sign-in failed. Please try again.")
        val user = SignedInUser(
            id = response.user.id,
            name = response.user.fullName,
            email = response.user.email.ifBlank { email.trim() },
            role = response.user.role,
            branchId = response.user.branchId,
        )
        if (!user.capabilities.hasAccess) {
            return ApiResult.Failure("This app is for investors, partners, the CEO, finance, area managers and admins. Your role (${user.role}) uses the web or officer app.")
        }
        session.signedIn(user, token)
        return ApiResult.Success(user)
    }

    suspend fun logout() {
        call { api.logout() }
        session.signOut()
    }

    suspend fun me() = call { api.me() }
    suspend fun branches() = call { api.branches().data.filter { it.isActive != 0 } }
    suspend fun monthlyIncome(month: YearMonth, branchId: Long?) = call { api.monthlyIncome("$month-01", branchId) }
    suspend fun cashFlow(branchId: Long?) = call { api.cashFlow(branchId) }
    suspend fun capitalPosition(branchId: Long?) = call { api.capitalPosition(branchId) }
    suspend fun capitalTransactions(branchId: Long?, status: String?) = call { api.capitalTransactions(branchId, status).data }

    suspend fun submit(type: String, body: CapitalSubmitBody): ApiResult<String?> = call {
        if (type == "withdrawal") api.withdraw(body).cashflowWarning else { api.deposit(body); null }
    }

    suspend fun approve(id: Long, overrideNote: String?) = call { api.approve(id, ApproveBody(overrideNote?.takeIf { it.isNotBlank() })) }
    suspend fun reject(id: Long, reason: String) = call { api.reject(id, RejectBody(reason)) }

    /** Downloads a server-generated report into app-private cache for sharing. */
    suspend fun export(report: String, format: String, month: YearMonth?, branchId: Long?): ApiResult<File> = call {
        withContext(Dispatchers.IO) {
            val body = api.export(report, format, month?.let { "$it-01" }, branchId)
            val dir = File(context.cacheDir, "exports").apply { mkdirs() }
            dir.listFiles()?.forEach { it.delete() }
            val name = "afriserve-$report${month?.let { "-$it" } ?: ""}.$format"
            val file = File(dir, name)
            body.byteStream().use { input -> file.outputStream().use { output -> input.copyTo(output) } }
            file
        }
    }
}
