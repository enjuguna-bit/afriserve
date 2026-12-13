package com.afriserve.customer.ui.components

import com.afriserve.customer.data.ApiResult

sealed interface LoadState<out T> {
    data object Loading : LoadState<Nothing>
    data class Error(val message: String) : LoadState<Nothing>
    data class Ready<T>(val data: T, val refreshing: Boolean = false) : LoadState<T>
}

fun <T> ApiResult<T>.toLoadState(): LoadState<T> = when (this) {
    is ApiResult.Success -> LoadState.Ready(data)
    is ApiResult.Failure -> LoadState.Error(message)
}
