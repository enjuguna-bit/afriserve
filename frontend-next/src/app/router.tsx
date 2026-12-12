import { Suspense, lazy, type ReactElement } from 'react'
import { Navigate, createBrowserRouter } from 'react-router-dom'
import { RouteLoadingShell } from '../components/common/RouteLoadingShell'
import { PageShell } from '../components/layout/PageShell'
import { RequireAuth } from '../features/auth/components/RequireAuth'
import { APPROVAL_DESK_ROLES } from './navigation'
import { RequireRole } from '../features/auth/components/RequireRole'
import { RequirePermission } from '../features/auth/components/RequirePermission'
import { PublicOnlyRoute } from '../features/auth/components/PublicOnlyRoute'

const DashboardPage          = lazy(() => import('../features/dashboard/pages/DashboardPage').then((m) => ({ default: m.DashboardPage })))
const LoginPage               = lazy(() => import('../features/auth/pages/LoginPage').then((m) => ({ default: m.LoginPage })))
const ClientsPage             = lazy(() => import('../features/clients/pages/ClientsPage').then((m) => ({ default: m.ClientsPage })))
const DormantClientsPage      = lazy(() => import('../features/clients/pages/DormantClientsPage').then((m) => ({ default: m.DormantClientsPage })))
const ClientDetailPage        = lazy(() => import('../features/clients/pages/ClientDetailPage').then((m) => ({ default: m.ClientDetailPage })))
const ClientReallocationPage  = lazy(() => import('../features/clients/pages/ClientReallocationPage').then((m) => ({ default: m.ClientReallocationPage })))
const CreateClientPage        = lazy(() => import('../features/clients/pages/CreateClientPage').then((m) => ({ default: m.CreateClientPage })))
const EditClientPage          = lazy(() => import('../features/clients/pages/EditClientPage').then((m) => ({ default: m.EditClientPage })))
const LoansPage               = lazy(() => import('../features/loans/pages/LoansPage').then((m) => ({ default: m.LoansPage })))
const CreateLoanPage          = lazy(() => import('../features/loans/pages/CreateLoanPage').then((m) => ({ default: m.CreateLoanPage })))
const LoanDetailPage          = lazy(() => import('../features/loans/pages/LoanDetailPage').then((m) => ({ default: m.LoanDetailPage })))
const LoanApprovalPage        = lazy(() => import('../features/loans/pages/LoanApprovalPage').then((m) => ({ default: m.LoanApprovalPage })))
const RepaymentPage           = lazy(() => import('../features/loans/pages/RepaymentPage').then((m) => ({ default: m.RepaymentPage })))
const LoanProductsPage        = lazy(() => import('../features/loans/pages/LoanProductsPage').then((m) => ({ default: m.LoanProductsPage })))
const CollectionsPage         = lazy(() => import('../features/collections/pages/CollectionsPage').then((m) => ({ default: m.CollectionsPage })))
const ReportsPage             = lazy(() => import('../features/reports/pages/ReportsPage').then((m) => ({ default: m.ReportsPage })))
const AdminPage               = lazy(() => import('../features/admin/pages/AdminPage').then((m) => ({ default: m.AdminPage })))
const UserManagementPage      = lazy(() => import('../features/admin/pages/UserManagementPage').then((m) => ({ default: m.UserManagementPage })))
const RoleManagementPage      = lazy(() => import('../features/admin/pages/RoleManagementPage').then((m) => ({ default: m.RoleManagementPage })))
const BranchManagementPage    = lazy(() => import('../features/admin/pages/BranchManagementPage').then((m) => ({ default: m.BranchManagementPage })))
const GuarantorsPage          = lazy(() => import('../features/risk/pages/GuarantorsPage').then((m) => ({ default: m.GuarantorsPage })))
const CollateralAssetsPage    = lazy(() => import('../features/risk/pages/CollateralAssetsPage').then((m) => ({ default: m.CollateralAssetsPage })))
const MobileMoneyDashboardPage = lazy(() => import('../features/mobile-money/pages/MobileMoneyDashboardPage').then((m) => ({ default: m.MobileMoneyDashboardPage })))
const StatementIntelligencePage = lazy(() => import('../features/mobile-money/pages/StatementIntelligencePage').then((m) => ({ default: m.StatementIntelligencePage })))
const AccountingDashboardPage = lazy(() => import('../features/accounting/pages/AccountingDashboardPage').then((m) => ({ default: m.AccountingDashboardPage })))
const AuditLogsPage           = lazy(() => import('../features/system/pages/AuditLogsPage').then((m) => ({ default: m.AuditLogsPage })))
const HierarchyManagementPage = lazy(() => import('../features/system/pages/HierarchyManagementPage').then((m) => ({ default: m.HierarchyManagementPage })))
const ProfileSettingsPage     = lazy(() => import('../features/account/pages/ProfileSettingsPage').then((m) => ({ default: m.ProfileSettingsPage })))
const SearchPage              = lazy(() => import('../features/search/pages/SearchPage').then((m) => ({ default: m.SearchPage })))

// Stakeholder pages
const StakeholderIncomePage      = lazy(() => import('../features/stakeholders/pages/StakeholderIncomePage').then((m) => ({ default: m.StakeholderIncomePage })))
const StakeholderCashFlowPage    = lazy(() => import('../features/stakeholders/pages/StakeholderCashFlowPage').then((m) => ({ default: m.StakeholderCashFlowPage })))
const CapitalTransactionsPage    = lazy(() => import('../features/stakeholders/pages/CapitalTransactionsPage').then((m) => ({ default: m.CapitalTransactionsPage })))

function withSuspense(element: ReactElement, fallback: ReactElement = <RouteLoadingShell />) {
  return <Suspense fallback={fallback}>{element}</Suspense>
}

// Roles for income / cashflow reports
const STAKEHOLDER_REPORT_ROLES = ['admin', 'ceo', 'investor', 'partner', 'area_manager'] as const

// Roles for capital transactions (submitters + approvers)
const CAPITAL_ROLES = ['admin', 'ceo', 'finance', 'investor', 'partner'] as const

export const appRouter = createBrowserRouter([
  {
    path: '/login',
    element: (
      <PublicOnlyRoute>
        {withSuspense(<LoginPage />, <RouteLoadingShell variant="auth" />)}
      </PublicOnlyRoute>
    ),
  },
  {
    path: '/',
    element: <RequireAuth />,
    children: [
      {
        element: <RequirePermission><PageShell /></RequirePermission>,
        children: [
          { index: true, element: <Navigate to="/dashboard" replace /> },
          { path: 'dashboard', element: withSuspense(<DashboardPage />) },

          // â”€â”€ Clients â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
          { path: 'clients',         element: withSuspense(<ClientsPage />) },
          { path: 'clients/dormant', element: withSuspense(<DormantClientsPage />) },
          {
            element: <RequireRole allowedRoles={['admin', 'operations_manager', 'area_manager']} />,
            children: [
              { path: 'clients/reallocation', element: withSuspense(<ClientReallocationPage />) },
            ],
          },
          {
            element: <RequireRole allowedRoles={['admin', 'loan_officer']} />,
            children: [
              { path: 'clients/new',       element: withSuspense(<CreateClientPage />) },
              { path: 'clients/:id/edit',  element: withSuspense(<EditClientPage />) },
              { path: 'loans/new',         element: withSuspense(<CreateLoanPage />) },
            ],
          },
          { path: 'clients/:id', element: withSuspense(<ClientDetailPage />) },

          // â”€â”€ Loans â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
          { path: 'loans',             element: withSuspense(<LoansPage />) },
          { path: 'loans/:id',         element: withSuspense(<LoanDetailPage />) },
          {
            // Same roles as POST /api/loans/:id/repayments.
            element: <RequireRole allowedRoles={['admin', 'cashier', 'finance', 'loan_officer']} />,
            children: [
              { path: 'loans/:id/repay', element: withSuspense(<RepaymentPage />) },
            ],
          },
          {
            element: <RequireRole allowedRoles={['admin']} />,
            children: [
              { path: 'loans/products', element: withSuspense(<LoanProductsPage />) },
            ],
          },
          {
            element: <RequireRole allowedRoles={APPROVAL_DESK_ROLES} />,
            children: [
              { path: 'approvals', element: withSuspense(<LoanApprovalPage />) },
            ],
          },

          // â”€â”€ Operations â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
          { path: 'collections',       element: withSuspense(<CollectionsPage />) },
          { path: 'reports',           element: withSuspense(<ReportsPage />) },
          { path: 'search',            element: withSuspense(<SearchPage />) },
          { path: 'guarantors',        element: withSuspense(<GuarantorsPage />) },
          { path: 'collateral-assets', element: withSuspense(<CollateralAssetsPage />) },
          { path: 'mobile-money',      element: withSuspense(<MobileMoneyDashboardPage />) },
          {
            element: <RequireRole allowedRoles={['admin', 'finance', 'operations_manager']} />,
            children: [
              { path: 'mobile-money/intelligence', element: withSuspense(<StatementIntelligencePage />) },
            ],
          },
          {
            element: <RequireRole allowedRoles={['admin', 'ceo', 'finance', 'operations_manager', 'area_manager']} />,
            children: [
              { path: 'accounting', element: withSuspense(<AccountingDashboardPage />) },
            ],
          },

          // â”€â”€ Profile & admin â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
          { path: 'profile', element: withSuspense(<ProfileSettingsPage />) },

          // User management is available to admins and IT, matching the API role policy.
          {
            element: <RequireRole allowedRoles={['admin', 'it']} />,
            children: [
              { path: 'admin/users', element: withSuspense(<UserManagementPage />) },
              // Role audit 2026-12-12: IT reads audit logs (API policy audit.logs.read).
              { path: 'admin/audit-logs', element: withSuspense(<AuditLogsPage />) },
            ],
          },
          { path: 'admin/roles', element: withSuspense(<RoleManagementPage />) },

          // Platform and organization setup routes are administrator-only.
          {
            element: <RequireRole allowedRoles={['admin']} />,
            children: [
              { path: 'admin',            element: withSuspense(<AdminPage />) },
              { path: 'admin/branches',   element: withSuspense(<BranchManagementPage />) },
              { path: 'admin/hierarchy',  element: withSuspense(<HierarchyManagementPage />) },
            ],
          },

          // â”€â”€ Stakeholders â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
          // Income and cashflow: read-only, no finance needed
          {
            path: 'stakeholders',
            element: <RequireRole allowedRoles={[...STAKEHOLDER_REPORT_ROLES, 'finance']} />,
            children: [
              {
                element: <RequireRole allowedRoles={[...STAKEHOLDER_REPORT_ROLES]} />,
                children: [
                  { path: 'income',   element: withSuspense(<StakeholderIncomePage />) },
                  { path: 'cashflow', element: withSuspense(<StakeholderCashFlowPage />) },
                ],
              },
              // Capital: submitters + finance approvers
              {
                element: <RequireRole allowedRoles={[...CAPITAL_ROLES]} />,
                children: [
                  { path: 'capital', element: withSuspense(<CapitalTransactionsPage />) },
                ],
              },
            ],
          },
        ],
      },
    ],
  },
])
