package com.afriserve.stakeholder

import android.app.Application
import android.os.SystemClock
import androidx.lifecycle.DefaultLifecycleObserver
import androidx.lifecycle.LifecycleOwner
import androidx.lifecycle.ProcessLifecycleOwner

class StakeholderApplication : Application() {
    lateinit var container: AppContainer
        private set

    override fun onCreate() {
        super.onCreate()
        container = AppContainer(this)
        ProcessLifecycleOwner.get().lifecycle.addObserver(object : DefaultLifecycleObserver {
            override fun onStop(owner: LifecycleOwner) = container.session.onBackground(SystemClock.elapsedRealtime())
            override fun onStart(owner: LifecycleOwner) = container.session.onForeground(SystemClock.elapsedRealtime())
        })
    }
}
