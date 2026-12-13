package com.afriserve.stakeholder.data

import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.descriptors.PrimitiveKind
import kotlinx.serialization.descriptors.PrimitiveSerialDescriptor
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.doubleOrNull

/** PostgreSQL returns NUMERIC columns as strings; SQLite as numbers. Accept both. */
object LenientDouble : KSerializer<Double> {
    override val descriptor: SerialDescriptor = PrimitiveSerialDescriptor("LenientDouble", PrimitiveKind.DOUBLE)
    override fun serialize(encoder: Encoder, value: Double) = encoder.encodeDouble(value)
    override fun deserialize(decoder: Decoder): Double {
        val element = (decoder as? JsonDecoder)?.decodeJsonElement() ?: return decoder.decodeDouble()
        if (element is JsonNull) return 0.0
        val primitive = element as? JsonPrimitive ?: return 0.0
        return primitive.doubleOrNull ?: primitive.content.toDoubleOrNull() ?: 0.0
    }
}

object LenientNullableDouble : KSerializer<Double?> {
    override val descriptor: SerialDescriptor = PrimitiveSerialDescriptor("LenientNullableDouble", PrimitiveKind.DOUBLE)
    override fun serialize(encoder: Encoder, value: Double?) {
        if (value == null) encoder.encodeNull() else encoder.encodeDouble(value)
    }
    override fun deserialize(decoder: Decoder): Double? {
        val element = (decoder as? JsonDecoder)?.decodeJsonElement() ?: return decoder.decodeDouble()
        if (element is JsonNull) return null
        val primitive = element as? JsonPrimitive ?: return null
        return primitive.doubleOrNull ?: primitive.content.toDoubleOrNull()
    }
}

@Serializable
data class LoginRequest(val email: String, val password: String)

@Serializable
data class LoginUser(
    val id: Long = 0,
    @SerialName("full_name") val fullName: String = "",
    val email: String = "",
    val role: String = "",
    @SerialName("branch_id") val branchId: Long? = null,
)

@Serializable
data class LoginResponse(
    val token: String? = null,
    val refreshToken: String? = null,
    val user: LoginUser = LoginUser(),
)

@Serializable
data class ErrorResponse(val message: String? = null)

@Serializable
data class MeDto(
    val id: Long = 0,
    @SerialName("full_name") val fullName: String = "",
    val email: String = "",
    val role: String = "",
    @SerialName("role_label") val roleLabel: String? = null,
    @SerialName("branch_name") val branchName: String? = null,
    @SerialName("region_name") val regionName: String? = null,
)

@Serializable
data class BranchDto(
    val id: Long = 0,
    val name: String = "",
    @SerialName("is_active") val isActive: Int? = null,
)

@Serializable
data class BranchListResponse(val data: List<BranchDto> = emptyList())

@Serializable
data class ProductTierDto(
    val label: String = "",
    @Serializable(with = LenientDouble::class) val amount: Double = 0.0,
    val loanCount: Int = 0,
)

@Serializable
data class MonthlyIncomeDto(
    val month: String? = null,
    @SerialName("interest_income") @Serializable(with = LenientDouble::class) val interestIncome: Double = 0.0,
    @SerialName("fee_income") @Serializable(with = LenientDouble::class) val feeIncome: Double = 0.0,
    @SerialName("penalty_income") @Serializable(with = LenientDouble::class) val penaltyIncome: Double = 0.0,
    @SerialName("total_income") @Serializable(with = LenientDouble::class) val totalIncome: Double = 0.0,
    @SerialName("interest_by_product") val interestByProduct: Map<String, ProductTierDto> = emptyMap(),
)

@Serializable
data class CashFlowDto(
    @SerialName("total_inflow") @Serializable(with = LenientDouble::class) val totalInflow: Double = 0.0,
    @SerialName("total_outflow") @Serializable(with = LenientDouble::class) val totalOutflow: Double = 0.0,
    @SerialName("net_cash_flow") @Serializable(with = LenientDouble::class) val netCashFlow: Double = 0.0,
    @SerialName("capital_deposits") @Serializable(with = LenientDouble::class) val capitalDeposits: Double = 0.0,
    @SerialName("capital_withdrawals") @Serializable(with = LenientDouble::class) val capitalWithdrawals: Double = 0.0,
    @SerialName("pending_withdrawals") @Serializable(with = LenientDouble::class) val pendingWithdrawals: Double = 0.0,
    val period: String? = null,
)

@Serializable
data class CapitalPositionDto(
    @Serializable(with = LenientDouble::class) val net: Double = 0.0,
    @SerialName("total_inflow") @Serializable(with = LenientDouble::class) val totalInflow: Double = 0.0,
    @SerialName("total_outflow") @Serializable(with = LenientDouble::class) val totalOutflow: Double = 0.0,
    @SerialName("pending_withdrawals") @Serializable(with = LenientDouble::class) val pendingWithdrawals: Double = 0.0,
    @SerialName("available_after_pending") @Serializable(with = LenientDouble::class) val availableAfterPending: Double = 0.0,
)

@Serializable
data class CapitalTransactionDto(
    val id: Long = 0,
    @SerialName("transaction_type") val type: String = "",
    val status: String = "",
    @Serializable(with = LenientDouble::class) val amount: Double = 0.0,
    val currency: String = "KES",
    @SerialName("branch_id") val branchId: Long? = null,
    @SerialName("branch_name") val branchName: String? = null,
    @SerialName("submitted_by_user_id") val submittedByUserId: Long? = null,
    @SerialName("submitted_by_name") val submittedByName: String? = null,
    @SerialName("submitted_by_role") val submittedByRole: String? = null,
    @SerialName("approved_by_name") val approvedByName: String? = null,
    @SerialName("rejected_by_name") val rejectedByName: String? = null,
    @SerialName("rejection_reason") val rejectionReason: String? = null,
    @SerialName("cashflow_net_at_submission") @Serializable(with = LenientNullableDouble::class) val cashflowNetAtSubmission: Double? = null,
    @SerialName("cashflow_override_note") val cashflowOverrideNote: String? = null,
    val reference: String? = null,
    val note: String? = null,
    @SerialName("created_at") val createdAt: String? = null,
    @SerialName("approved_at") val approvedAt: String? = null,
    @SerialName("rejected_at") val rejectedAt: String? = null,
)

@Serializable
data class CapitalListResponse(val data: List<CapitalTransactionDto> = emptyList())

@Serializable
data class CapitalSubmitBody(
    val amount: Double,
    val currency: String = "KES",
    val branchId: Long? = null,
    val reference: String? = null,
    val note: String? = null,
)

@Serializable
data class WithdrawalResponse(
    val transaction: CapitalTransactionDto = CapitalTransactionDto(),
    @SerialName("cashflow_warning") val cashflowWarning: String? = null,
)

@Serializable
data class ApproveBody(val cashflowOverrideNote: String? = null)

@Serializable
data class RejectBody(val reason: String)
