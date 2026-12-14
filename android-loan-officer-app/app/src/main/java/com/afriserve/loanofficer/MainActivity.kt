package com.afriserve.loanofficer

import android.os.Bundle
import androidx.activity.compose.setContent
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.navigationBarsPadding
import com.afriserve.loanofficer.core.ui.brand.BrandNavigationBar
import com.afriserve.loanofficer.core.ui.brand.brandNavItemColors
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AccountBalanceWallet
import androidx.compose.material.icons.outlined.Groups
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.ui.graphics.vector.ImageVector
import com.afriserve.loanofficer.presentation.screen.AppInviteDialog
import com.afriserve.loanofficer.presentation.screen.CustomerRequestsScreen
import com.afriserve.loanofficer.presentation.viewmodel.AppInviteViewModel
import com.afriserve.loanofficer.presentation.viewmodel.CustomerRequestsViewModel
import com.afriserve.loanofficer.presentation.component.OfflineBanner
import com.afriserve.loanofficer.presentation.screen.ClientDetailScreen
import com.afriserve.loanofficer.presentation.screen.ClientsScreen
import com.afriserve.loanofficer.presentation.screen.LoanDetailScreen
import com.afriserve.loanofficer.presentation.screen.PortfolioScreen
import com.afriserve.loanofficer.presentation.viewmodel.ClientDetailEvent
import com.afriserve.loanofficer.presentation.viewmodel.ClientDetailViewModel
import com.afriserve.loanofficer.presentation.viewmodel.ClientsViewModel
import com.afriserve.loanofficer.presentation.viewmodel.LoanDetailViewModel
import com.afriserve.loanofficer.presentation.viewmodel.PortfolioViewModel
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import androidx.lifecycle.Lifecycle
import androidx.lifecycle.LifecycleEventObserver
import androidx.lifecycle.compose.LocalLifecycleOwner
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.afriserve.loanofficer.core.security.BiometricAuthenticator
import com.afriserve.loanofficer.core.ui.theme.AfriserveOfficerTheme
import com.afriserve.loanofficer.presentation.OfficerViewModelFactory
import com.afriserve.loanofficer.presentation.screen.DashboardScreen
import com.afriserve.loanofficer.presentation.screen.LoginScreen
import com.afriserve.loanofficer.presentation.screen.OnboardingScreen
import com.afriserve.loanofficer.presentation.viewmodel.DashboardEvent
import com.afriserve.loanofficer.presentation.viewmodel.DashboardViewModel
import com.afriserve.loanofficer.presentation.viewmodel.LoginViewModel
import com.afriserve.loanofficer.presentation.viewmodel.OnboardingViewModel
import kotlinx.coroutines.launch

private const val LOGIN_ROUTE = "login"
private const val DASHBOARD_ROUTE = "dashboard"
private const val ONBOARDING_ROUTE = "onboarding"
private const val ONBOARDING_ROUTE_PATTERN = "$ONBOARDING_ROUTE/{localId}"
private const val CLIENTS_ROUTE = "clients"
private const val PORTFOLIO_ROUTE = "portfolio"
private const val CLIENT_ROUTE_PATTERN = "client/{clientId}"
private const val LOAN_ROUTE_PATTERN = "loan/{loanId}"
private const val CUSTOMER_REQUESTS_ROUTE = "customer-requests"

private data class TopLevelTab(val route: String, val label: String, val icon: ImageVector)

private val topLevelTabs = listOf(
    TopLevelTab(DASHBOARD_ROUTE, "Home", Icons.Outlined.Home),
    TopLevelTab(CLIENTS_ROUTE, "Clients", Icons.Outlined.Groups),
    TopLevelTab(PORTFOLIO_ROUTE, "Portfolio", Icons.Outlined.AccountBalanceWallet),
)
private const val WORKSPACE_INACTIVITY_TIMEOUT_MS = 2 * 60 * 1000L

class MainActivity : FragmentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Screens open on the navy brand header or navy top bar, so status-bar icons stay light.
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.auto(android.graphics.Color.TRANSPARENT, android.graphics.Color.TRANSPARENT),
        )
        val app = application as AfriserveLoanOfficerApp
        setContent {
            AfriserveOfficerTheme {
                Surface(modifier = Modifier.fillMaxSize()) {
                    OfficerApp(
                        activity = this,
                        appContainer = app.appContainer,
                    )
                }
            }
        }
    }
}

@Composable
private fun OfficerApp(
    activity: FragmentActivity,
    appContainer: AppContainer,
) {
    val session by appContainer.sessionStore.currentSession.collectAsStateWithLifecycle()
    val sessionLoaded by appContainer.sessionStore.isLoaded.collectAsStateWithLifecycle()
    val navController = rememberNavController()
    val currentBackStackEntry by navController.currentBackStackEntryAsState()
    val lifecycleOwner = LocalLifecycleOwner.current
    val scope = rememberCoroutineScope()
    val viewModelFactory = remember(appContainer) { OfficerViewModelFactory(appContainer) }
    val biometricAuthenticator = remember(activity) {
        BiometricAuthenticator(ContextCompat.getMainExecutor(activity))
    }

    var unlocked by remember(session?.officerId) {
        mutableStateOf(true)
    }
    var biometricPromptVersion by remember(session?.officerId) {
        mutableIntStateOf(0)
    }

    DisposableEffect(lifecycleOwner, session?.officerId, session?.biometricEnabled) {
        val observer = LifecycleEventObserver { _, event ->
            when (event) {
                Lifecycle.Event.ON_STOP -> {
                    if (session != null) {
                        scope.launch {
                            appContainer.sessionStore.markAppBackgrounded()
                        }
                    }
                }
                Lifecycle.Event.ON_START -> {
                    if (session != null) {
                        scope.launch {
                            val sessionExpired = appContainer.sessionStore.hasExceededInactivityTimeout(
                                timeoutMillis = WORKSPACE_INACTIVITY_TIMEOUT_MS,
                            )
                            if (!sessionExpired) {
                                unlocked = true
                                return@launch
                            }

                            if (session?.biometricEnabled == true && biometricAuthenticator.canAuthenticate(activity)) {
                                unlocked = false
                                biometricPromptVersion += 1
                            } else {
                                appContainer.authRepository.logout()
                            }
                        }
                    }
                }
                else -> Unit
            }
        }
        lifecycleOwner.lifecycle.addObserver(observer)
        onDispose {
            lifecycleOwner.lifecycle.removeObserver(observer)
        }
    }

    LaunchedEffect(session?.officerId) {
        if (session == null) {
            unlocked = true
            biometricPromptVersion = 0
        }
    }

    LaunchedEffect(sessionLoaded, session?.officerId, biometricPromptVersion) {
        if (!sessionLoaded) {
            return@LaunchedEffect
        }

        if (session == null) {
            unlocked = true
            return@LaunchedEffect
        }

        if (unlocked) {
            return@LaunchedEffect
        }

        unlocked = if (session?.biometricEnabled == true && biometricAuthenticator.canAuthenticate(activity)) {
            biometricAuthenticator.authenticate(
                activity = activity,
                title = "Unlock officer workspace",
                subtitle = "Confirm your identity before accessing customer records.",
            )
        } else {
            false
        }

        if (unlocked) {
            appContainer.sessionStore.clearBackgroundedAt()
        }
    }

    if (!sessionLoaded) {
        LoadingWorkspaceScreen()
        return
    }

    LaunchedEffect(sessionLoaded, session?.officerId, currentBackStackEntry?.destination?.route) {
        if (!sessionLoaded) {
            return@LaunchedEffect
        }

        if (session == null) {
            if (currentBackStackEntry?.destination?.route != LOGIN_ROUTE) {
                navController.navigate(LOGIN_ROUTE) {
                    popUpTo(navController.graph.startDestinationId) { inclusive = true }
                    launchSingleTop = true
                }
            }
        } else if (currentBackStackEntry?.destination?.route == LOGIN_ROUTE) {
            navController.navigate(DASHBOARD_ROUTE) {
                popUpTo(navController.graph.startDestinationId) { inclusive = true }
                launchSingleTop = true
            }
        }
    }

    val isOnline by appContainer.connectivityObserver.isOnline
        .collectAsStateWithLifecycle(initialValue = appContainer.connectivityObserver.isOnlineNow())
    val dashboardSnapshot by appContainer.onboardingRepository.observeDashboard()
        .collectAsStateWithLifecycle(initialValue = null)
    val currentRoute = currentBackStackEntry?.destination?.route
    val showTabs = session != null && unlocked && topLevelTabs.any { it.route == currentRoute }

    // Shows the lock screen in place of customer data until biometric unlock succeeds.
    val guarded: @Composable (@Composable () -> Unit) -> Unit = { content ->
        if (session != null && !unlocked) {
            LockedWorkspaceScreen(
                onRetry = { biometricPromptVersion += 1 },
                onLogout = { scope.launch { appContainer.authRepository.logout() } },
            )
        } else {
            content()
        }
    }

    fun openTab(route: String) {
        navController.navigate(route) {
            popUpTo(DASHBOARD_ROUTE) { saveState = true }
            launchSingleTop = true
            restoreState = true
        }
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        bottomBar = {
            Column {
                OfflineBanner(
                    visible = session != null && !isOnline,
                    pendingSync = dashboardSnapshot?.pendingSync ?: 0,
                    modifier = if (showTabs) Modifier else Modifier.navigationBarsPadding(),
                )
            if (showTabs) {
                BrandNavigationBar {
                    topLevelTabs.forEach { tab ->
                        NavigationBarItem(
                            selected = currentRoute == tab.route,
                            onClick = { openTab(tab.route) },
                            icon = { Icon(tab.icon, contentDescription = null) },
                            label = { Text(tab.label) },
                            colors = brandNavItemColors(),
                        )
                    }
                }
            }
            }
        },
    ) { innerPadding ->
        Column(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding)
                .consumeWindowInsets(innerPadding),
        ) {
            NavHost(
                navController = navController,
                startDestination = if (session != null) DASHBOARD_ROUTE else LOGIN_ROUTE,
                modifier = Modifier.weight(1f),
            ) {
                composable(LOGIN_ROUTE) {
                    val loginViewModel: LoginViewModel = viewModel(factory = viewModelFactory)
                    val state by loginViewModel.uiState.collectAsStateWithLifecycle()

                    LoginScreen(
                        state = state,
                        onEmailChange = loginViewModel::onEmailChange,
                        onPasswordChange = loginViewModel::onPasswordChange,
                        onTenantIdChange = loginViewModel::onTenantIdChange,
                        onLoginClicked = loginViewModel::onLoginClicked,
                    )
                }

                composable(DASHBOARD_ROUTE) {
                    guarded {
                        val dashboardViewModel: DashboardViewModel = viewModel(factory = viewModelFactory)
                        val state by dashboardViewModel.uiState.collectAsStateWithLifecycle()

                        LaunchedEffect(dashboardViewModel) {
                            dashboardViewModel.events.collect { event ->
                                when (event) {
                                    is DashboardEvent.OpenDraft -> {
                                        navController.navigate("$ONBOARDING_ROUTE/${event.localId}")
                                    }
                                }
                            }
                        }

                        DashboardScreen(
                            state = state,
                            isOnline = isOnline,
                            onCreateDraft = dashboardViewModel::onCreateDraft,
                            onOpenDraft = dashboardViewModel::onOpenDraft,
                            onFindClient = { openTab(CLIENTS_ROUTE) },
                            onOpenPortfolio = { openTab(PORTFOLIO_ROUTE) },
                            onOpenCustomerRequests = { navController.navigate(CUSTOMER_REQUESTS_ROUTE) },
                            onLogout = dashboardViewModel::onLogout,
                            onBiometricToggled = dashboardViewModel::onBiometricToggled,
                            onClearDrafts = dashboardViewModel::onClearDrafts,
                            biometricAvailable = biometricAuthenticator.canAuthenticate(activity),
                        )
                    }
                }

                composable(CLIENTS_ROUTE) {
                    guarded {
                        val clientsViewModel: ClientsViewModel = viewModel(factory = viewModelFactory)
                        val state by clientsViewModel.uiState.collectAsStateWithLifecycle()
                        ClientsScreen(
                            state = state,
                            onQueryChange = clientsViewModel::onQueryChange,
                            onRetry = clientsViewModel::retry,
                            onOpenClient = { clientId -> navController.navigate("client/$clientId") },
                        )
                    }
                }

                composable(PORTFOLIO_ROUTE) {
                    guarded {
                        val portfolioViewModel: PortfolioViewModel = viewModel(factory = viewModelFactory)
                        val state by portfolioViewModel.uiState.collectAsStateWithLifecycle()
                        PortfolioScreen(
                            state = state,
                            onFilterSelected = portfolioViewModel::onFilterSelected,
                            onRefresh = portfolioViewModel::load,
                            onOpenLoan = { loanId -> navController.navigate("loan/$loanId") },
                        )
                    }
                }

                composable(
                    route = CLIENT_ROUTE_PATTERN,
                    arguments = listOf(navArgument("clientId") { type = NavType.StringType }),
                ) { backStackEntry ->
                    guarded {
                        val clientViewModel: ClientDetailViewModel = viewModel(
                            viewModelStoreOwner = backStackEntry,
                            factory = viewModelFactory,
                        )
                        val state by clientViewModel.uiState.collectAsStateWithLifecycle()
                        val inviteViewModel: AppInviteViewModel = viewModel(
                            viewModelStoreOwner = backStackEntry,
                            factory = viewModelFactory,
                        )
                        LaunchedEffect(clientViewModel) {
                            clientViewModel.events.collect { event ->
                                when (event) {
                                    is ClientDetailEvent.LoanSubmitted -> navController.navigate("loan/${event.loanId}")
                                }
                            }
                        }
                        ClientDetailScreen(
                            state = state,
                            onBack = { navController.popBackStack() },
                            onRetry = clientViewModel::load,
                            onOpenLoan = { loanId -> navController.navigate("loan/$loanId") },
                            onApply = clientViewModel::openApplication,
                            onCloseApplication = clientViewModel::closeApplication,
                            onProductSelected = clientViewModel::onProductSelected,
                            onPrincipalChange = clientViewModel::onPrincipalChange,
                            onTermChange = clientViewModel::onTermChange,
                            onPurposeChange = clientViewModel::onPurposeChange,
                            onSubmitApplication = clientViewModel::submitApplication,
                            onInviteToApp = {
                                state.data?.client?.id?.let { inviteViewModel.invite(it) }
                            },
                        )
                        val inviteState by inviteViewModel.uiState.collectAsStateWithLifecycle()
                        AppInviteDialog(
                            state = inviteState,
                            clientName = state.data?.client?.fullName,
                            onDismiss = inviteViewModel::dismiss,
                        )
                    }
                }

                composable(CUSTOMER_REQUESTS_ROUTE) {
                    guarded {
                        val requestsViewModel: CustomerRequestsViewModel = viewModel(factory = viewModelFactory)
                        val requestsState by requestsViewModel.uiState.collectAsStateWithLifecycle()
                        CustomerRequestsScreen(
                            state = requestsState,
                            onBack = { navController.popBackStack() },
                            onRetry = requestsViewModel::load,
                            onDismissMessage = requestsViewModel::clearMessage,
                            onOpenClient = { clientId -> navController.navigate("client/$clientId") },
                            onRecommend = requestsViewModel::openRecommend,
                            onDecline = requestsViewModel::openDecline,
                            onCloseRecommend = requestsViewModel::closeRecommend,
                            onPrincipal = requestsViewModel::onPrincipal,
                            onTerm = requestsViewModel::onTerm,
                            onNote = requestsViewModel::onNote,
                            onToggleGuarantor = requestsViewModel::toggleGuarantor,
                            onToggleCollateral = requestsViewModel::toggleCollateral,
                            onSubmitRecommend = requestsViewModel::submitRecommend,
                            onCloseDecline = requestsViewModel::closeDecline,
                            onDeclineNote = requestsViewModel::onDeclineNote,
                            onSubmitDecline = requestsViewModel::submitDecline,
                        )
                    }
                }

                composable(
                    route = LOAN_ROUTE_PATTERN,
                    arguments = listOf(navArgument("loanId") { type = NavType.StringType }),
                ) { backStackEntry ->
                    guarded {
                        val loanViewModel: LoanDetailViewModel = viewModel(
                            viewModelStoreOwner = backStackEntry,
                            factory = viewModelFactory,
                        )
                        val state by loanViewModel.uiState.collectAsStateWithLifecycle()
                        LoanDetailScreen(
                            state = state,
                            onBack = { navController.popBackStack() },
                            onRetry = loanViewModel::load,
                            onOpenClient = { clientId -> navController.navigate("client/$clientId") },
                        )
                    }
                }

                composable(
                    route = ONBOARDING_ROUTE_PATTERN,
                    arguments = listOf(navArgument("localId") { type = NavType.StringType }),
                ) { backStackEntry ->
                    guarded {
                        val onboardingViewModel: OnboardingViewModel = viewModel(
                            viewModelStoreOwner = backStackEntry,
                            factory = viewModelFactory,
                        )
                        val state by onboardingViewModel.uiState.collectAsStateWithLifecycle()

                        OnboardingScreen(
                            state = state,
                            onBack = { navController.popBackStack() },
                            onSetStep = onboardingViewModel::onSetStep,
                            onUpdateDraft = onboardingViewModel::onUpdateDraft,
                            onToggleHandoff = onboardingViewModel::onToggleHandoff,
                            onSetCustomerPin = onboardingViewModel::onSetCustomerPin,
                            onSetOfficerNotes = onboardingViewModel::onSetOfficerNotes,
                            onSetIdDocumentUri = onboardingViewModel::onSetIdDocumentUri,
                            onCaptureVerifiedFace = onboardingViewModel::onCaptureVerifiedFace,
                            onCaptureIdDocumentAndScan = onboardingViewModel::onCaptureIdDocumentAndScan,
                            onSetKycReviewNote = onboardingViewModel::onSetKycReviewNote,
                            onCaptureLocation = onboardingViewModel::onCaptureLocation,
                            onRunOcr = onboardingViewModel::onRunOcr,
                            onCommitSignature = onboardingViewModel::onCommitSignature,
                            onAddGuarantor = onboardingViewModel::onAddGuarantor,
                            onUpdateGuarantor = onboardingViewModel::onUpdateGuarantor,
                            onRemoveGuarantor = onboardingViewModel::onRemoveGuarantor,
                            onAddCollateral = onboardingViewModel::onAddCollateral,
                            onUpdateCollateral = onboardingViewModel::onUpdateCollateral,
                            onRemoveCollateral = onboardingViewModel::onRemoveCollateral,
                            onSaveDraft = onboardingViewModel::onSaveDraft,
                            onSyncNow = onboardingViewModel::onSyncNow,
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun LoadingWorkspaceScreen() {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Text(
            text = "Loading officer workspace",
            style = MaterialTheme.typography.headlineMedium,
        )
        Text(
            text = "Restoring your secure session and preparing the onboarding tools.",
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
    }
}

@Composable
private fun LockedWorkspaceScreen(
    onRetry: () -> Unit,
    onLogout: () -> Unit,
) {
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(24.dp),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        Text(
            text = "Workspace locked",
            style = MaterialTheme.typography.headlineMedium,
        )
        Text(
            text = "Use fingerprint, Face ID, or device credentials to reopen the onboarding workspace.",
            style = MaterialTheme.typography.bodyLarge,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
        )
        Button(onClick = onRetry, modifier = Modifier.fillMaxWidth()) {
            Text("Retry biometric unlock")
        }
        Button(
            onClick = onLogout,
            modifier = Modifier.fillMaxWidth(),
        ) {
            Text("Sign out")
        }
    }
}
