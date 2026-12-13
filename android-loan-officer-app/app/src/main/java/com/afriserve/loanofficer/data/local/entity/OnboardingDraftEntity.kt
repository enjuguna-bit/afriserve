package com.afriserve.loanofficer.data.local.entity

import androidx.room.Entity
import androidx.room.PrimaryKey

@Entity(tableName = "onboarding_drafts")
data class OnboardingDraftEntity(
    @PrimaryKey val localId: String,
    val remoteClientId: Long?,
    val status: String,
    val activeStep: String,
    val updatedAtMillis: Long,
    val completedAtMillis: Long?,
    val encryptedCustomerName: String,
    val maskedPhone: String,
    val encryptedPayload: String,
    val syncError: String?,
)
