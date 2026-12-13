package com.afriserve.loanofficer.data.local.entity

import androidx.room.Entity
import androidx.room.PrimaryKey

@Entity(tableName = "sync_queue")
data class SyncQueueEntity(
    @PrimaryKey val draftId: String,
    val attempts: Int,
    val queuedAtMillis: Long,
    val lastError: String?,
)
