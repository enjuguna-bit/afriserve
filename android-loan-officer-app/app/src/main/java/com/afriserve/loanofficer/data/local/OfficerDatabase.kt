package com.afriserve.loanofficer.data.local

import androidx.room.Database
import androidx.room.RoomDatabase
import com.afriserve.loanofficer.data.local.dao.OnboardingDraftDao
import com.afriserve.loanofficer.data.local.dao.SyncQueueDao
import com.afriserve.loanofficer.data.local.entity.OnboardingDraftEntity
import com.afriserve.loanofficer.data.local.entity.SyncQueueEntity

@Database(
    entities = [
        OnboardingDraftEntity::class,
        SyncQueueEntity::class,
    ],
    version = 1,
    exportSchema = false,
)
abstract class OfficerDatabase : RoomDatabase() {
    abstract fun onboardingDraftDao(): OnboardingDraftDao

    abstract fun syncQueueDao(): SyncQueueDao
}
