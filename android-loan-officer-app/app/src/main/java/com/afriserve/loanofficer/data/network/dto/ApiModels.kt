package com.afriserve.loanofficer.data.network.dto

import com.afriserve.loanofficer.data.network.LenientOptionalStringSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

// ─── Auth ────────────────────────────────────────────────────────────────────

@Serializable
data class LoginRequest(
    val email: String,
    val password: String,
)

@Serializable
data class RefreshTokenRequest(
    val token: String,
)

@Serializable
data class LogoutResponse(
    val message: String = "",
)

@Serializable
data class ScopeDto(
    val branchId: Int? = null,
    val primaryRegionId: Int? = null,
)

@Serializable
data class ApiOfficer(
    val id: Long,
    @SerialName("full_name")
    val fullName: String,
    val email: String,
    val role: String,
    val roles: List<String> = emptyList(),
    val permissions: List<String> = emptyList(),
    @SerialName("branch_id")
    val branchId: Int? = null,
    @SerialName("primary_region_id")
    val primaryRegionId: Int? = null,
    val scope: ScopeDto? = null,
    @SerialName("assigned_branch_ids")
    val assignedBranchIds: List<Int> = emptyList(),
)

@Serializable
data class LoginResponse(
    val token: String,
    @SerialName("refreshToken")
    val refreshToken: String,
    val user: ApiOfficer,
)

@Serializable
data class RefreshTokenResponse(
    val token: String,
    @SerialName("refreshToken")
    val refreshToken: String? = null,
    val permissions: List<String> = emptyList(),
)

// ─── Client create / update ───────────────────────────────────────────────────

@Serializable
data class CreateClientRequest(
    val fullName: String,
    val phone: String? = null,
    val nationalId: String? = null,
    val kraPin: String? = null,
    val photoUrl: String? = null,
    val idDocumentUrl: String? = null,
    val nextOfKinName: String? = null,
    val nextOfKinPhone: String? = null,
    val nextOfKinRelation: String? = null,
    val businessType: String? = null,
    val businessYears: Int? = null,
    val businessLocation: String? = null,
    val residentialAddress: String? = null,
    val latitude: Double? = null,
    val longitude: Double? = null,
    val locationAccuracyMeters: Double? = null,
    val locationCapturedAt: String? = null,
    val officerId: Long? = null,
    val branchId: Int? = null,
)

/** Minimal client record returned by POST /api/clients. */
@Serializable
data class ClientResponse(
    val id: Long,
    @SerialName("full_name")
    val fullName: String,
    val phone: String,
    @SerialName("kyc_status")
    val kycStatus: String? = null,
    @SerialName("onboarding_status")
    val onboardingStatus: String? = null,
)

@Serializable
data class UpdateClientRequest(
    val fullName: String? = null,
    val phone: String? = null,
    val nationalId: String? = null,
    val kraPin: String? = null,
    val photoUrl: String? = null,
    val idDocumentUrl: String? = null,
    val nextOfKinName: String? = null,
    val nextOfKinPhone: String? = null,
    val nextOfKinRelation: String? = null,
    val businessType: String? = null,
    val businessYears: Int? = null,
    val businessLocation: String? = null,
    val residentialAddress: String? = null,
    val latitude: Double? = null,
    val longitude: Double? = null,
    val locationAccuracyMeters: Double? = null,
    val locationCapturedAt: String? = null,
    val officerId: Long? = null,
)

@Serializable
data class UpdateClientKycRequest(
    val status: String,
    val note: String? = null,
)

// ─── Sub-resources ────────────────────────────────────────────────────────────

@Serializable
data class GuarantorRequest(
    val fullName: String,
    val phone: String? = null,
    val nationalId: String? = null,
    val physicalAddress: String? = null,
    val occupation: String? = null,
    val employerName: String? = null,
    val monthlyIncome: Double? = null,
    /** Required by the backend (must be positive). Caller must validate before calling addGuarantor. */
    val guaranteeAmount: Double,
    val idDocumentUrl: String? = null,
)

@Serializable
data class CollateralRequest(
    val assetType: String,
    val description: String,
    val estimatedValue: Double? = null,
    val ownershipType: String? = null,
    val ownerName: String? = null,
    val ownerNationalId: String? = null,
    val registrationNumber: String? = null,
    val logbookNumber: String? = null,
    val titleNumber: String? = null,
    val locationDetails: String? = null,
    val valuationDate: String? = null,
    val documentUrl: String? = null,
)

@Serializable
data class FeePaymentRequest(
    val amount: Double? = null,
    val paymentReference: String? = null,
    val paidAt: String? = null,
    val note: String? = null,
)

// ─── Onboarding status ────────────────────────────────────────────────────────

@Serializable
data class OnboardingStatusResponse(
    val clientId: Long,
    val onboardingStatus: String,
    val kycStatus: String,
    val feePaymentStatus: String,
    @Serializable(with = LenientOptionalStringSerializer::class)
    val feesPaidAt: String? = null,
    val readyForLoanApplication: Boolean,
    val checklist: OnboardingChecklistDto = OnboardingChecklistDto(),
    val counts: OnboardingCountsDto = OnboardingCountsDto(),
    val location: OnboardingLocationDto = OnboardingLocationDto(),
    val nextStep: String? = null,
)

@Serializable
data class OnboardingChecklistDto(
    val profilePhotoAdded: Boolean = false,
    val locationCaptured: Boolean = false,
    val guarantorAdded: Boolean = false,
    val guarantorDocumentsComplete: Boolean = false,
    val collateralAdded: Boolean = false,
    val collateralDocumentsComplete: Boolean = false,
    val feesPaid: Boolean = false,
    val complete: Boolean = false,
)

@Serializable
data class OnboardingCountsDto(
    val guarantors: Int = 0,
    val guarantorDocuments: Int = 0,
    val collaterals: Int = 0,
    val collateralDocuments: Int = 0,
)

@Serializable
data class OnboardingLocationDto(
    val captured: Boolean = false,
    val accuracyMeters: Double? = null,
    @Serializable(with = LenientOptionalStringSerializer::class)
    val capturedAt: String? = null,
)

// ─── Document upload ──────────────────────────────────────────────────────────

@Serializable
data class DocumentUploadResponse(
    val message: String,
    val clientId: Long,
    val documentType: String,
    val url: String,
)

// ─── Client list / detail (GET /api/clients, GET /api/clients/:id) ────────────

/** Paginated wrapper returned by GET /api/clients. */
@Serializable
data class ClientListResponse(
    val data: List<ClientSummaryDto> = emptyList(),
    val meta: PagedMetaDto = PagedMetaDto(),
)

/** Lightweight row used in list views. */
@Serializable
data class ClientSummaryDto(
    val id: Long,
    @SerialName("full_name")
    val fullName: String? = null,
    val phone: String? = null,
    @SerialName("national_id")
    val nationalId: String? = null,
    @SerialName("kyc_status")
    val kycStatus: String? = null,
    @SerialName("onboarding_status")
    val onboardingStatus: String? = null,
    @SerialName("fee_payment_status")
    val feePaymentStatus: String? = null,
    @SerialName("branch_id")
    val branchId: Int? = null,
    @SerialName("branch_name")
    val branchName: String? = null,
    @SerialName("created_at")
    @Serializable(with = LenientOptionalStringSerializer::class)
    val createdAt: String? = null,
)

/** Fully hydrated client record returned by GET /api/clients/:id. */
@Serializable
data class ClientDetailResponse(
    val id: Long,
    @SerialName("full_name")
    val fullName: String,
    val phone: String,
    @SerialName("national_id")
    val nationalId: String? = null,
    @SerialName("kra_pin")
    val kraPin: String? = null,
    @SerialName("photo_url")
    val photoUrl: String? = null,
    @SerialName("id_document_url")
    val idDocumentUrl: String? = null,
    @SerialName("kyc_status")
    val kycStatus: String? = null,
    @SerialName("onboarding_status")
    val onboardingStatus: String? = null,
    @SerialName("business_type")
    val businessType: String? = null,
    @SerialName("business_years")
    val businessYears: Int? = null,
    @SerialName("business_location")
    val businessLocation: String? = null,
    @SerialName("residential_address")
    val residentialAddress: String? = null,
    @SerialName("next_of_kin_name")
    val nextOfKinName: String? = null,
    @SerialName("next_of_kin_phone")
    val nextOfKinPhone: String? = null,
    @SerialName("next_of_kin_relation")
    val nextOfKinRelation: String? = null,
    val latitude: Double? = null,
    val longitude: Double? = null,
    @SerialName("location_accuracy_meters")
    val locationAccuracyMeters: Double? = null,
    @SerialName("location_captured_at")
    @Serializable(with = LenientOptionalStringSerializer::class)
    val locationCapturedAt: String? = null,
    @SerialName("branch_id")
    val branchId: Int? = null,
    @SerialName("branch_name")
    val branchName: String? = null,
    @SerialName("branch_code")
    val branchCode: String? = null,
    @SerialName("officer_id")
    val officerId: Long? = null,
    @SerialName("assigned_officer_name")
    val assignedOfficerName: String? = null,
    @SerialName("created_at")
    @Serializable(with = LenientOptionalStringSerializer::class)
    val createdAt: String? = null,
    @SerialName("updated_at")
    @Serializable(with = LenientOptionalStringSerializer::class)
    val updatedAt: String? = null,
    val loans: List<ClientLoanSummaryDto> = emptyList(),
)

// ─── Read-back sub-resources ──────────────────────────────────────────────────

/** Guarantor record returned by GET /api/clients/:id/guarantors. */
@Serializable
data class GuarantorResponseDto(
    val id: Long,
    @SerialName("full_name")
    val fullName: String,
    val phone: String? = null,
    @SerialName("national_id")
    val nationalId: String? = null,
    val occupation: String? = null,
    @SerialName("employer_name")
    val employerName: String? = null,
    @SerialName("monthly_income")
    val monthlyIncome: Double? = null,
    @SerialName("guarantee_amount")
    val guaranteeAmount: Double? = null,
    @SerialName("id_document_url")
    val idDocumentUrl: String? = null,
    @SerialName("created_at")
    @Serializable(with = LenientOptionalStringSerializer::class)
    val createdAt: String? = null,
)

/** Collateral record returned by GET /api/clients/:id/collaterals. */
@Serializable
data class CollateralResponseDto(
    val id: Long,
    @SerialName("asset_type")
    val assetType: String,
    val description: String,
    @SerialName("estimated_value")
    val estimatedValue: Double? = null,
    @SerialName("ownership_type")
    val ownershipType: String? = null,
    @SerialName("owner_name")
    val ownerName: String? = null,
    @SerialName("document_url")
    val documentUrl: String? = null,
    @SerialName("created_at")
    @Serializable(with = LenientOptionalStringSerializer::class)
    val createdAt: String? = null,
)

@Serializable
data class ClientLoansResponse(
    val clientId: Long,
    val total: Int = 0,
    val loans: List<ClientLoanSummaryDto> = emptyList(),
)

/** Loan summary returned by GET /api/clients/:id/loans. */
@Serializable
data class ClientLoanSummaryDto(
    val id: Long,
    val status: String,
    val principal: Double? = null,
    @SerialName("interest_rate")
    val interestRate: Double? = null,
    @SerialName("term_months")
    val termMonths: Int? = null,
    @SerialName("term_weeks")
    val termWeeks: Int? = null,
    @SerialName("registration_fee")
    val registrationFee: Double? = null,
    @SerialName("processing_fee")
    val processingFee: Double? = null,
    @SerialName("expected_total")
    val expectedTotal: Double? = null,
    @SerialName("repaid_total")
    val repaidTotal: Double? = null,
    val balance: Double? = null,
    @SerialName("disbursed_at")
    @Serializable(with = LenientOptionalStringSerializer::class)
    val disbursedAt: String? = null,
    @SerialName("branch_id")
    val branchId: Int? = null,
)
