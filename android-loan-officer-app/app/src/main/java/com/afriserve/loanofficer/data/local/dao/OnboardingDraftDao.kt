package com.afriserve.loanofficer.data.local.dao

import androidx.room.Dao
import androidx.room.Insert
import androidx.room.OnConflictStrategy
import androidx.room.Query
import com.afriserve.loanofficer.data.local.entity.OnboardingDraftEntity
import kotlinx.coroutines.flow.Flow

@Dao
interface OnboardingDraftDao {
    @Query("SELECT * FROM onboarding_drafts ORDER BY updatedAtMillis DESC")
    fun observeAll(): Flow<List<OnboardingDraftEntity>>

    @Query("SELECT * FROM onboarding_drafts WHERE localId = :localId LIMIT 1")
    fun observeById(localId: String): Flow<OnboardingDraftEntity?>

    @Query("SELECT * FROM onboarding_drafts WHERE localId = :localId LIMIT 1")
    suspend fun getById(localId: String): OnboardingDraftEntity?

    @Query("SELECT localId FROM onboarding_drafts WHERE status NOT IN ('PENDING_SYNC', 'SYNCING')")
    suspend fun getClearableDraftIds(): List<String>

    @Insert(onConflict = OnConflictStrategy.REPLACE)
    suspend fun upsert(entity: OnboardingDraftEntity)

    @Query("DELETE FROM onboarding_drafts WHERE localId = :localId")
    suspend fun deleteById(localId: String)

    @Query("DELETE FROM onboarding_drafts WHERE status NOT IN ('PENDING_SYNC', 'SYNCING')")
    suspend fun deleteClearable(): Int

    @Query(
        """
        UPDATE onboarding_drafts
        SET remoteClientId = :remoteClientId,
            status = :status,
            completedAtMillis = :completedAtMillis,
            syncError = :syncError,
            updatedAtMillis = :updatedAtMillis
        WHERE localId = :localId
        """,
    )
    suspend fun updateSyncState(
        localId: String,
        remoteClientId: Long?,
        status: String,
        completedAtMillis: Long?,
        syncError: String?,
        updatedAtMillis: Long,
    )
}
