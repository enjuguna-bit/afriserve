package com.afriserve.loanofficer.data.network.dto

import com.afriserve.loanofficer.data.network.LenientOptionalStringSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

// Every field is optional: the officer app must keep working when the backend
// adds, omits or nulls a column.

@Serializable
data class PagedMetaDto(
    val total: Int = 0,
    val page: Int = 1,
    val perPage: Int = 0,
)

/** GET /api/loans row (loan columns plus portfolio aggregates). */
@Serializable
data class LoanListItemDto(
    val id: Long,
    @SerialName("client_id")
    val clientId: Long? = null,
    @SerialName("client_name")
    val clientName: String? = null,
    val status: String? = null,
    @SerialName("workflow_stage")
    val workflowStage: String? = null,
    val principal: Double? = null,
    @SerialName("expected_total")
    val expectedTotal: Double? = null,
    @SerialName("repaid_total")
    val repaidTotal: Double? = null,
    val balance: Double? = null,
    @SerialName("term_weeks")
    val termWeeks: Int? = null,
    @SerialName("product_name")
    val productName: String? = null,
    @SerialName("officer_name")
    val officerName: String? = null,
    @SerialName("next_due_date")
    @Serializable(with = LenientOptionalStringSerializer::class)
    val nextDueDate: String? = null,
    @SerialName("overdue_amount")
    val overdueAmount: Double? = null,
    @SerialName("overdue_installments")
    val overdueInstallments: Int? = null,
    @SerialName("paid_installments")
    val paidInstallments: Int? = null,
    @SerialName("total_installments")
    val totalInstallments: Int? = null,
    @SerialName("disbursed_at")
    @Serializable(with = LenientOptionalStringSerializer::class)
    val disbursedAt: String? = null,
    @SerialName("created_at")
    @Serializable(with = LenientOptionalStringSerializer::class)
    val createdAt: String? = null,
)

@Serializable
data class LoanListResponse(
    val data: List<LoanListItemDto> = emptyList(),
    val meta: PagedMetaDto = PagedMetaDto(),
)

/** GET /api/loans/:id — the loan row plus its repayments. */
@Serializable
data class LoanDetailDto(
    val id: Long,
    @SerialName("client_id")
    val clientId: Long? = null,
    @SerialName("client_name")
    val clientName: String? = null,
    val status: String? = null,
    val principal: Double? = null,
    @SerialName("interest_rate")
    val interestRate: Double? = null,
    @SerialName("term_weeks")
    val termWeeks: Int? = null,
    @SerialName("expected_total")
    val expectedTotal: Double? = null,
    @SerialName("repaid_total")
    val repaidTotal: Double? = null,
    val balance: Double? = null,
    @SerialName("registration_fee")
    val registrationFee: Double? = null,
    @SerialName("processing_fee")
    val processingFee: Double? = null,
    val purpose: String? = null,
    @SerialName("disbursed_at")
    @Serializable(with = LenientOptionalStringSerializer::class)
    val disbursedAt: String? = null,
    @SerialName("created_at")
    @Serializable(with = LenientOptionalStringSerializer::class)
    val createdAt: String? = null,
    @SerialName("rejection_reason")
    val rejectionReason: String? = null,
    val repayments: List<RepaymentDto> = emptyList(),
)

@Serializable
data class RepaymentDto(
    val id: Long,
    val amount: Double? = null,
    @SerialName("applied_amount")
    val appliedAmount: Double? = null,
    @SerialName("paid_at")
    @Serializable(with = LenientOptionalStringSerializer::class)
    val paidAt: String? = null,
    @SerialName("payment_channel")
    val paymentChannel: String? = null,
    @SerialName("external_receipt")
    val externalReceipt: String? = null,
    val note: String? = null,
)

/** GET /api/loans/:id/installments row. */
@Serializable
data class InstallmentDto(
    @SerialName("installment_number")
    val installmentNumber: Int? = null,
    @SerialName("due_date")
    @Serializable(with = LenientOptionalStringSerializer::class)
    val dueDate: String? = null,
    @SerialName("amount_due")
    val amountDue: Double? = null,
    @SerialName("amount_paid")
    val amountPaid: Double? = null,
    val status: String? = null,
    @SerialName("paid_at")
    @Serializable(with = LenientOptionalStringSerializer::class)
    val paidAt: String? = null,
)

/** GET /api/loan-products row. */
@Serializable
data class LoanProductDto(
    val id: Long,
    val name: String? = null,
    @SerialName("interest_rate")
    val interestRate: Double? = null,
    @SerialName("min_principal")
    val minPrincipal: Double? = null,
    @SerialName("max_principal")
    val maxPrincipal: Double? = null,
    @SerialName("min_term_weeks")
    val minTermWeeks: Int? = null,
    @SerialName("max_term_weeks")
    val maxTermWeeks: Int? = null,
)

/** POST /api/loans body; the backend applies product pricing and fees. */
@Serializable
data class CreateLoanRequest(
    val clientId: Long,
    val principal: Double,
    val termWeeks: Int,
    val productId: Long? = null,
    val purpose: String? = null,
)
