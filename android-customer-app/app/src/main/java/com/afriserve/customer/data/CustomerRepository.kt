package com.afriserve.customer.data

import java.io.IOException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.serialization.json.Json
import retrofit2.HttpException

sealed interface ApiResult<out T> {
    data class Success<T>(val data: T) : ApiResult<T>
    data class Failure(val message: String, val code: Int? = null) : ApiResult<Nothing>
}

data class HomeData(
    val profile: ProfileDto,
    val loans: List<LoanDto>,
    val eligibility: EligibilityDto,
    val requests: List<LoanRequestDto>,
)

class CustomerRepository(
    private val api: CustomerApi,
    private val session: Session,
    private val json: Json,
) {
    private suspend fun <T> call(block: suspend () -> T): ApiResult<T> = try {
        ApiResult.Success(block())
    } catch (error: HttpException) {
        val body = runCatching { error.response()?.errorBody()?.string() }.getOrNull()
        val message = body
            ?.let { runCatching { json.decodeFromString(ErrorResponse.serializer(), it).message }.getOrNull() }
            ?.takeIf { it.isNotBlank() }
            ?: when (error.code()) {
                401 -> "Please sign in again."
                423 -> "Too many attempts. Please wait and try again."
                in 500..599 -> "Our service is having trouble. Please try again shortly."
                else -> "Something went wrong (${error.code()})."
            }
        ApiResult.Failure(message, error.code())
    } catch (_: IOException) {
        ApiResult.Failure("No internet connection. Check your data or Wi-Fi and try again.")
    } catch (error: Exception) {
        ApiResult.Failure(error.message ?: "Something went wrong.")
    }

    suspend fun activate(phone: String, code: String, pin: String): ApiResult<Unit> {
        val result = call { api.activate(ActivateRequest(phone, code, pin)) }
        return result.toSignIn(phone)
    }

    suspend fun login(phone: String, pin: String): ApiResult<Unit> {
        val result = call { api.login(LoginRequest(phone, pin)) }
        return result.toSignIn(phone)
    }

    private fun ApiResult<TokenResponse>.toSignIn(phone: String): ApiResult<Unit> = when (this) {
        is ApiResult.Success -> {
            val token = data.token
            if (token.isNullOrBlank()) {
                ApiResult.Failure("Sign-in failed. Please try again.")
            } else {
                session.signedIn(phone, token)
                ApiResult.Success(Unit)
            }
        }
        is ApiResult.Failure -> this
    }

    suspend fun logout() {
        call { api.logout() }
        session.lock()
    }

    suspend fun changePin(currentPin: String, newPin: String): ApiResult<Unit> =
        when (val result = call { api.changePin(ChangePinRequest(currentPin, newPin)) }) {
            is ApiResult.Success -> {
                result.data.token?.let(session::replaceToken)
                ApiResult.Success(Unit)
            }
            is ApiResult.Failure -> result
        }

    suspend fun loadHome(): ApiResult<HomeData> = call {
        coroutineScope {
            val profile = async { api.me() }
            val loans = async { api.loans() }
            val eligibility = async { api.eligibility() }
            val requests = async { api.requests() }
            HomeData(profile.await(), loans.await().data, eligibility.await(), requests.await().data)
        }
    }

    suspend fun profile(): ApiResult<ProfileDto> = call { api.me() }

    suspend fun loans(): ApiResult<List<LoanDto>> = call { api.loans().data }

    suspend fun loan(id: Long): ApiResult<LoanDetailResponse> = call { api.loan(id) }

    suspend fun eligibility(): ApiResult<EligibilityDto> = call { api.eligibility() }

    suspend fun requests(): ApiResult<List<LoanRequestDto>> = call { api.requests().data }

    suspend fun submitRequest(body: LoanRequestBody): ApiResult<LoanRequestDto> = call { api.submitRequest(body) }

    suspend fun cancelRequest(id: Long): ApiResult<Unit> = call { api.cancelRequest(id) }.let {
        when (it) {
            is ApiResult.Success -> ApiResult.Success(Unit)
            is ApiResult.Failure -> it
        }
    }
}
