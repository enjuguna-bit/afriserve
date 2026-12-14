package com.afriserve.stakeholder

import android.content.Intent
import android.os.Bundle
import android.view.WindowManager
import android.webkit.MimeTypeMap
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.SystemBarStyle
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.material3.MaterialTheme
import com.afriserve.stakeholder.ui.brand.BrandNavigationBar
import com.afriserve.stakeholder.ui.brand.brandNavItemColors
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.consumeWindowInsets
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.outlined.AccountBalance
import androidx.compose.material.icons.outlined.Insights
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.core.content.FileProvider
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.afriserve.stakeholder.data.ApiResult
import com.afriserve.stakeholder.data.AuthState
import com.afriserve.stakeholder.data.BranchDto
import com.afriserve.stakeholder.data.SignedInUser
import com.afriserve.stakeholder.ui.auth.LoginScreen
import com.afriserve.stakeholder.ui.auth.LoginViewModel
import com.afriserve.stakeholder.ui.capital.CapitalScreen
import com.afriserve.stakeholder.ui.capital.CapitalViewModel
import com.afriserve.stakeholder.ui.components.BranchPicker
import com.afriserve.stakeholder.ui.profile.ProfileScreen
import com.afriserve.stakeholder.ui.reports.ReportsScreen
import com.afriserve.stakeholder.ui.reports.ReportsViewModel
import com.afriserve.stakeholder.ui.theme.AfriserveStakeholderTheme
import java.io.File
import kotlinx.coroutines.launch
import androidx.compose.runtime.rememberCoroutineScope

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        // Financial figures: keep them out of screenshots and the recents preview.
        window.setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE)
        // Every screen opens on the navy brand header, so status-bar icons stay light.
        enableEdgeToEdge(
            statusBarStyle = SystemBarStyle.dark(android.graphics.Color.TRANSPARENT),
            navigationBarStyle = SystemBarStyle.auto(android.graphics.Color.TRANSPARENT, android.graphics.Color.TRANSPARENT),
        )
        val container = (application as StakeholderApplication).container
        setContent {
            AfriserveStakeholderTheme {
                val authState by container.session.state.collectAsStateWithLifecycle()
                when (val state = authState) {
                    is AuthState.SignedIn -> SignedInApp(container, state.user)
                    is AuthState.SignedOut -> {
                        val loginViewModel: LoginViewModel = viewModel { LoginViewModel(container.repository, container.session) }
                        LoginScreen(loginViewModel, state.message)
                    }
                }
            }
        }
    }
}

private enum class Tab(val label: String, val icon: ImageVector) {
    REPORTS("Reports", Icons.Outlined.Insights),
    CAPITAL("Capital", Icons.Outlined.AccountBalance),
    PROFILE("Profile", Icons.Outlined.Person),
}

@Composable
private fun SignedInApp(container: AppContainer, user: SignedInUser) {
    val caps = user.capabilities
    val tabs = remember(user.id) {
        Tab.entries.filter {
            when (it) {
                Tab.REPORTS -> caps.reports
                Tab.CAPITAL -> caps.capitalRead
                Tab.PROFILE -> true
            }
        }
    }
    var current by rememberSaveable(user.id) { mutableStateOf(tabs.first()) }
    var branches by remember(user.id) { mutableStateOf<List<BranchDto>>(emptyList()) }
    val selectedBranch by container.selectedBranch.collectAsStateWithLifecycle()
    val context = LocalContext.current
    val scope = rememberCoroutineScope()

    // ViewModels are keyed to the user so a different sign-in never sees the last user's data.
    val reportsViewModel: ReportsViewModel = viewModel(key = "reports-${user.id}") { ReportsViewModel(container.repository) }
    val capitalViewModel: CapitalViewModel = viewModel(key = "capital-${user.id}") { CapitalViewModel(container.repository, user) }

    LaunchedEffect(user.id) {
        container.selectedBranch.value = null
        (container.repository.branches() as? ApiResult.Success)?.let { branches = it.data }
    }
    LaunchedEffect(user.id, selectedBranch?.id) {
        if (caps.reports) reportsViewModel.setBranch(selectedBranch?.id)
        if (caps.capitalRead) capitalViewModel.setBranch(selectedBranch?.id)
    }

    val picker: @Composable () -> Unit = {
        if (branches.size > 1) {
            BranchPicker(branches, selectedBranch, onSelect = { container.selectedBranch.value = it })
        }
    }

    fun share(file: File) {
        val uri = FileProvider.getUriForFile(context, "${context.packageName}.exports", file)
        val mime = MimeTypeMap.getSingleton().getMimeTypeFromExtension(file.extension) ?: "application/octet-stream"
        val intent = Intent(Intent.ACTION_SEND).apply {
            type = mime
            putExtra(Intent.EXTRA_STREAM, uri)
            addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION)
        }
        context.startActivity(Intent.createChooser(intent, "Share report"))
    }

    Scaffold(
        containerColor = MaterialTheme.colorScheme.background,
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        bottomBar = {
            BrandNavigationBar {
                tabs.forEach { tab ->
                    NavigationBarItem(
                        selected = current == tab,
                        onClick = { current = tab },
                        icon = { Icon(tab.icon, contentDescription = null) },
                        label = { Text(tab.label) },
                        colors = brandNavItemColors(),
                    )
                }
            }
        },
    ) { padding ->
        Box(Modifier.fillMaxSize().padding(padding).consumeWindowInsets(padding)) {
            when (current) {
                Tab.REPORTS -> ReportsScreen(reportsViewModel, picker, onShareFile = ::share)
                Tab.CAPITAL -> CapitalScreen(capitalViewModel, branches, picker)
                Tab.PROFILE -> ProfileScreen(container.repository, user, onSignOut = { scope.launch { container.repository.logout() } })
            }
        }
    }
}
