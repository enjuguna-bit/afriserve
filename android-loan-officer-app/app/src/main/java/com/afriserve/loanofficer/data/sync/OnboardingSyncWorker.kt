package com.afriserve.loanofficer.data.sync

import android.content.Context
import androidx.work.CoroutineWorker
import androidx.work.WorkerParameters
import com.afriserve.loanofficer.AfriserveLoanOfficerApp

class OnboardingSyncWorker(
    appContext: Context,
    params: WorkerParameters,
) : CoroutineWorker(appContext, params) {

    override suspend fun doWork(): Result {
        val app = applicationContext as AfriserveLoanOfficerApp
        val report = app.appContainer.onboardingRepository.syncPendingDrafts()
        return if (report.retryScheduledDraftIds.isEmpty()) Result.success() else Result.retry()
    }
}
