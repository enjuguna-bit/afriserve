package com.afriserve.loanofficer.data.repository

import android.content.Context
import android.net.Uri
import android.provider.OpenableColumns
import android.webkit.MimeTypeMap
import androidx.work.BackoffPolicy
import androidx.work.Constraints
import androidx.work.ExistingWorkPolicy
import androidx.work.NetworkType
import androidx.work.OneTimeWorkRequestBuilder
import androidx.work.WorkManager
import com.afriserve.loanofficer.core.security.PiiCipher
import com.afriserve.loanofficer.core.util.InputMasking
import com.afriserve.loanofficer.data.local.SessionStore
import com.afriserve.loanofficer.data.local.dao.OnboardingDraftDao
import com.afriserve.loanofficer.data.local.dao.SyncQueueDao
import com.afriserve.loanofficer.data.local.entity.OnboardingDraftEntity
import com.afriserve.loanofficer.data.local.entity.SyncQueueEntity
import com.afriserve.loanofficer.data.network.ApiErrorParser
import com.afriserve.loanofficer.data.network.api.ClientsApi
import com.afriserve.loanofficer.data.network.api.UploadApi
import com.afriserve.loanofficer.data.network.dto.ClientDetailResponse
import com.afriserve.loanofficer.data.network.dto.CollateralRequest
import com.afriserve.loanofficer.data.network.dto.CreateClientRequest
import com.afriserve.loanofficer.data.network.dto.FeePaymentRequest
import com.afriserve.loanofficer.data.network.dto.GuarantorRequest
import com.afriserve.loanofficer.data.network.dto.OnboardingStatusResponse
import com.afriserve.loanofficer.data.network.dto.UpdateClientKycRequest
import com.afriserve.loanofficer.data.network.dto.UpdateClientRequest
import com.afriserve.loanofficer.domain.model.CaptureStatus
import com.afriserve.loanofficer.domain.model.DashboardSnapshot
import com.afriserve.loanofficer.domain.model.DraftLifecycleStatus
import com.afriserve.loanofficer.domain.model.KycReviewStatus
import com.afriserve.loanofficer.domain.model.OfficerSession
import com.afriserve.loanofficer.domain.model.OnboardingChecklistSnapshot
import com.afriserve.loanofficer.domain.model.OnboardingCountsSnapshot
import com.afriserve.loanofficer.domain.model.OnboardingDraft
import com.afriserve.loanofficer.domain.model.OnboardingDraftSummary
import com.afriserve.loanofficer.domain.model.OnboardingLocationSnapshot
import com.afriserve.loanofficer.domain.model.OnboardingStep
import com.afriserve.loanofficer.domain.model.OnboardingStatusSnapshot
import com.afriserve.loanofficer.domain.model.SyncReport
import com.afriserve.loanofficer.domain.model.hasStrictKycEvidence
import com.afriserve.loanofficer.domain.model.startedCollaterals
import com.afriserve.loanofficer.domain.model.startedGuarantors
import com.afriserve.loanofficer.domain.model.resolveLocalKycReviewStatus
import com.afriserve.loanofficer.domain.validation.OnboardingValidation
import com.afriserve.loanofficer.domain.repository.OnboardingRepository
import com.afriserve.loanofficer.data.sync.OnboardingSyncWorker
import java.io.FileNotFoundException
import java.io.File
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.concurrent.TimeUnit
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.combine
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.serialization.SerializationException
import kotlinx.serialization.json.Json
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.MediaType.Companion.toMediaTypeOrNull
import okhttp3.MultipartBody
import okhttp3.RequestBody.Companion.toRequestBody

class OnboardingRepositoryImpl(
    private val appContext: Context,
    private val draftDao: OnboardingDraftDao,
    private val syncQueueDao: SyncQueueDao,
    private val clientsApi: ClientsApi,
    private val uploadApi: UploadApi,
    private val cipher: PiiCipher,
    private val json: Json,
    private val sessionStore: SessionStore,
) : OnboardingRepository {

    /**
     * Guards syncPendingDrafts so that a manual "Sync now" tap and a WorkManager background
     * execution can never run concurrently. Without this, two coroutines processing the same
     * draft simultaneously could call createClient twice, creating duplicate records.
     */
    private val syncMutex = Mutex()

    override fun observeDashboard(): Flow<DashboardSnapshot> =
        combine(
            draftDao.observeAll(),
            syncQueueDao.observeQueuedCount(),
        ) { entities, queuedCount ->
            val summaries = entities.map(::toSummary)
            DashboardSnapshot(
                pendingOnboardings = entities.count {
                    parseStatus(it.status) in setOf(
                        DraftLifecycleStatus.PENDING_SYNC,
                        DraftLifecycleStatus.SYNCING,
                        DraftLifecycleStatus.FAILED,
                    )
                },
                drafts = entities.count { parseStatus(it.status) == DraftLifecycleStatus.DRAFT },
                completedToday = entities.count { entity ->
                    entity.completedAtMillis?.let(::isToday) == true
                },
                pendingSync = queuedCount,
                clearableDrafts = entities.count {
                    parseStatus(it.status) !in setOf(
                        DraftLifecycleStatus.PENDING_SYNC,
                        DraftLifecycleStatus.SYNCING,
                    )
                },
                recentDrafts = summaries
                    .filter { it.status != DraftLifecycleStatus.COMPLETED }
                    .take(6),
            )
        }

    override fun observeDraftSummaries(): Flow<List<OnboardingDraftSummary>> =
        draftDao.observeAll().map { entities -> entities.map(::toSummary) }

    override fun observeDraft(localId: String): Flow<OnboardingDraft?> =
        draftDao.observeById(localId).map { entity -> entity?.let(::toDraft) }

    override suspend fun createDraft(session: OfficerSession): OnboardingDraft {
        val draft = OnboardingDraft(
            assignedOfficerId = session.officerId,
            assignedBranchId = session.branchId ?: session.assignedBranchIds.firstOrNull(),
        )
        saveDraft(draft)
        return draft
    }

    override suspend fun saveDraft(draft: OnboardingDraft) {
        val timestampedDraft = draft.withPersistTimestamp()
        val existing = draftDao.getById(timestampedDraft.localId)
        if (existing != null && existing.updatedAtMillis > timestampedDraft.updatedAtMillis) {
            return
        }
        draftDao.upsert(toEntity(timestampedDraft))
    }

    override suspend fun refreshDraftFromServer(localId: String): OnboardingDraft? = syncMutex.withLock {
        val entity = draftDao.getById(localId) ?: return@withLock null
        val draft = toDraft(entity)
        if (draft.remoteClientId == null) {
            return@withLock draft
        }

        val refreshed = refreshRemoteDraftState(draft).copy(
            updatedAtMillis = draft.updatedAtMillis,
        )
        draftDao.upsert(toEntity(refreshed))
        return@withLock refreshed
    }

    override suspend fun queueDraftForSync(localId: String) {
        val current = draftDao.getById(localId) ?: return
        val draft = toDraft(current).copy(
            status = DraftLifecycleStatus.PENDING_SYNC,
            updatedAtMillis = System.currentTimeMillis(),
            syncError = null,
        )
        draftDao.upsert(toEntity(draft))
        syncQueueDao.upsert(
            SyncQueueEntity(
                draftId = localId,
                attempts = 0,
                queuedAtMillis = System.currentTimeMillis(),
                lastError = null,
            ),
        )
        enqueueImmediateSync()
    }

    override suspend fun deleteDraft(localId: String) {
        syncQueueDao.delete(localId)
        draftDao.deleteById(localId)
    }

    override suspend fun clearLocalDrafts(): Int {
        draftDao.getClearableDraftIds().forEach { draftId ->
            syncQueueDao.delete(draftId)
        }
        return draftDao.deleteClearable()
    }

    override suspend fun syncPendingDrafts(): SyncReport = syncMutex.withLock {
        val syncedDrafts = mutableListOf<String>()
        val failedDrafts = mutableListOf<String>()
        val retryScheduledDrafts = mutableListOf<String>()

        syncQueueDao.getAll().forEach { queueItem ->
            val entity = draftDao.getById(queueItem.draftId)
            if (entity == null) {
                syncQueueDao.delete(queueItem.draftId)
                return@forEach
            }

            val draft = toDraft(entity).copy(
                status = DraftLifecycleStatus.SYNCING,
                updatedAtMillis = System.currentTimeMillis(),
                syncError = null,
            )
            draftDao.upsert(toEntity(draft))

            runCatching { syncDraft(draft) }
                .onSuccess { synced ->
                    draftDao.upsert(toEntity(synced.copy(updatedAtMillis = System.currentTimeMillis())))
                    syncQueueDao.delete(queueItem.draftId)
                    syncedDrafts += queueItem.draftId
                }
                .onFailure { error ->
                    val failure = ApiErrorParser.normalize(error)
                    val latestDraft = draftDao.getById(queueItem.draftId)
                        ?.let(::toDraft)
                        ?: draft
                    draftDao.upsert(
                        toEntity(
                            latestDraft.copy(
                                status = DraftLifecycleStatus.FAILED,
                                updatedAtMillis = System.currentTimeMillis(),
                                syncError = failure.userMessage,
                            ),
                        ),
                    )
                    if (failure.retryable) {
                        syncQueueDao.upsert(
                            queueItem.copy(
                                attempts = queueItem.attempts + 1,
                                lastError = failure.userMessage,
                            ),
                        )
                        retryScheduledDrafts += queueItem.draftId
                    } else {
                        syncQueueDao.delete(queueItem.draftId)
                    }
                    failedDrafts += queueItem.draftId
                }
        }

        SyncReport(
            syncedDraftIds = syncedDrafts,
            failedDraftIds = failedDrafts,
            retryScheduledDraftIds = retryScheduledDrafts,
        )
    }

    private suspend fun syncDraft(draft: OnboardingDraft): OnboardingDraft {
        var workingDraft = hydrateDraftAssignments(draft)
        validateDraftBeforeSync(workingDraft)

        // ── Step 1: Create or skip client creation ────────────────────────────
        val isNewRemoteClient = workingDraft.remoteClientId == null
        val clientId = workingDraft.remoteClientId ?: clientsApi.createClient(
            CreateClientRequest(
                fullName = workingDraft.identity.fullName.trim(),
                phone = normalizedPhoneOrNull(workingDraft.identity.phone),
                nationalId = blankToNull(workingDraft.identity.nationalId),
                kraPin = blankToNull(workingDraft.identity.kraPin),
                photoUrl = workingDraft.identity.photoRemoteUrl,
                idDocumentUrl = workingDraft.identity.idDocumentRemoteUrl,
                nextOfKinName = blankToNull(workingDraft.identity.nextOfKinName),
                nextOfKinPhone = normalizedPhoneOrNull(workingDraft.identity.nextOfKinPhone),
                nextOfKinRelation = blankToNull(workingDraft.identity.nextOfKinRelation),
                businessType = blankToNull(workingDraft.financials.businessType),
                businessYears = workingDraft.financials.businessYears,
                businessLocation = blankToNull(workingDraft.financials.businessLocation),
                residentialAddress = blankToNull(workingDraft.identity.residentialAddress),
                latitude = workingDraft.identity.latitude,
                longitude = workingDraft.identity.longitude,
                locationAccuracyMeters = workingDraft.identity.locationAccuracyMeters,
                locationCapturedAt = workingDraft.identity.locationCapturedAtIso,
                officerId = workingDraft.assignedOfficerId,
                branchId = workingDraft.assignedBranchId,
            ),
        ).id

        workingDraft = workingDraft.copy(remoteClientId = clientId)
        workingDraft = persistSyncCheckpoint(workingDraft)

        val serverClientBeforeUploads = clientsApi.getClient(clientId)
        workingDraft = reconcileServerClientProfile(workingDraft, serverClientBeforeUploads)
        workingDraft = persistSyncCheckpoint(workingDraft)

        // ── Step 2: Upload documents captured locally ─────────────────────────
        val capturedPhotoUri = workingDraft.identity.capturedPhotoUri
        val photoUploaded = capturedPhotoUri != null && workingDraft.identity.photoRemoteUrl.isNullOrBlank()
        if (photoUploaded) {
            val uploadedUrl = uploadDocument(
                clientId = clientId,
                documentType = "photo",
                localUri = capturedPhotoUri!!,
            )
            workingDraft = workingDraft.copy(
                identity = workingDraft.identity.copy(photoRemoteUrl = uploadedUrl),
            )
        }

        val capturedIdDocumentUri = workingDraft.identity.capturedIdDocumentUri
        val idDocUploaded = capturedIdDocumentUri != null && workingDraft.identity.idDocumentRemoteUrl.isNullOrBlank()
        if (idDocUploaded) {
            val uploadedUrl = uploadDocument(
                clientId = clientId,
                documentType = "id_document",
                localUri = capturedIdDocumentUri!!,
            )
            workingDraft = workingDraft.copy(
                identity = workingDraft.identity.copy(idDocumentRemoteUrl = uploadedUrl),
            )
        }

        // ── Step 3: Update only when needed ───────────────────────────────────
        val needsUpdate = !isNewRemoteClient || photoUploaded || idDocUploaded
        if (needsUpdate) {
            clientsApi.updateClient(
                clientId = clientId,
                request = UpdateClientRequest(
                    fullName = if (isNewRemoteClient) null else workingDraft.identity.fullName.trim().takeIf { it.isNotBlank() },
                    phone = if (isNewRemoteClient) null else normalizedPhoneOrNull(workingDraft.identity.phone),
                    nationalId = if (isNewRemoteClient) null else blankToNull(workingDraft.identity.nationalId),
                    kraPin = if (isNewRemoteClient) null else blankToNull(workingDraft.identity.kraPin),
                    photoUrl = workingDraft.identity.photoRemoteUrl,
                    idDocumentUrl = workingDraft.identity.idDocumentRemoteUrl,
                    nextOfKinName = if (isNewRemoteClient) null else blankToNull(workingDraft.identity.nextOfKinName),
                    nextOfKinPhone = if (isNewRemoteClient) null else normalizedPhoneOrNull(workingDraft.identity.nextOfKinPhone),
                    nextOfKinRelation = if (isNewRemoteClient) null else blankToNull(workingDraft.identity.nextOfKinRelation),
                    businessType = if (isNewRemoteClient) null else blankToNull(workingDraft.financials.businessType),
                    businessYears = if (isNewRemoteClient) null else workingDraft.financials.businessYears,
                    businessLocation = if (isNewRemoteClient) null else blankToNull(workingDraft.financials.businessLocation),
                    residentialAddress = if (isNewRemoteClient) null else blankToNull(workingDraft.identity.residentialAddress),
                    latitude = if (isNewRemoteClient) null else workingDraft.identity.latitude,
                    longitude = if (isNewRemoteClient) null else workingDraft.identity.longitude,
                    locationAccuracyMeters = if (isNewRemoteClient) null else workingDraft.identity.locationAccuracyMeters,
                    locationCapturedAt = if (isNewRemoteClient) null else workingDraft.identity.locationCapturedAtIso,
                    officerId = workingDraft.assignedOfficerId,
                ),
            )
        }

        val syncedClient = clientsApi.getClient(clientId)
        workingDraft = reconcileServerClientProfile(workingDraft, syncedClient)
        workingDraft = persistSyncCheckpoint(workingDraft)

        if (workingDraft.identity.capturedPhotoUri != null && workingDraft.identity.photoRemoteUrl.isNullOrBlank()) {
            throw IllegalStateException(
                "Customer photo capture is still missing on Afriserve after sync. Retry once more and, if it persists, start a fresh draft after signing in again.",
            )
        }
        if (workingDraft.identity.capturedIdDocumentUri != null && workingDraft.identity.idDocumentRemoteUrl.isNullOrBlank()) {
            throw IllegalStateException(
                "Customer ID capture is still missing on Afriserve after sync. Retry once more and, if it persists, start a fresh draft after signing in again.",
            )
        }

        if (!workingDraft.kyc.kycSynced && shouldPushKyc(workingDraft)) {
            clientsApi.updateKyc(
                clientId = clientId,
                request = UpdateClientKycRequest(
                    status = resolveKycStatus(workingDraft),
                    note = buildKycNote(workingDraft),
                ),
            )
            workingDraft = workingDraft.copy(
                kyc = workingDraft.kyc.copy(kycSynced = true),
            )
            workingDraft = persistSyncCheckpoint(workingDraft)
        }

        val syncedAt = System.currentTimeMillis()
        val syncedGuarantors = workingDraft.startedGuarantors().map { guarantor ->
            if (guarantor.syncedAtMillis != null) {
                guarantor
            } else {
                // guaranteeAmount is required and must be positive by the backend validator.
                // Surface a clear error rather than sending 0 or null, which would be rejected.
                val guaranteeAmount = guarantor.guaranteeAmount
                if (guaranteeAmount == null || guaranteeAmount <= 0.0) {
                    throw IllegalStateException(
                        "Guarantor '${guarantor.fullName.ifBlank { "unnamed" }}' is missing a guarantee " +
                            "amount. Enter a positive value in the Guarantor section before syncing.",
                    )
                }

                val documentUrl = when {
                    guarantor.idDocumentRemoteUrl != null -> guarantor.idDocumentRemoteUrl
                    guarantor.idDocumentLocalUri != null -> uploadDocument(
                        clientId = clientId,
                        documentType = "guarantor_id_document",
                        localUri = guarantor.idDocumentLocalUri,
                    )
                    else -> null
                }

                clientsApi.addGuarantor(
                    clientId = clientId,
                    request = GuarantorRequest(
                        fullName = guarantor.fullName.trim(),
                        phone = normalizedPhoneOrNull(guarantor.phone),
                        nationalId = blankToNull(guarantor.nationalId),
                        physicalAddress = blankToNull(guarantor.physicalAddress),
                        occupation = blankToNull(guarantor.occupation),
                        employerName = blankToNull(guarantor.employerName),
                        monthlyIncome = guarantor.monthlyIncome,
                        guaranteeAmount = guaranteeAmount,
                        idDocumentUrl = documentUrl,
                    ),
                )

                guarantor.copy(
                    idDocumentRemoteUrl = documentUrl,
                    syncedAtMillis = syncedAt,
                )
            }
        }

        val syncedCollaterals = workingDraft.startedCollaterals().map { collateral ->
            if (collateral.syncedAtMillis != null) {
                collateral
            } else {
                val documentUrl = when {
                    collateral.documentRemoteUrl != null -> collateral.documentRemoteUrl
                    collateral.documentLocalUri != null -> uploadDocument(
                        clientId = clientId,
                        documentType = "collateral_document",
                        localUri = collateral.documentLocalUri,
                    )
                    else -> null
                }

                clientsApi.addCollateral(
                    clientId = clientId,
                    request = CollateralRequest(
                        assetType = normalizeCollateralAssetType(collateral.assetType),
                        description = collateral.description.trim(),
                        estimatedValue = collateral.estimatedValue,
                        ownershipType = normalizeCollateralOwnershipType(collateral.ownershipType),
                        ownerName = blankToNull(collateral.ownerName),
                        ownerNationalId = blankToNull(collateral.ownerNationalId),
                        registrationNumber = blankToNull(collateral.registrationNumber),
                        logbookNumber = blankToNull(collateral.logbookNumber),
                        titleNumber = blankToNull(collateral.titleNumber),
                        locationDetails = blankToNull(collateral.locationDetails),
                        valuationDate = collateral.valuationDateIso,
                        documentUrl = documentUrl,
                    ),
                )

                collateral.copy(
                    documentRemoteUrl = documentUrl,
                    syncedAtMillis = syncedAt,
                )
            }
        }

        workingDraft = workingDraft.copy(
            guarantors = syncedGuarantors,
            collaterals = syncedCollaterals,
        )
        workingDraft = persistSyncCheckpoint(workingDraft)

        val feeAmount = workingDraft.financials.feePaymentAmount
        if (
            feeAmount != null &&
            feeAmount > 0.0 &&
            workingDraft.financials.feePaymentReference.isNotBlank() &&
            workingDraft.financials.feeSubmittedAtIso == null
        ) {
            val paidAt = workingDraft.financials.feePaidAtIso ?: Instant.now().toString()
            clientsApi.recordFee(
                clientId = clientId,
                request = FeePaymentRequest(
                    amount = feeAmount,
                    paymentReference = blankToNull(workingDraft.financials.feePaymentReference),
                    paidAt = paidAt,
                    note = "Captured by mobile onboarding",
                ),
            )

            workingDraft = workingDraft.copy(
                financials = workingDraft.financials.copy(
                    feeSubmittedAtIso = paidAt,
                ),
            )
            workingDraft = persistSyncCheckpoint(workingDraft)
        }

        val status = clientsApi.getOnboardingStatus(clientId)
        return applyServerOnboardingStatus(
            draft = workingDraft,
            status = status,
            incompleteStatus = DraftLifecycleStatus.SYNCED,
        )
    }

    private suspend fun uploadDocument(
        clientId: Long,
        documentType: String,
        localUri: String,
    ): String {
        val uri = Uri.parse(localUri)
        val bytes = try {
            appContext.contentResolver.openInputStream(uri)?.use { input -> input.readBytes() }
        } catch (error: SecurityException) {
            throw IllegalStateException(inaccessibleDocumentMessage(documentType), error)
        } catch (error: FileNotFoundException) {
            throw IllegalStateException(inaccessibleDocumentMessage(documentType), error)
        } ?: error("Unable to open file for upload: $localUri")
        val fileName = resolveUploadFileName(uri, documentType)
        val mimeType = resolveUploadMimeType(uri, fileName)
        val filePart = MultipartBody.Part.createFormData(
            name = "file",
            filename = fileName,
            body = bytes.toRequestBody(mimeType.toMediaTypeOrNull()),
        )

        return uploadApi.uploadClientDocument(
            clientId = clientId.toString().toRequestBody(TEXT_PLAIN),
            documentType = documentType.toRequestBody(TEXT_PLAIN),
            file = filePart,
        ).url.trim().ifBlank {
            error("Afriserve did not return a file URL for the uploaded $documentType.")
        }
    }

    private fun hydrateDraftAssignments(draft: OnboardingDraft): OnboardingDraft {
        val session = sessionStore.currentSession.value
        val resolvedOfficerId = draft.assignedOfficerId ?: session?.officerId
        val resolvedBranchId = draft.assignedBranchId
            ?: session?.branchId
            ?: session?.assignedBranchIds?.firstOrNull()

        return if (
            resolvedOfficerId != draft.assignedOfficerId ||
            resolvedBranchId != draft.assignedBranchId
        ) {
            draft.copy(
                assignedOfficerId = resolvedOfficerId,
                assignedBranchId = resolvedBranchId,
            )
        } else {
            draft
        }
    }

    private fun resolveUploadFileName(
        uri: Uri,
        documentType: String,
    ): String {
        if (uri.scheme.equals("content", ignoreCase = true)) {
            appContext.contentResolver.query(
                uri,
                arrayOf(OpenableColumns.DISPLAY_NAME),
                null,
                null,
                null,
            )?.use { cursor ->
                val nameIndex = cursor.getColumnIndex(OpenableColumns.DISPLAY_NAME)
                if (nameIndex >= 0 && cursor.moveToFirst()) {
                    cursor.getString(nameIndex)?.takeIf { it.isNotBlank() }?.let { return it }
                }
            }
        }

        return when (uri.scheme?.lowercase()) {
            "file" -> uri.path?.let(::File)?.name
            else -> uri.lastPathSegment?.substringAfterLast('/')
        }?.takeIf { it.isNotBlank() } ?: "$documentType.bin"
    }

    private fun resolveUploadMimeType(
        uri: Uri,
        fileName: String,
    ): String =
        appContext.contentResolver.getType(uri)
            ?: fileName.substringAfterLast('.', missingDelimiterValue = "")
                .takeIf { it.isNotBlank() }
                ?.lowercase()
                ?.let(MimeTypeMap.getSingleton()::getMimeTypeFromExtension)
            ?: "application/octet-stream"

    private fun inaccessibleDocumentMessage(documentType: String): String =
        when (documentType) {
            "photo" -> "The saved customer photo is no longer accessible on this device. Capture the photo again and retry sync."
            "id_document" -> "The saved customer ID document is no longer accessible on this device. Reattach or recapture the ID document and retry sync."
            "guarantor_id_document" -> "The saved guarantor ID document is no longer accessible on this device. Reattach the guarantor ID document and retry sync."
            "collateral_document" -> "The saved collateral document is no longer accessible on this device. Reattach the collateral document and retry sync."
            else -> "One of the saved attachments is no longer accessible on this device. Reattach it and retry sync."
        }

    private fun OnboardingDraft.withPersistTimestamp(): OnboardingDraft =
        if (updatedAtMillis > 0L) {
            this
        } else {
            copy(updatedAtMillis = System.currentTimeMillis())
        }

    private fun shouldPushKyc(draft: OnboardingDraft): Boolean =
        draft.kyc.documentOcrStatus != CaptureStatus.NOT_STARTED ||
            draft.kyc.livenessStatus != CaptureStatus.NOT_STARTED ||
            draft.kyc.signatureStatus != CaptureStatus.NOT_STARTED ||
            draft.kyc.reviewStatus != KycReviewStatus.PENDING ||
            draft.kyc.reviewNote.isNotBlank()

    private suspend fun refreshRemoteDraftState(draft: OnboardingDraft): OnboardingDraft {
        val clientId = draft.remoteClientId ?: return draft
        val remoteClient = clientsApi.getClient(clientId)
        val status = clientsApi.getOnboardingStatus(clientId)
        val incompleteStatus = when (draft.status) {
            DraftLifecycleStatus.PENDING_SYNC,
            DraftLifecycleStatus.SYNCING,
            -> draft.status
            else -> DraftLifecycleStatus.SYNCED
        }

        return applyServerOnboardingStatus(
            draft = reconcileServerClientProfile(draft, remoteClient),
            status = status,
            incompleteStatus = incompleteStatus,
        )
    }

    private suspend fun persistSyncCheckpoint(draft: OnboardingDraft): OnboardingDraft {
        val checkpoint = draft.copy(
            status = DraftLifecycleStatus.SYNCING,
            updatedAtMillis = System.currentTimeMillis(),
            syncError = null,
        )
        draftDao.upsert(toEntity(checkpoint))
        return checkpoint
    }

    private fun validateDraftBeforeSync(draft: OnboardingDraft) {
        val issues = OnboardingValidation.validateForSync(
            draft = draft,
            isNewRemoteClient = draft.remoteClientId == null,
        )
        if (issues.isNotEmpty()) {
            throw IllegalStateException(issues.first())
        }
    }

    private fun resolveKycStatus(draft: OnboardingDraft): String {
        return draft.resolveLocalKycReviewStatus().apiValue
    }

    private fun buildKycNote(draft: OnboardingDraft): String =
        listOfNotNull(
            draft.kyc.ocrExtractedIdNumber.takeIf { it.isNotBlank() }?.let { "OCR ID: $it" },
            draft.kyc.faceMatchScore?.let { "Face match: ${(it * 100).toInt()}%" },
            draft.kyc.livenessStatus.takeIf { it == CaptureStatus.VERIFIED }?.let { "Liveness verified" },
            draft.kyc.documentOcrStatus.takeIf { it == CaptureStatus.VERIFIED }?.let { "ID scan verified" },
            draft.kyc.signatureStatus.takeIf { it == CaptureStatus.VERIFIED }?.let { "Signature captured" },
            draft.kyc.reviewNote.takeIf { it.isNotBlank() },
            draft.approval.officerNotes.takeIf { it.isNotBlank() },
        ).joinToString(" | ").take(500)

    private fun toEntity(draft: OnboardingDraft): OnboardingDraftEntity =
        OnboardingDraftEntity(
            localId = draft.localId,
            remoteClientId = draft.remoteClientId,
            status = draft.status.name,
            activeStep = draft.activeStep.name,
            updatedAtMillis = draft.updatedAtMillis,
            completedAtMillis = draft.completedAtMillis,
            encryptedCustomerName = cipher.encrypt(draft.identity.fullName),
            maskedPhone = maskPhone(draft.identity.phone),
            encryptedPayload = cipher.encrypt(json.encodeToString(OnboardingDraft.serializer(), draft)),
            syncError = draft.syncError,
        )

    private fun toDraft(entity: OnboardingDraftEntity): OnboardingDraft =
        runCatching {
            json.decodeFromString(
                OnboardingDraft.serializer(),
                cipher.decrypt(entity.encryptedPayload),
            )
        }.getOrElse {
            fallbackDraft(entity)
        }

    private fun toSummary(entity: OnboardingDraftEntity): OnboardingDraftSummary {
        val customerName = runCatching { cipher.decrypt(entity.encryptedCustomerName) }
            .getOrDefault("New applicant")

        return OnboardingDraftSummary(
            localId = entity.localId,
            remoteClientId = entity.remoteClientId,
            customerName = customerName.ifBlank { "New applicant" },
            maskedPhone = entity.maskedPhone,
            status = parseStatus(entity.status),
            activeStep = parseStep(entity.activeStep),
            updatedAtMillis = entity.updatedAtMillis,
            syncError = entity.syncError,
        )
    }

    private fun fallbackDraft(entity: OnboardingDraftEntity): OnboardingDraft =
        OnboardingDraft(
            localId = entity.localId,
            remoteClientId = entity.remoteClientId,
            status = parseStatus(entity.status),
            activeStep = parseStep(entity.activeStep),
            updatedAtMillis = entity.updatedAtMillis,
            completedAtMillis = entity.completedAtMillis,
            syncError = entity.syncError ?: "Draft payload could not be restored",
        )

    private fun parseStatus(value: String): DraftLifecycleStatus =
        runCatching { DraftLifecycleStatus.valueOf(value) }
            .getOrDefault(DraftLifecycleStatus.DRAFT)

    private fun parseStep(value: String): OnboardingStep =
        OnboardingStep.fromPersistedValue(value)

    private fun isToday(timestamp: Long): Boolean =
        Instant.ofEpochMilli(timestamp)
            .atZone(ZoneId.systemDefault())
            .toLocalDate() == LocalDate.now()

    private fun maskPhone(raw: String): String {
        val sanitized = InputMasking.sanitizeKenyanPhone(raw)
        if (sanitized.length <= 4) return sanitized
        return "${"*".repeat(sanitized.length - 4)}${sanitized.takeLast(4)}"
    }

    private fun blankToNull(raw: String?): String? =
        raw?.trim()?.takeIf { it.isNotEmpty() }

    private fun normalizedPhoneOrNull(raw: String?): String? =
        InputMasking.normalizeKenyanPhone(raw.orEmpty())

    private fun normalizeCollateralAssetType(raw: String?): String {
        val normalized = raw.orEmpty().trim().lowercase()
        return if (normalized in VALID_COLLATERAL_ASSET_TYPES) normalized else "chattel"
    }

    private fun normalizeCollateralOwnershipType(raw: String?): String {
        val normalized = raw.orEmpty().trim().lowercase()
        return when (normalized) {
            "self" -> "client"
            in VALID_COLLATERAL_OWNERSHIP_TYPES -> normalized
            else -> "client"
        }
    }

    private fun hasProfileStepComplete(draft: OnboardingDraft): Boolean =
        draft.identity.fullName.isNotBlank() &&
            normalizedPhoneOrNull(draft.identity.phone) != null &&
            draft.identity.residentialAddress.isNotBlank() &&
            draft.identity.latitude != null &&
            draft.identity.longitude != null

    private fun hasKycStepComplete(draft: OnboardingDraft): Boolean =
        draft.hasStrictKycEvidence() && resolveKycStatus(draft) == KycReviewStatus.VERIFIED.apiValue

    private fun reconcileServerClientProfile(
        draft: OnboardingDraft,
        remoteClient: ClientDetailResponse,
    ): OnboardingDraft {
        val remotePhone = blankToNull(remoteClient.phone)
        val remoteNationalId = blankToNull(remoteClient.nationalId)
        val localPhone = blankToNull(draft.identity.phone)
        val localNationalId = blankToNull(draft.identity.nationalId)
        val shouldAdoptServerPhone = remotePhone != null &&
            normalizedPhoneOrNull(remotePhone) != normalizedPhoneOrNull(localPhone)
        val shouldAdoptServerNationalId = remoteNationalId != null && remoteNationalId != localNationalId
        val nextOcrExtractedIdNumber = if (
            shouldAdoptServerNationalId &&
            (draft.kyc.ocrExtractedIdNumber.isBlank() || draft.kyc.ocrExtractedIdNumber == draft.identity.nationalId)
        ) {
            remoteNationalId.orEmpty()
        } else {
            draft.kyc.ocrExtractedIdNumber
        }

        return draft.copy(
            assignedOfficerId = draft.assignedOfficerId ?: remoteClient.officerId,
            assignedBranchId = draft.assignedBranchId ?: remoteClient.branchId,
            identity = draft.identity.copy(
                phone = when {
                    shouldAdoptServerPhone -> remotePhone.orEmpty()
                    draft.identity.phone.isBlank() -> remotePhone ?: draft.identity.phone
                    else -> draft.identity.phone
                },
                nationalId = when {
                    shouldAdoptServerNationalId -> remoteNationalId.orEmpty()
                    draft.identity.nationalId.isBlank() -> remoteNationalId ?: draft.identity.nationalId
                    else -> draft.identity.nationalId
                },
                photoRemoteUrl = remoteClient.photoUrl ?: draft.identity.photoRemoteUrl,
                idDocumentRemoteUrl = remoteClient.idDocumentUrl ?: draft.identity.idDocumentRemoteUrl,
            ),
            kyc = draft.kyc.copy(
                ocrExtractedIdNumber = nextOcrExtractedIdNumber,
            ),
        )
    }

    private fun resolveNextActiveStep(
        draft: OnboardingDraft,
        serverStatus: OnboardingStatusResponse,
    ): OnboardingStep {
        if (!hasProfileStepComplete(draft)) {
            return OnboardingStep.PROFILE
        }

        return when (serverStatus.nextStep.orEmpty().trim().lowercase()) {
            "capture_location" -> OnboardingStep.PROFILE
            "start_kyc",
            "capture_profile_photo",
            "complete_kyc_review",
            "resubmit_kyc",
            "resolve_kyc_hold" -> OnboardingStep.KYC
            // Legacy server next-step values must not make customer-level
            // onboarding depend on product-specific security records.
            "add_guarantor",
            "complete_guarantor_documents",
            "add_collateral",
            "complete_collateral_documents" -> OnboardingStep.FEE
            "record_fee_payment" -> OnboardingStep.FEE
            else -> when {
                !hasKycStepComplete(draft) -> OnboardingStep.KYC
                else -> OnboardingStep.FEE
            }
        }
    }

    private fun applyServerOnboardingStatus(
        draft: OnboardingDraft,
        status: OnboardingStatusResponse,
        incompleteStatus: DraftLifecycleStatus,
    ): OnboardingDraft {
        val completed = status.readyForLoanApplication &&
            hasProfileStepComplete(draft) &&
            hasKycStepComplete(draft) &&
            status.checklist.feesPaid

        val liveChecklist = buildList {
            if (status.checklist.profilePhotoAdded && status.checklist.locationCaptured) add("Profile complete")
            else add("Profile incomplete")

            add("KYC ${status.kycStatus.replace('_', ' ')}")

            add("Guarantors on file: ${status.counts.guarantors} (${status.counts.guarantorDocuments} docs)")
            add("Collateral on file: ${status.counts.collaterals} (${status.counts.collateralDocuments} docs)")

            if (status.checklist.feesPaid) add("Fee recorded")
            else add("Fee payment pending")
        }

        return draft.copy(
            status = if (completed) DraftLifecycleStatus.COMPLETED else incompleteStatus,
            activeStep = resolveNextActiveStep(
                draft = draft,
                serverStatus = status,
            ),
            completedAtMillis = if (completed) draft.completedAtMillis ?: System.currentTimeMillis() else draft.completedAtMillis,
            approval = draft.approval.copy(
                readyForSubmission = completed,
            ),
            risk = draft.risk.copy(
                checklist = liveChecklist,
                isLiveScore = true,
                notes = mergeNotes(draft.risk.notes, status.nextStep?.takeUnless {
                    it.contains("guarantor", ignoreCase = true) || it.contains("collateral", ignoreCase = true)
                }?.let { "Backend next step: $it" }),
            ),
            serverStatus = status.toSnapshot(
                effectiveReadyForLoanApplication = completed,
            ),
            syncError = null,
        )
    }

    private fun mergeNotes(existing: String, newNote: String?): String =
        buildList<String> {
            existing.lineSequence()
                .map(String::trim)
                .filter(String::isNotBlank)
                .forEach(::add)

            val candidate = newNote?.trim().takeIf { !it.isNullOrBlank() }
            if (candidate != null && none { it.equals(candidate, ignoreCase = true) }) {
                add(candidate)
            }
        }.joinToString("\n")

    private fun enqueueImmediateSync() {
        val request = OneTimeWorkRequestBuilder<OnboardingSyncWorker>()
            .setConstraints(
                Constraints.Builder()
                    .setRequiredNetworkType(NetworkType.CONNECTED)
                    .build(),
            )
            .setBackoffCriteria(BackoffPolicy.EXPONENTIAL, 30, TimeUnit.SECONDS)
            .build()

        WorkManager.getInstance(appContext).enqueueUniqueWork(
            IMMEDIATE_SYNC_WORK_NAME,
            ExistingWorkPolicy.KEEP,
            request,
        )
    }

    private fun OnboardingStatusResponse.toSnapshot(
        effectiveReadyForLoanApplication: Boolean = readyForLoanApplication,
        effectiveGuarantorDocumentsComplete: Boolean = checklist.guarantorDocumentsComplete,
        effectiveCollateralDocumentsComplete: Boolean = checklist.collateralDocumentsComplete,
    ): OnboardingStatusSnapshot =
        OnboardingStatusSnapshot(
            onboardingStatus = onboardingStatus,
            kycStatus = kycStatus,
            feePaymentStatus = feePaymentStatus,
            feesPaidAt = feesPaidAt,
            readyForLoanApplication = effectiveReadyForLoanApplication,
            checklist = OnboardingChecklistSnapshot(
                profilePhotoAdded = checklist.profilePhotoAdded,
                locationCaptured = checklist.locationCaptured,
                guarantorAdded = checklist.guarantorAdded,
                guarantorDocumentsComplete = effectiveGuarantorDocumentsComplete,
                collateralAdded = checklist.collateralAdded,
                collateralDocumentsComplete = effectiveCollateralDocumentsComplete,
                feesPaid = checklist.feesPaid,
                complete = effectiveReadyForLoanApplication,
            ),
            counts = OnboardingCountsSnapshot(
                guarantors = counts.guarantors,
                guarantorDocuments = counts.guarantorDocuments,
                collaterals = counts.collaterals,
                collateralDocuments = counts.collateralDocuments,
            ),
            location = OnboardingLocationSnapshot(
                captured = location.captured,
                accuracyMeters = location.accuracyMeters,
                capturedAt = location.capturedAt,
            ),
            nextStep = nextStep,
        )

    private companion object {
        val TEXT_PLAIN = "text/plain".toMediaType()
        val VALID_COLLATERAL_ASSET_TYPES = setOf(
            "chattel",
            "vehicle",
            "land",
            "equipment",
            "machinery",
            "inventory",
            "livestock",
            "savings",
        )
        val VALID_COLLATERAL_OWNERSHIP_TYPES = setOf(
            "client",
            "guarantor",
            "third_party",
        )
        const val IMMEDIATE_SYNC_WORK_NAME = "onboarding_sync_immediate"
    }
}
