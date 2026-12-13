package com.afriserve.loanofficer.data.network.dto

import kotlinx.serialization.Serializable

/** Customer-app endpoints return camelCase JSON. */
@Serializable
data class AppInviteResponse(
    val code: String = "",
    val expiresAt: String? = null,
    val phone: String? = null,
    val message: String? = null,
)

@Serializable
data class CustomerLoanRequestDto(
    val id: Long = 0,
    val clientId: Long = 0,
    val clientName: String? = null,
    val clientPhone: String? = null,
    val productId: Long? = null,
    val productName: String? = null,
    val requestedPrincipal: Double = 0.0,
    val requestedTermWeeks: Int = 0,
    val maxEligiblePrincipal: Double = 0.0,
    val purpose: String? = null,
    val status: String = "",
    val stage: String = "",
    val reviewNote: String? = null,
    val loanId: Long? = null,
    val loanStatus: String? = null,
    val createdAt: String? = null,
)

@Serializable
data class CustomerLoanRequestListResponse(val data: List<CustomerLoanRequestDto> = emptyList())

@Serializable
data class RecommendCustomerRequestBody(
    val principal: Double? = null,
    val termWeeks: Int? = null,
    val note: String? = null,
)

@Serializable
data class RecommendCustomerRequestResponse(
    val message: String? = null,
    val loanId: Long? = null,
)

@Serializable
data class DeclineCustomerRequestBody(val note: String)

@Serializable
data class LinkLoanGuarantorBody(val guarantorId: Long)

@Serializable
data class LinkLoanCollateralBody(val collateralAssetId: Long)

@Serializable
data class SimpleMessageResponse(val message: String? = null)
