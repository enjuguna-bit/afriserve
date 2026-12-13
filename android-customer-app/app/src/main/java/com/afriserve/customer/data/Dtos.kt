package com.afriserve.customer.data

import kotlinx.serialization.Serializable

@Serializable
data class ActivateRequest(val phone: String, val code: String, val pin: String)

@Serializable
data class LoginRequest(val phone: String, val pin: String)

@Serializable
data class ChangePinRequest(val currentPin: String, val newPin: String)

@Serializable
data class LoanRequestBody(
    val productId: Long,
    val principal: Double,
    val termWeeks: Int,
    val purpose: String,
)

@Serializable
data class TokenResponse(
    val token: String? = null,
    val expiresInSeconds: Long = 0,
    val message: String? = null,
)

@Serializable
data class MessageResponse(val message: String? = null)

@Serializable
data class ErrorResponse(val message: String? = null)

@Serializable
data class ProfileDto(
    val id: Long = 0,
    val fullName: String = "",
    val phone: String? = null,
    val nationalIdMasked: String? = null,
    val kycStatus: String = "pending",
    val branchName: String? = null,
    val branchPhone: String? = null,
    val officerName: String? = null,
    val memberSince: String? = null,
)

@Serializable
data class LoanDto(
    val id: Long = 0,
    val status: String = "",
    val productName: String? = null,
    val principal: Double = 0.0,
    val expectedTotal: Double = 0.0,
    val repaidTotal: Double = 0.0,
    val balance: Double = 0.0,
    val termWeeks: Int? = null,
    val interestRate: Double = 0.0,
    val purpose: String? = null,
    val disbursedAt: String? = null,
    val createdAt: String? = null,
    val nextDueDate: String? = null,
    val nextDueAmount: Double = 0.0,
    val overdueAmount: Double = 0.0,
    val paidInstallments: Int = 0,
    val totalInstallments: Int = 0,
)

@Serializable
data class LoanListResponse(val data: List<LoanDto> = emptyList())

@Serializable
data class InstallmentDto(
    val number: Int = 0,
    val dueDate: String? = null,
    val amountDue: Double = 0.0,
    val amountPaid: Double = 0.0,
    val penalty: Double = 0.0,
    val status: String = "",
    val paidAt: String? = null,
)

@Serializable
data class RepaymentDto(
    val id: Long = 0,
    val amount: Double = 0.0,
    val paidAt: String? = null,
    val channel: String? = null,
    val receipt: String? = null,
)

@Serializable
data class LoanDetailResponse(
    val loan: LoanDto = LoanDto(),
    val installments: List<InstallmentDto> = emptyList(),
    val repayments: List<RepaymentDto> = emptyList(),
)

@Serializable
data class ProductDto(
    val id: Long = 0,
    val name: String = "",
    val interestRate: Double = 0.0,
    val registrationFee: Double = 0.0,
    val processingFee: Double = 0.0,
    val minPrincipal: Double = 0.0,
    val maxPrincipal: Double = 0.0,
    val minTermWeeks: Int = 1,
    val maxTermWeeks: Int = 1,
)

@Serializable
data class EligibilityDto(
    val eligible: Boolean = false,
    val reasons: List<String> = emptyList(),
    val lastPrincipal: Double = 0.0,
    val maxPrincipal: Double = 0.0,
    val products: List<ProductDto> = emptyList(),
    val pendingRequestId: Long? = null,
)

@Serializable
data class LoanRequestDto(
    val id: Long = 0,
    val productName: String? = null,
    val requestedPrincipal: Double = 0.0,
    val requestedTermWeeks: Int = 0,
    val purpose: String? = null,
    val status: String = "",
    val stage: String = "",
    val reviewNote: String? = null,
    val reviewedAt: String? = null,
    val loanId: Long? = null,
    val loanStatus: String? = null,
    val loanPrincipal: Double? = null,
    val rejectionReason: String? = null,
    val officerName: String? = null,
    val createdAt: String? = null,
)

@Serializable
data class RequestListResponse(val data: List<LoanRequestDto> = emptyList())
