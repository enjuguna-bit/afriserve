package com.afriserve.loanofficer.data.network

import java.io.IOException
import kotlinx.serialization.SerializationException
import org.json.JSONArray
import org.json.JSONObject
import retrofit2.HttpException

data class ApiFailure(
    val userMessage: String,
    val retryable: Boolean,
    val statusCode: Int? = null,
    val requestId: String? = null,
)

object ApiErrorParser {

    fun normalize(error: Throwable): ApiFailure {
        if (error is HttpException) {
            return normalizeHttpException(error)
        }
        if (error is SerializationException) {
            return ApiFailure(
                userMessage = "Afriserve returned a response the app could not read. Please retry after updating the app.",
                retryable = true,
            )
        }
        if (error is IOException) {
            return ApiFailure(
                userMessage = "Network connection is unstable. The draft will stay queued and sync again when connectivity returns.",
                retryable = true,
            )
        }

        val message = error.message?.trim().takeUnless { it.isNullOrBlank() }
            ?: "Sync failed. Review the draft details and try again."
        return ApiFailure(
            userMessage = message,
            retryable = false,
        )
    }

    private fun normalizeHttpException(error: HttpException): ApiFailure {
        val rawBody = runCatching {
            error.response()?.errorBody()?.string()?.trim().orEmpty()
        }.getOrDefault("")
        val body = runCatching {
            rawBody.takeIf { it.isNotBlank() }?.let(::JSONObject)
        }.getOrNull()
        val requestId = body?.optString("requestId")?.takeIf { !it.isNullOrBlank() }
        val serverMessage = body?.optString("message")?.takeIf { !it.isNullOrBlank() }
        val errorCode = body?.optString("errorCode")?.takeIf { !it.isNullOrBlank() }
        val firstIssue = body?.optJSONArray("issues")?.firstIssueMessage()
        val code = error.code()
        val retryable = code == 408 || code == 429 || code >= 500

        val message = when (code) {
            400 -> {
                if (errorCode == "VALIDATION_ERROR") {
                    firstIssue ?: serverMessage ?: "The submission did not match the backend validation rules."
                } else {
                    serverMessage ?: "The submission could not be accepted. Review the draft details and retry."
                }
            }
            401 -> "Session expired. Sign in again and retry the sync."
            403 -> serverMessage ?: "You do not have permission to sync this customer record."
            404 -> serverMessage ?: "The linked customer record was not found on the backend."
            409 -> serverMessage ?: "Afriserve found a conflicting record. Review duplicates or previously synced data before retrying."
            413 -> serverMessage ?: "One of the captured files is too large to upload."
            422 -> serverMessage ?: "The backend rejected the submission because some values are incomplete or inconsistent."
            429 -> "Afriserve is temporarily rate-limiting requests. The app will retry automatically."
            else -> serverMessage ?: if (retryable) {
                "Afriserve is temporarily unavailable. The app will retry automatically."
            } else {
                "Sync failed with HTTP $code."
            }
        }

        return ApiFailure(
            userMessage = appendRequestId(message, requestId),
            retryable = retryable,
            statusCode = code,
            requestId = requestId,
        )
    }

    private fun appendRequestId(
        message: String,
        requestId: String?,
    ): String =
        if (requestId.isNullOrBlank()) {
            message
        } else {
            "$message Ref: $requestId."
        }

    private fun JSONArray.firstIssueMessage(): String? {
        if (length() == 0) return null
        val issue = optJSONObject(0) ?: return null
        val path = issue.optJSONArray("path")
            ?.let { issuePath ->
                buildString {
                    for (index in 0 until issuePath.length()) {
                        issuePath.opt(index)?.toString()?.takeIf { it.isNotBlank() }?.let { segment ->
                            if (isNotBlank()) append(".")
                            append(segment)
                        }
                    }
                }
            }
            ?.takeIf { it.isNotBlank() }
        val message = issue.optString("message").takeIf { it.isNotBlank() } ?: return null
        return if (path.isNullOrBlank()) message else "$path: $message"
    }
}
