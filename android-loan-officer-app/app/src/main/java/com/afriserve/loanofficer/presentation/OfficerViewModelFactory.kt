package com.afriserve.loanofficer.presentation

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.createSavedStateHandle
import androidx.lifecycle.viewmodel.CreationExtras
import com.afriserve.loanofficer.AppContainer
import com.afriserve.loanofficer.presentation.viewmodel.DashboardViewModel
import com.afriserve.loanofficer.presentation.viewmodel.LoginViewModel
import com.afriserve.loanofficer.presentation.viewmodel.ClientDetailViewModel
import com.afriserve.loanofficer.presentation.viewmodel.ClientsViewModel
import com.afriserve.loanofficer.presentation.viewmodel.AppInviteViewModel
import com.afriserve.loanofficer.presentation.viewmodel.CustomerRequestsViewModel
import com.afriserve.loanofficer.presentation.viewmodel.LoanDetailViewModel
import com.afriserve.loanofficer.presentation.viewmodel.PortfolioViewModel
import com.afriserve.loanofficer.presentation.viewmodel.OnboardingViewModel

class OfficerViewModelFactory(
    private val appContainer: AppContainer,
) : ViewModelProvider.Factory {
    @Suppress("UNCHECKED_CAST")
    override fun <T : ViewModel> create(
        modelClass: Class<T>,
        extras: CreationExtras,
    ): T =
        when {
            modelClass.isAssignableFrom(LoginViewModel::class.java) -> {
                LoginViewModel(
                    authRepository = appContainer.authRepository,
                ) as T
            }

            modelClass.isAssignableFrom(DashboardViewModel::class.java) -> {
                DashboardViewModel(
                    authRepository = appContainer.authRepository,
                    onboardingRepository = appContainer.onboardingRepository,
                    sessionStore = appContainer.sessionStore,
                ) as T
            }

            modelClass.isAssignableFrom(OnboardingViewModel::class.java) -> {
                OnboardingViewModel(
                    savedStateHandle = extras.createSavedStateHandle(),
                    onboardingRepository = appContainer.onboardingRepository,
                    ocrScanner = appContainer.ocrScanner,
                    livenessAnalyzer = appContainer.livenessAnalyzer,
                    fieldLocationClient = appContainer.fieldLocationClient,
                ) as T
            }

            modelClass.isAssignableFrom(ClientsViewModel::class.java) -> {
                ClientsViewModel(repository = appContainer.portfolioRepository) as T
            }

            modelClass.isAssignableFrom(ClientDetailViewModel::class.java) -> {
                ClientDetailViewModel(
                    savedStateHandle = extras.createSavedStateHandle(),
                    repository = appContainer.portfolioRepository,
                ) as T
            }

            modelClass.isAssignableFrom(PortfolioViewModel::class.java) -> {
                PortfolioViewModel(
                    repository = appContainer.portfolioRepository,
                    sessionStore = appContainer.sessionStore,
                ) as T
            }

            modelClass.isAssignableFrom(LoanDetailViewModel::class.java) -> {
                LoanDetailViewModel(
                    savedStateHandle = extras.createSavedStateHandle(),
                    repository = appContainer.portfolioRepository,
                ) as T
            }

            modelClass.isAssignableFrom(AppInviteViewModel::class.java) -> {
                AppInviteViewModel(repository = appContainer.portfolioRepository) as T
            }

            modelClass.isAssignableFrom(CustomerRequestsViewModel::class.java) -> {
                CustomerRequestsViewModel(repository = appContainer.portfolioRepository) as T
            }

            else -> throw IllegalArgumentException("Unknown ViewModel class: ${modelClass.name}")
        }
}
