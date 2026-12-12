import { hasAnyRole } from './roleAccess'

// Approvals desk: loan approvers (admin, branch manager, investor), finance (repayment
// reversals and high-risk reviews) and area managers (approval limits, read-only queue).
export const APPROVAL_DESK_ROLES = ['admin', 'operations_manager', 'investor', 'finance', 'area_manager']

// ─── Types ────────────────────────────────────────────────────────────────────

export type SidebarSection = 'operate' | 'measure' | 'configure'

export type SidebarNavItem = {
  to: string
  label: string
  roles?: string[]
  section: SidebarSection
  children?: SidebarNavItem[]
  matchPrefixes?: string[]
}

export type QuickAction = {
  to: string
  label: string
  roles?: string[]
  variant: 'primary' | 'danger' | 'success'
  badge?: 'approvals'
}

export type SectionMeta = {
  label: string
  defaultCollapsed: boolean
}

// `roles`, when present, must ALSO match: these pages call API routes that check both the
// role and the permission, so a permission granted to another role would only lead to a
// page full of "not allowed" errors.
const MENU_PERMISSION_REQUIREMENTS: Array<{ path: string; permissions: string[]; roles?: string[]; match?: RegExp }> = [
  // Same roles and permission as POST /api/loans/:id/repayments.
  { path: '/loans/:id/repay', match: /^\/loans\/\d+\/repay$/, permissions: ['collection.record'], roles: ['admin', 'cashier', 'finance', 'loan_officer'] },
  { path: '/admin/roles', permissions: ['user.permission.manage'] },
  { path: '/admin/users', permissions: ['user.view'] },
  { path: '/admin/branches', permissions: ['branch.manage'] },
  { path: '/admin/hierarchy', permissions: ['hierarchy.manage'] },
  { path: '/admin/audit-logs', permissions: ['audit.view'] },
  { path: '/admin', permissions: ['system.config'] },
  { path: '/loans/products', permissions: ['system.config'] },
  { path: '/clients/new', permissions: ['client.create'], roles: ['admin', 'loan_officer'] },
  { path: '/clients/reallocation', permissions: ['client.assign'] },
  { path: '/clients', permissions: ['client.view'] },
  { path: '/loans/new', permissions: ['loan.create'], roles: ['admin', 'loan_officer'] },
  { path: '/loans', permissions: ['loan.view'] },
  { path: '/approvals', permissions: ['loan.approve', 'repayment.reverse', 'loan.approval_limit.manage'], roles: APPROVAL_DESK_ROLES },
  { path: '/collections', permissions: ['collection.record'] },
  { path: '/reports', permissions: ['report.view'] },
  { path: '/accounting', permissions: ['report.view'] },
  { path: '/mobile-money', permissions: ['mobile_money.manage'] },
  { path: '/mobile-money/intelligence', permissions: ['mobile_money.reconcile'] },
  { path: '/stakeholders', permissions: ['report.view'] },
  { path: '/guarantors', permissions: ['loan.view'] },
  { path: '/collateral-assets', permissions: ['loan.view'] },
  { path: '/dashboard', permissions: ['report.view'] },
]

function findMenuRequirement(path: string) {
  const pathname = String(path || '').split('?')[0].replace(/\/$/, '') || '/'
  const patternMatch = MENU_PERMISSION_REQUIREMENTS.find((entry) => entry.match?.test(pathname))
  if (patternMatch) return patternMatch
  return MENU_PERMISSION_REQUIREMENTS
    .filter((entry) => !entry.match && (pathname === entry.path || pathname.startsWith(`${entry.path}/`)))
    .sort((left, right) => right.path.length - left.path.length)[0] || null
}

export function getMenuPermissionRequirements(path: string): string[] | null {
  return findMenuRequirement(path)?.permissions || null
}

/**
 * Shared by the sidebar and the route guard so a link is shown exactly when its page opens.
 * Returns null when the path has no permission rule (callers fall back to role lists).
 */
export function hasRequiredMenuPermission(userOrRole: unknown, path: string): boolean | null {
  const requirement = findMenuRequirement(path)
  if (!requirement) return null
  if (requirement.roles && !hasAnyRole(userOrRole, requirement.roles)) return false
  if (!userOrRole || typeof userOrRole !== 'object') return null
  const permissions = (userOrRole as { permissions?: unknown }).permissions
  if (!Array.isArray(permissions)) return null
  const permissionSet = new Set(permissions.map((permission) => String(permission || '').trim()))
  return requirement.permissions.some((permission) => permissionSet.has(permission))
}

// ─── Section metadata ─────────────────────────────────────────────────────────

export const sectionMeta: Record<SidebarSection, SectionMeta> = {
  operate:   { label: 'Operate',   defaultCollapsed: false },
  measure:   { label: 'Measure',   defaultCollapsed: false },
  configure: { label: 'Configure', defaultCollapsed: true  },
}

// ─── Quick actions ─────────────────────────────────────────────────────────────

export const quickActions: QuickAction[] = [
  {
    to: '/clients/new',
    label: '+ Borrower',
    roles: ['admin', 'loan_officer'],
    variant: 'primary',
  },
  {
    to: '/loans/new',
    label: '+ Loan',
    roles: ['admin', 'loan_officer'],
    variant: 'primary',
  },
  {
    to: '/approvals',
    label: 'Approvals',
    roles: APPROVAL_DESK_ROLES,
    variant: 'danger',
    badge: 'approvals',
  },
  {
    to: '/collections',
    label: 'Record payment',
    roles: ['admin', 'cashier', 'loan_officer', 'operations_manager'],
    variant: 'success',
  },
]

// ─── Role constants ────────────────────────────────────────────────────────────

const ALL_REPORT_ROLES = [
  'admin', 'ceo', 'finance', 'investor', 'partner', 'it',
  'operations_manager', 'area_manager', 'loan_officer', 'cashier',
]

// Same roles as the API's clients.read policy (role audit 2026-12-12: cashiers open
// client records to take payments). The client.view permission check still hides
// these pages from IT, which holds no client.view.
const BORROWER_ROLES = [
  'admin', 'ceo', 'finance', 'operations_manager', 'it', 'area_manager', 'loan_officer', 'cashier',
]

const RISK_ROLES = [
  'admin', 'finance', 'operations_manager', 'area_manager', 'loan_officer',
]

// Roles that can see anything under /stakeholders
// finance is included so they can reach the capital approval queue
const STAKEHOLDER_ROLES = [
  'admin', 'ceo', 'finance', 'investor', 'partner', 'area_manager',
]

// Roles that can read income / cashflow reports (not the capital page)
const STAKEHOLDER_REPORT_ROLES = [
  'admin', 'ceo', 'investor', 'partner', 'area_manager',
]

// Roles that can access capital transactions (submit or approve)
const CAPITAL_ROLES = [
  'admin', 'ceo', 'finance', 'investor', 'partner',
]

// ─── Nav items ────────────────────────────────────────────────────────────────

export const sidebarNavItems: SidebarNavItem[] = [
  // ── OPERATE: daily transactional work ─────────────────────────────────────
  {
    to: '/clients',
    label: 'Borrowers',
    section: 'operate',
    roles: BORROWER_ROLES,
    matchPrefixes: ['/clients', '/approvals'],
    children: [
      { to: '/clients',              label: 'All borrowers',     section: 'operate', roles: BORROWER_ROLES },
      { to: '/clients/dormant',      label: 'Dormant',           section: 'operate', roles: BORROWER_ROLES },
      { to: '/clients/reallocation', label: 'Reallocation',      section: 'operate', roles: ['admin', 'operations_manager', 'area_manager'] },
      { to: '/approvals',            label: 'Pending approvals', section: 'operate', roles: ['admin', 'finance', 'operations_manager', 'area_manager'] },
    ],
  },
  {
    to: '/loans',
    label: 'Loans',
    section: 'operate',
    roles: ['admin', 'ceo', 'finance', 'operations_manager', 'it', 'area_manager', 'loan_officer', 'cashier'],
  },
  {
    to: '/collections',
    label: 'Collections',
    section: 'operate',
    roles: ['admin', 'loan_officer', 'cashier', 'ceo', 'finance', 'operations_manager', 'it', 'area_manager'],
  },
  {
    to: '/guarantors',
    label: 'Risk & collateral',
    section: 'operate',
    roles: RISK_ROLES,
    matchPrefixes: ['/guarantors', '/collateral-assets'],
    children: [
      { to: '/guarantors',        label: 'Guarantors', section: 'operate', roles: RISK_ROLES },
      { to: '/collateral-assets', label: 'Collateral', section: 'operate', roles: RISK_ROLES },
    ],
  },

  // ── MEASURE: performance visibility ───────────────────────────────────────
  { to: '/dashboard',    label: 'Dashboard',    section: 'measure' },
  { to: '/reports',      label: 'Reports',      section: 'measure', roles: ALL_REPORT_ROLES },
  { to: '/accounting',   label: 'Accounting',   section: 'measure', roles: ['admin', 'finance', 'operations_manager'] },
  {
    to: '/mobile-money',
    label: 'Mobile money',
    section: 'measure',
    roles: ['admin', 'finance', 'operations_manager'],
    children: [
      {
        to: '/mobile-money',
        label: 'Dashboard',
        section: 'measure',
        roles: ['admin', 'finance', 'operations_manager'],
      },
      {
        to: '/mobile-money/intelligence',
        label: 'Transaction intelligence',
        section: 'measure',
        roles: ['admin', 'finance', 'operations_manager'],
      },
    ],
  },
  {
    to: '/stakeholders',
    label: 'Stakeholders',
    section: 'measure',
    roles: STAKEHOLDER_ROLES,
    matchPrefixes: ['/stakeholders'],
    children: [
      {
        to: '/stakeholders/income',
        label: 'Monthly income',
        section: 'measure',
        roles: STAKEHOLDER_REPORT_ROLES,
      },
      {
        to: '/stakeholders/cashflow',
        label: 'Cash flow',
        section: 'measure',
        roles: STAKEHOLDER_REPORT_ROLES,
      },
      {
        to: '/stakeholders/capital',
        label: 'Capital',
        section: 'measure',
        roles: CAPITAL_ROLES,
      },
    ],
  },

  // ── CONFIGURE: infrequent admin (collapsed by default) ────────────────────
  { to: '/loans/products',   label: 'Loan products', section: 'configure', roles: ['admin'] },
  { to: '/admin/users',      label: 'Users',         section: 'configure', roles: ['admin', 'it'] },
  { to: '/admin/roles',      label: 'Roles & permissions', section: 'configure', roles: ['admin', 'it'] },
  { to: '/admin/branches',   label: 'Branches',      section: 'configure', roles: ['admin'] },
  { to: '/admin/hierarchy',  label: 'Hierarchy',     section: 'configure', roles: ['admin'] },
  { to: '/admin/audit-logs', label: 'Audit logs',    section: 'configure', roles: ['admin', 'it'] },
  { to: '/search',           label: 'Search',        section: 'configure' },
  { to: '/profile',          label: 'Profile',       section: 'configure' },
]

// ─── Role filtering helpers ───────────────────────────────────────────────────

export function isSidebarItemVisibleForRole(item: SidebarNavItem, userOrRole: unknown): boolean {
  const permissionVisible = hasRequiredMenuPermission(userOrRole, item.to)
  const currentItemVisible = permissionVisible ?? (
    !Array.isArray(item.roles) || item.roles.length === 0 || hasAnyRole(userOrRole, item.roles)
  )
  const visibleChildren = Array.isArray(item.children)
    ? item.children.some((child) => isSidebarItemVisibleForRole(child, userOrRole))
    : false

  if (item.children?.length) {
    return currentItemVisible || visibleChildren
  }

  return currentItemVisible
}

export function filterSidebarItemsForRole(items: SidebarNavItem[], userOrRole: unknown): SidebarNavItem[] {
  return items
    .filter((item) => isSidebarItemVisibleForRole(item, userOrRole))
    .map((item) => ({
      ...item,
      children: Array.isArray(item.children)
        ? filterSidebarItemsForRole(item.children, userOrRole)
        : undefined,
    }))
}

export function filterQuickActionsForRole(actions: QuickAction[], userOrRole: unknown): QuickAction[] {
  return actions.filter(
    (action) => {
      const permissionVisible = hasRequiredMenuPermission(userOrRole, action.to)
      return permissionVisible ?? (!action.roles || hasAnyRole(userOrRole, action.roles))
    },
  )
}
