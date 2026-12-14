package com.afriserve.customer

import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.WindowInsets
import com.afriserve.customer.ui.brand.BrandNavigationBar
import com.afriserve.customer.ui.brand.brandNavItemColors
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.Description
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.Payments
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavHostController
import androidx.navigation.NavType
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navArgument
import com.afriserve.customer.data.AuthState
import com.afriserve.customer.ui.auth.AuthScreen
import com.afriserve.customer.ui.auth.AuthViewModel
import com.afriserve.customer.ui.home.HomeScreen
import com.afriserve.customer.ui.home.HomeViewModel
import com.afriserve.customer.ui.loans.LoanDetailScreen
import com.afriserve.customer.ui.loans.LoanDetailViewModel
import com.afriserve.customer.ui.loans.LoansScreen
import com.afriserve.customer.ui.loans.LoansViewModel
import com.afriserve.customer.ui.profile.ProfileScreen
import com.afriserve.customer.ui.profile.ProfileViewModel
import com.afriserve.customer.ui.requests.ApplyScreen
import com.afriserve.customer.ui.requests.ApplyViewModel
import com.afriserve.customer.ui.requests.RequestsScreen
import com.afriserve.customer.ui.requests.RequestsViewModel
import com.afriserve.customer.ui.theme.AfriserveCustomerTheme

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Loan balances and personal details: keep them out of screenshots and the recents preview.
        window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
        // Every screen opens on the navy brand header, so status-bar icons stay light.
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.auto(android.graphics.Color.TRANSPARENT, android.graphics.Color.TRANSPARENT),
        )
        val container = (application as CustomerApplication).container
        setContent {
            AfriserveCustomerTheme {
                val authState by container.session.state.collectAsStateWithLifecycle()
                when (val state = authState) {
                    is AuthState.SignedIn -> SignedInApp(container)
                    else -> {
                        val authViewModel: AuthViewModel = viewModel { AuthViewModel(container.repository, container.session) }
                        AuthScreen(state, authViewModel)
                    }
                }
            }
        }
    }
}

private object Routes {
    const val HOME = "home"
    const val LOANS = "loans"
    const val REQUESTS = "requests"
    const val PROFILE = "profile"
    const val APPLY = "apply"
    const val LOAN = "loan/{loanId}"
    fun loan(id: Long) = "loan/$id"
}

private data class Tab(val route: String, val label: String, val icon: ImageVector)

private val tabs = listOf(
    Tab(Routes.HOME, "Home", Icons.Outlined.Home),
    Tab(Routes.LOANS, "Loans", Icons.Outlined.Payments),
    Tab(Routes.REQUESTS, "Applications", Icons.Outlined.Description),
    Tab(Routes.PROFILE, "Profile", Icons.Outlined.Person),
)

private fun NavHostController.openTab(route: String) {
    navigate(route) {
        popUpTo(graph.findStartDestination().id) { saveState = true }
        launchSingleTop = true
        restoreState = true
    }
}

@Composable
private fun SignedInApp(container: AppContainer) {
    val navController = rememberNavController()
    val backStack by navController.currentBackStackEntryAsState()
    val currentRoute = backStack?.destination?.route
    var refreshKey by remember { mutableIntStateOf(0) }
    val repository = container.repository

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        bottomBar = {
            if (tabs.any { it.route == currentRoute }) {
                BrandNavigationBar {
                    tabs.forEach { tab ->
                        NavigationBarItem(
                            selected = currentRoute == tab.route,
                            onClick = { navController.openTab(tab.route) },
                            icon = { Icon(tab.icon, contentDescription = null) },
                            label = { Text(tab.label) },
                            colors = brandNavItemColors(),
                        )
                    }
                }
            }
        },
    ) { innerPadding ->
        Box(Modifier.fillMaxSize().padding(innerPadding).consumeWindowInsets(innerPadding)) {
            NavHost(navController, startDestination = Routes.HOME) {
                composable(Routes.HOME) {
                    val vm: HomeViewModel = viewModel { HomeViewModel(repository) }
                    HomeScreen(
                        viewModel = vm,
                        refreshKey = refreshKey,
                        onOpenLoan = { navController.navigate(Routes.loan(it)) },
                        onApply = { navController.navigate(Routes.APPLY) },
                        onOpenRequests = { navController.openTab(Routes.REQUESTS) },
                        onOpenLoans = { navController.openTab(Routes.LOANS) },
                    )
                }
                composable(Routes.LOANS) {
                    val vm: LoansViewModel = viewModel { LoansViewModel(repository) }
                    LoansScreen(vm, onOpenLoan = { navController.navigate(Routes.loan(it)) })
                }
                composable(Routes.REQUESTS) {
                    val vm: RequestsViewModel = viewModel { RequestsViewModel(repository) }
                    RequestsScreen(vm, refreshKey = refreshKey, onApply = { navController.navigate(Routes.APPLY) })
                }
                composable(Routes.PROFILE) {
                    val vm: ProfileViewModel = viewModel { ProfileViewModel(repository, container.session) }
                    ProfileScreen(vm)
                }
                composable(Routes.APPLY) {
                    val vm: ApplyViewModel = viewModel { ApplyViewModel(repository) }
                    ApplyScreen(
                        viewModel = vm,
                        onBack = { navController.popBackStack() },
                        onSubmitted = {
                            refreshKey += 1
                            navController.popBackStack()
                            navController.openTab(Routes.REQUESTS)
                        },
                    )
                }
                composable(
                    Routes.LOAN,
                    arguments = listOf(navArgument("loanId") { type = NavType.LongType }),
                ) { entry ->
                    val loanId = entry.arguments?.getLong("loanId") ?: 0L
                    val vm: LoanDetailViewModel = viewModel(key = "loan-$loanId") { LoanDetailViewModel(repository, loanId) }
                    LoanDetailScreen(vm, onBack = { navController.popBackStack() })
                }
            }
        }
    }
}
