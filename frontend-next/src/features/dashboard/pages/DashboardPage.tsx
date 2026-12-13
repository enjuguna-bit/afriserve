import { Suspense, lazy, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { AsyncState } from '../../../components/common/AsyncState'
import { useAuth } from '../../../hooks/useAuth'
import { queryKeys } from '../../../services/queryKeys'
import { queryPolicies } from '../../../services/queryPolicies'
import { useDashboardStore } from '../../../store/dashboardStore'
import { useClients } from '../../clients/hooks/useClients'
import { resolveDashboardBranchIdFilter } from '../dashboardScope'
import {
  getArrearsReport,
  getClientSummaryReport,
  getCollectionsSummaryReport,
  getDailyCollectionsReport,
  getDisbursementsReport,
  getDuesReport,
  getPortfolioReport,
  getReportFilterOptions,
} from '../../../services/reportService'
import { listPendingApprovalLoans } from '../../../services/loanService'
import { formatCount, formatMoney } from '../../../utils/numberFormatting'
import styles from './DashboardPage.module.css'
import { DashboardMetricCard, type DashboardFilterParams } from '../components/DashboardMetricCard'
import { branchOptionLabel } from '../../../utils/ownership'

const DashboardScaffoldPanels = lazy(() => import('../components/DashboardScaffoldPanels').then((module) => ({ default: module.DashboardScaffoldPanels })))
const BUSINESS_TIME_ZONE = 'Africa/Nairobi'
const BUSINESS_TIME_ZONE_OFFSET_MS = 3 * 60 * 60 * 1000

type SummaryPayload = Record<string, unknown>
type DashboardFilterOptionsPayload = {
  offices?: Array<{
    id: number | string
    name: string
    code?: string | null
    scopeType?: string | null
    ownershipType?: string | null
    organizationName?: string | null
  }>
  agents?: Array<{
    id: number | string
    name: string
    role?: string | null
    branchId?: number | null
    branchName?: string | null
  }>
  scope?: {
    branchId?: number | null
  }
  ui?: {
    officeLabel?: string | null
    agentLabel?: string | null
  }
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value || 0))
}

function formatPercent(value: number) {
  return `${(Number(value || 0) * 100).toFixed(2)}%`
}

function formatBusinessDateInputValue(value: Date) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: BUSINESS_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(value)

  const year = parts.find((part) => part.type === 'year')?.value
  const month = parts.find((part) => part.type === 'month')?.value
  const day = parts.find((part) => part.type === 'day')?.value

  if (!year || !month || !day) {
    return ''
  }

  return `${year}-${month}-${day}`
}

function buildDashboardReportFilterParams({
  reportId,
  categoryId,
  datePreset,
  customDateFrom,
  customDateTo,
  dateFrom,
  dateTo,
  officeId,
  officerId,
  extraParams,
}: {
  reportId: string
  categoryId: string
  datePreset?: string
  customDateFrom?: string
  customDateTo?: string
  dateFrom?: string
  dateTo?: string
  officeId?: number | null
  officerId?: number | null
  extraParams?: DashboardFilterParams
}): DashboardFilterParams {
  return {
    reportId,
    categoryId,
    autoload: '1',
    ...(datePreset ? { datePreset } : {}),
    ...(customDateFrom ? { customDateFrom } : {}),
    ...(customDateTo ? { customDateTo } : {}),
    ...(dateFrom ? { dateFrom } : {}),
    ...(dateTo ? { dateTo } : {}),
    ...(typeof officeId === 'number' && officeId > 0 ? { officeId } : {}),
    ...(typeof officerId === 'number' && officerId > 0 ? { officerIds: officerId } : {}),
    ...(extraParams || {}),
  }
}

function buildDashboardListFilterParams({
  branchId,
  officerId,
  extraParams,
}: {
  branchId?: number | null
  officerId?: number | null
  extraParams?: DashboardFilterParams
}): DashboardFilterParams {
  return {
    ...(typeof branchId === 'number' && branchId > 0 ? { branchId } : {}),
    ...(typeof officerId === 'number' && officerId > 0 ? { officerId } : {}),
    ...(extraParams || {}),
  }
}
function startOfDayIso(now: Date) {
  const businessDate = new Date(now.getTime() + BUSINESS_TIME_ZONE_OFFSET_MS)
  businessDate.setUTCHours(0, 0, 0, 0)
  return new Date(businessDate.getTime() - BUSINESS_TIME_ZONE_OFFSET_MS).toISOString()
}

function startOfMonthIso(now: Date) {
  const businessDate = new Date(now.getTime() + BUSINESS_TIME_ZONE_OFFSET_MS)
  businessDate.setUTCDate(1)
  businessDate.setUTCHours(0, 0, 0, 0)
  return new Date(businessDate.getTime() - BUSINESS_TIME_ZONE_OFFSET_MS).toISOString()
}

function toPositiveNumber(value: number | string | null | undefined) {
  const parsed = Number(value || 0)
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null
}

function getFocusableElements(container: HTMLElement | null) {
  if (!container) {
    return []
  }

  return Array.from(container.querySelectorAll<HTMLElement>(
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
  ))
}

export function DashboardPage() {
  const { user } = useAuth()
  const [searchParams, setSearchParams] = useSearchParams()
  const [selectedOfficeId, setSelectedOfficeId] = useState('')
  const [selectedOfficerId, setSelectedOfficerId] = useState('')
  const [draftOfficeId, setDraftOfficeId] = useState('')
  const [draftOfficerId, setDraftOfficerId] = useState('')
  const isFilterOpen = useDashboardStore((state) => state.isFilterOpen)
  const openFilter = useDashboardStore((state) => state.openFilter)
  const closeFilter = useDashboardStore((state) => state.closeFilter)
  const filterTriggerRef = useRef<HTMLButtonElement | null>(null)
  const filterModalRef = useRef<HTMLDivElement | null>(null)
  const lastFocusedElementRef = useRef<HTMLElement | null>(null)
  const [now, setNow] = useState(() => new Date())
  const todayStart = useMemo(() => startOfDayIso(now), [now])
  const monthStart = useMemo(() => startOfMonthIso(now), [now])
  const nowIso = useMemo(() => now.toISOString(), [now])
  const normalizedRole = String(user?.role || '').trim().toLowerCase()
  const normalizedRoles = new Set(
    [user?.role, ...(Array.isArray(user?.roles) ? user.roles : []), ...(Array.isArray(user?.authorization_roles) ? user.authorization_roles : [])]
      .map((role) => String(role || '').trim().toLowerCase())
      .filter(Boolean),
  )
  const effectivePermissionSet = new Set(Array.isArray(user?.permissions) ? user.permissions : [])
  const canReadClientDirectory = Array.isArray(user?.permissions)
    ? effectivePermissionSet.has('client.view')
    : [
    'admin', 'ceo', 'finance', 'operations_manager', 'branch_manager', 'it', 'area_manager', 'loan_officer',
    ].some((role) => normalizedRoles.has(role))
  const canReadLoanRecords = Array.isArray(user?.permissions)
    ? effectivePermissionSet.has('loan.view')
    : [
    'admin', 'ceo', 'finance', 'operations_manager', 'branch_manager', 'it', 'area_manager', 'loan_officer', 'cashier',
    ].some((role) => normalizedRoles.has(role))
  const isPortfolioViewer = ['investor', 'partner'].some((role) => normalizedRoles.has(role))
  const isBranchScopedManager = normalizedRoles.has('operations_manager')
  const isBranchManager = isBranchScopedManager || normalizedRoles.has('admin')
  const canSwitchDashboardContext = isBranchManager || isPortfolioViewer

  useEffect(() => {
    function refreshDates() {
      if (document.visibilityState === 'visible') {
        setNow(new Date())
      }
    }
    document.addEventListener('visibilitychange', refreshDates)
    return () => document.removeEventListener('visibilitychange', refreshDates)
  }, [])

  const dashboardFilterOptionsQuery = useQuery({
    queryKey: queryKeys.reports.filterOptions({ agentRole: 'loan_officer' }),
    queryFn: () => getReportFilterOptions({ agentRole: 'loan_officer' }),
    enabled: canSwitchDashboardContext,
    ...queryPolicies.report,
  })

  const dashboardFilterOptions = dashboardFilterOptionsQuery.data as DashboardFilterOptionsPayload | undefined
  const normalizedFilterOptions = useMemo(() => {
    const serverOffices = Array.isArray(dashboardFilterOptions?.offices) ? dashboardFilterOptions.offices : []
    const branchOffices = serverOffices.filter((entry) => String(entry.scopeType || '').toLowerCase() === 'branch')
    const offices = isPortfolioViewer && branchOffices.length > 1
      ? [{ id: 'all-assigned', name: 'All assigned branches', scopeType: 'overall' }, ...branchOffices]
      : serverOffices
    return {
    offices,
    agents: Array.isArray(dashboardFilterOptions?.agents) ? dashboardFilterOptions.agents : [],
    officeLabel: dashboardFilterOptions?.ui?.officeLabel || 'Office',
    agentLabel: dashboardFilterOptions?.ui?.agentLabel || 'Agent',
    scopedBranchId: toPositiveNumber(dashboardFilterOptions?.scope?.branchId),
  }
  }, [dashboardFilterOptions, isPortfolioViewer])
  const { offices, agents, officeLabel, agentLabel, scopedBranchId } = normalizedFilterOptions
  const fallbackOfficeId = useMemo(() => {
    if (isPortfolioViewer) {
      if (offices.some((entry) => String(entry.id) === 'all-assigned')) return 'all-assigned'
      return String(offices.find((entry) => String(entry.scopeType || '').toLowerCase() === 'branch')?.id || '')
    }
    if (!isBranchManager || offices.length === 0) {
      return ''
    }

    const preferredOffice = offices.find((entry) => (
      String(entry.scopeType || '').trim().toLowerCase() === 'branch'
      && toPositiveNumber(entry.id) === scopedBranchId
    ))

    return String(preferredOffice?.id ?? offices[0].id ?? '')
  }, [isBranchManager, isPortfolioViewer, offices, scopedBranchId])
  // Re-derive the selected office/officer from the URL whenever the URL, the available
  // offices or the fallback actually change. Done during render keyed on those values
  // (instead of an effect) to avoid a cascading render; a refetch that returns the same
  // offices no longer resets the user's selection.
  const officeSelectionSyncKey = `${fallbackOfficeId}|${offices.map((entry) => String(entry.id)).join(',')}|${searchParams.toString()}`
  const [syncedOfficeSelectionKey, setSyncedOfficeSelectionKey] = useState<string | null>(null)
  if (syncedOfficeSelectionKey !== officeSelectionSyncKey) {
    setSyncedOfficeSelectionKey(officeSelectionSyncKey)
    const requestedBranchId = String(searchParams.get('branchId') || '')
    const requestedScope = String(searchParams.get('dashboardScope') || '')
    if (requestedBranchId && offices.some((entry) => String(entry.id) === requestedBranchId)) {
      setSelectedOfficeId(requestedBranchId)
    } else if (requestedScope === 'all' && offices.some((entry) => String(entry.id) === 'all-assigned')) {
      setSelectedOfficeId('all-assigned')
    } else {
      setSelectedOfficeId(fallbackOfficeId)
    }
    setSelectedOfficerId(String(searchParams.get('officerId') || ''))
  }
  const effectiveSelectedOfficeId = selectedOfficeId && offices.some((entry) => String(entry.id) === String(selectedOfficeId))
    ? selectedOfficeId
    : (searchParams.get('dashboardScope') === 'all' && offices.some((entry) => String(entry.id) === 'all-assigned')
      ? 'all-assigned'
      : (toPositiveNumber(searchParams.get('branchId')) && offices.some((entry) => String(entry.id) === searchParams.get('branchId'))
        ? String(searchParams.get('branchId'))
        : fallbackOfficeId))

  const selectedOffice = useMemo(
    () => offices.find((entry) => String(entry.id) === String(effectiveSelectedOfficeId)) || null,
    [effectiveSelectedOfficeId, offices],
  )

  const availableAgents = useMemo(() => {
    const officeScopeType = String(selectedOffice?.scopeType || '').trim().toLowerCase()
    if (officeScopeType !== 'branch') {
      return agents
    }

    const branchId = toPositiveNumber(selectedOffice?.id)
    if (!branchId) {
      return agents
    }

    return agents.filter((entry) => toPositiveNumber(entry.branchId) === branchId)
  }, [agents, selectedOffice])

  const effectiveDraftOfficeId = draftOfficeId && offices.some((entry) => String(entry.id) === String(draftOfficeId))
    ? draftOfficeId
    : effectiveSelectedOfficeId
  const draftSelectedOffice = useMemo(
    () => offices.find((entry) => String(entry.id) === String(effectiveDraftOfficeId)) || null,
    [effectiveDraftOfficeId, offices],
  )

  const draftAvailableAgents = useMemo(() => {
    const officeScopeType = String(draftSelectedOffice?.scopeType || '').trim().toLowerCase()
    if (officeScopeType !== 'branch') {
      return agents
    }

    const branchId = toPositiveNumber(draftSelectedOffice?.id)
    if (!branchId) {
      return agents
    }

    return agents.filter((entry) => toPositiveNumber(entry.branchId) === branchId)
  }, [agents, draftSelectedOffice])

  const effectiveSelectedOfficerId = selectedOfficerId && availableAgents.some((entry) => String(entry.id) === String(selectedOfficerId))
    ? selectedOfficerId
    : ''
  const effectiveDraftOfficerId = draftOfficerId && draftAvailableAgents.some((entry) => String(entry.id) === String(draftOfficerId))
    ? draftOfficerId
    : ''
  const selectedOfficeScopeType = String(selectedOffice?.scopeType || '').trim().toLowerCase()
  const isOverallOfficeScope = selectedOfficeScopeType === 'overall'
  const branchIdFilter = canSwitchDashboardContext
    ? resolveDashboardBranchIdFilter({
      normalizedRole,
      selectedOffice,
      userBranchId: user?.branch_id,
    })
    : undefined
  const officerIdFilter = toPositiveNumber(effectiveSelectedOfficerId) ?? undefined
  const reportParams = useMemo(() => ({
    ...(branchIdFilter ? { branchId: branchIdFilter } : {}),
    ...(officerIdFilter ? { officerId: officerIdFilter } : {}),
  }), [branchIdFilter, officerIdFilter])

  const activeAgent = useMemo(
    () => availableAgents.find((entry) => String(entry.id) === String(effectiveSelectedOfficerId)) || null,
    [availableAgents, effectiveSelectedOfficerId],
  )
  const canFilterDashboard = isBranchManager && agents.length > 0 && !isBranchScopedManager
  const canSwitchOfficerDirectly = isBranchScopedManager && agents.length > 0
  const canSelectInvestorBranch = isPortfolioViewer && offices.filter((entry) => String(entry.scopeType || '').toLowerCase() === 'branch').length > 1
  const dashboardModeLabel = activeAgent
    ? `${activeAgent.name} dashboard`
    : (isPortfolioViewer || isOverallOfficeScope ? 'Portfolio dashboard' : 'Branch dashboard')
  const loadingText = activeAgent
    ? 'Loading officer dashboard...'
    : (isPortfolioViewer
      ? 'Loading portfolio dashboard...'
      : (isBranchManager
        ? (isOverallOfficeScope ? 'Loading portfolio dashboard...' : 'Loading branch dashboard...')
        : 'Loading dashboard...'))
  const errorText = activeAgent
    ? 'Unable to load officer dashboard.'
    : (isPortfolioViewer
      ? 'Unable to load portfolio dashboard.'
      : (isBranchManager
        ? (isOverallOfficeScope ? 'Unable to load portfolio dashboard.' : 'Unable to load branch dashboard.')
        : 'Unable to load dashboard.'))

  const clientsQuery = useClients({
    limit: 1,
    offset: 0,
    sortBy: 'id',
    sortOrder: 'desc',
    ...(branchIdFilter ? { branchId: branchIdFilter } : {}),
    ...(officerIdFilter ? { officerId: officerIdFilter } : {}),
  }, canReadClientDirectory)
  const portfolioQuery = useQuery({
    queryKey: ['dashboard', 'portfolio', reportParams],
    queryFn: () => getPortfolioReport(reportParams),
    ...queryPolicies.report,
  })
  const monthlyClientSummaryQuery = useQuery({
    queryKey: ['dashboard', 'clients-summary', monthStart, nowIso, reportParams],
    queryFn: () => getClientSummaryReport({ dateFrom: monthStart, dateTo: nowIso, ...reportParams }),
    ...queryPolicies.report,
  })
  const monthlyDisbursementsQuery = useQuery({
    queryKey: ['dashboard', 'disbursements', 'month', monthStart, nowIso, reportParams],
    queryFn: () => getDisbursementsReport({ dateFrom: monthStart, dateTo: nowIso, ...reportParams }),
    ...queryPolicies.report,
  })
  const dailyDisbursementsQuery = useQuery({
    queryKey: ['dashboard', 'disbursements', 'today', todayStart, nowIso, reportParams],
    queryFn: () => getDisbursementsReport({ dateFrom: todayStart, dateTo: nowIso, ...reportParams }),
    ...queryPolicies.report,
  })
  const collectionsSummaryQuery = useQuery({
    queryKey: ['dashboard', 'collections-summary', todayStart, nowIso, reportParams],
    queryFn: () => getCollectionsSummaryReport({ dateFrom: todayStart, dateTo: nowIso, ...reportParams }),
    ...queryPolicies.report,
  })
  const collectionsTodayQuery = useQuery({
    queryKey: ['dashboard', 'daily-collections', todayStart, nowIso, reportParams],
    queryFn: () => getDailyCollectionsReport({ dateFrom: todayStart, dateTo: nowIso, ...reportParams }),
    ...queryPolicies.report,
  })
  const duesQuery = useQuery({
    queryKey: ['dashboard', 'dues', todayStart, nowIso, reportParams],
    queryFn: () => getDuesReport({ dateFrom: todayStart, dateTo: nowIso, ...reportParams }),
    ...queryPolicies.report,
  })
  const arrearsQuery = useQuery({
    queryKey: ['dashboard', 'arrears', reportParams],
    queryFn: () => getArrearsReport(reportParams),
    ...queryPolicies.report,
  })
  const pendingApprovalsQuery = useQuery({
    queryKey: ['dashboard', 'pending-approvals', branchIdFilter],
    queryFn: () => listPendingApprovalLoans({
      limit: 1,
      ...(branchIdFilter ? { branchId: branchIdFilter } : {}),
    }),
    enabled: isBranchManager || normalizedRole === 'admin',
    ...queryPolicies.report,
  })

  const isLoading = (
    (canReadClientDirectory && clientsQuery.isLoading)
    || portfolioQuery.isLoading
    || monthlyClientSummaryQuery.isLoading
    || monthlyDisbursementsQuery.isLoading
    || dailyDisbursementsQuery.isLoading
    || collectionsSummaryQuery.isLoading
    || collectionsTodayQuery.isLoading
    || duesQuery.isLoading
    || arrearsQuery.isLoading
  )
  const isError = (
    (canReadClientDirectory && clientsQuery.isError)
    || portfolioQuery.isError
    || monthlyClientSummaryQuery.isError
    || monthlyDisbursementsQuery.isError
    || dailyDisbursementsQuery.isError
    || collectionsSummaryQuery.isError
    || collectionsTodayQuery.isError
    || duesQuery.isError
    || arrearsQuery.isError
  )

  const portfolio = portfolioQuery.data
  const monthlyClientSummary = (monthlyClientSummaryQuery.data as { summary?: SummaryPayload } | undefined)?.summary || {}
  const monthlyDisbursementsSummary = (monthlyDisbursementsQuery.data as { summary?: SummaryPayload } | undefined)?.summary || {}
  const dailyDisbursementsSummary = (dailyDisbursementsQuery.data as { summary?: SummaryPayload } | undefined)?.summary || {}
  const collectionsSummary = (collectionsSummaryQuery.data as { summary?: SummaryPayload } | undefined)?.summary || {}
  const dailyCollections = (collectionsTodayQuery.data as { dailyCollections?: Array<Record<string, unknown>> } | undefined)?.dailyCollections || []
  const duesPayload = duesQuery.data as {
    duesInPeriod?: SummaryPayload
    alreadyOverdueBeforePeriod?: SummaryPayload
  } | undefined
  const arrearsSummary = (arrearsQuery.data as { summary?: SummaryPayload } | undefined)?.summary || {}

  const borrowerCount = canReadClientDirectory
    ? Number(clientsQuery.data?.paging.total || 0)
    : Number(monthlyClientSummary.active_borrowers || monthlyClientSummary.total_active_clients || 0)
  const activeLoans = Number(portfolio?.active_loans || 0)
  const outstandingBalance = Number(portfolio?.outstanding_balance || 0)
  const monthlyNewCustomers = Number(monthlyClientSummary.new_clients_registered || 0)
  const monthlyDeclinedLoans = Number(monthlyClientSummary.declined_loans || monthlyClientSummary.declined_loans_in_period || 0)
  const monthlyDisbursedLoans = Number(monthlyDisbursementsSummary.total_loans || 0)
  const monthlyNewDisbursements = Number(monthlyDisbursementsSummary.new_client_loans || 0)
  const monthlyRepeatDisbursements = Number(monthlyDisbursementsSummary.repeat_client_loans || 0)
  const dailyDisbursedLoans = Number(dailyDisbursementsSummary.total_loans || 0)
  const dailyNewDisbursements = Number(dailyDisbursementsSummary.new_client_loans || 0)
  const dailyRepeatDisbursements = Number(dailyDisbursementsSummary.repeat_client_loans || 0)
  const overdueAmount = Number(portfolio?.overdue_amount || 0)
  const writtenOffBalance = Number(portfolio?.written_off_balance || 0)
  const scheduledDueToday = Number(
    duesPayload?.duesInPeriod?.total_scheduled_amount
    ?? duesPayload?.duesInPeriod?.expected_amount
    ?? 0,
  )
  // Today's dues still unpaid = total scheduled for today - amount collected for today's dues.
  // This ensures: Scheduled Due = Collected + Still Unpaid (clean accounting)
  const collectionsToday = dailyCollections.reduce((sum, row) => sum + Number(row.current_due_collected || 0), 0)
  const scheduledDueStillUnpaid = Math.max(0, scheduledDueToday - collectionsToday)
  const arrearsCollectedToday = dailyCollections.reduce((sum, row) => sum + Number(row.arrears_collected || 0), 0)
  const collectionCoverage = scheduledDueToday > 0 ? Math.min(1, collectionsToday / scheduledDueToday) : 0
  const repaidLoanCount = Number(collectionsSummary.loans_with_repayments || collectionsSummary.unique_loans || 0)
  const totalArrears = Number(arrearsSummary.pre_npl_arrears_amount || arrearsSummary.total_arrears_amount || overdueAmount)
  const par1Balance = Number(arrearsSummary.par1_balance ?? 0)
  const par30Balance = Number(arrearsSummary.par30_balance ?? 0)
  const par60Balance = Number(arrearsSummary.par60_balance || 0)
  const par90Balance = Number(arrearsSummary.par90_balance || 0)
  const nplBalance = Number(arrearsSummary.npl_balance || 0)
  const nplLoanCount = Number(arrearsSummary.npl_count || 0)
  const portfolioAtRiskBalance = Number(arrearsSummary.at_risk_balance ?? par1Balance)
  const par1RatioFallback = outstandingBalance > 0 ? par1Balance / outstandingBalance : 0
  const par30RatioFallback = outstandingBalance > 0 ? par30Balance / outstandingBalance : 0
  const par60RatioFallback = outstandingBalance > 0 ? par60Balance / outstandingBalance : 0
  const par90RatioFallback = outstandingBalance > 0 ? par90Balance / outstandingBalance : 0
  const nplRatioFallback = outstandingBalance > 0 ? nplBalance / outstandingBalance : 0
  const portfolioAtRiskRatioFallback = outstandingBalance > 0 ? portfolioAtRiskBalance / outstandingBalance : 0
  const par1Ratio = Number(arrearsSummary.par1_ratio ?? par1RatioFallback)
  const par30Ratio = Number(arrearsSummary.par30_ratio ?? par30RatioFallback)
  const par60Ratio = Number(arrearsSummary.par60_ratio ?? par60RatioFallback)
  const par90Ratio = Number(arrearsSummary.par90_ratio ?? par90RatioFallback)
  const nplRatio = Number(arrearsSummary.npl_ratio ?? nplRatioFallback)
  const portfolioAtRiskRatio = Number(arrearsSummary.at_risk_ratio ?? portfolioAtRiskRatioFallback)
  const writeOffOrNplTotal = nplBalance + writtenOffBalance
  const pendingApprovalsCount = Number(pendingApprovalsQuery.data?.paging?.total || 0)
  const todayBusinessDate = useMemo(() => formatBusinessDateInputValue(now), [now])
  const monthStartBusinessDate = useMemo(() => formatBusinessDateInputValue(new Date(monthStart)), [monthStart])
  const dashboardListFilterParams = useMemo(() => (
    buildDashboardListFilterParams({
      branchId: branchIdFilter,
      officerId: officerIdFilter,
    })
  ), [branchIdFilter, officerIdFilter])
  const activePortfolioFilterParams = useMemo(() => (
    buildDashboardListFilterParams({
      branchId: branchIdFilter,
      officerId: officerIdFilter,
      extraParams: { statusGroup: 'active_portfolio' },
    })
  ), [branchIdFilter, officerIdFilter])
  const rejectedLoansFilterParams = useMemo(() => (
    buildDashboardListFilterParams({
      branchId: branchIdFilter,
      officerId: officerIdFilter,
      extraParams: { status: 'rejected' },
    })
  ), [branchIdFilter, officerIdFilter])
  const arrearsLoansFilterParams = useMemo(() => (
    buildDashboardListFilterParams({
      branchId: branchIdFilter,
      officerId: officerIdFilter,
      extraParams: { workflowStage: 'arrears' },
    })
  ), [branchIdFilter, officerIdFilter])
  const collectionsDueTodayReportFilterParams = useMemo(() => (
    buildDashboardReportFilterParams({
      reportId: 'collections-dues',
      categoryId: 'collections',
      datePreset: 'custom_range',
      customDateFrom: todayBusinessDate,
      customDateTo: todayBusinessDate,
      dateFrom: todayStart,
      dateTo: nowIso,
      officeId: branchIdFilter,
      officerId: officerIdFilter,
    })
  ), [branchIdFilter, nowIso, officerIdFilter, todayBusinessDate, todayStart])
  const collectionsTodayReportFilterParams = useMemo(() => (
    buildDashboardReportFilterParams({
      reportId: 'collections-summary',
      categoryId: 'collections',
      datePreset: 'custom_range',
      customDateFrom: todayBusinessDate,
      customDateTo: todayBusinessDate,
      dateFrom: todayStart,
      dateTo: nowIso,
      officeId: branchIdFilter,
      officerId: officerIdFilter,
    })
  ), [branchIdFilter, nowIso, officerIdFilter, todayBusinessDate, todayStart])
  const monthlyCustomersReportFilterParams = useMemo(() => (
    buildDashboardReportFilterParams({
      reportId: 'operations-customers',
      categoryId: 'operations',
      datePreset: 'custom_range',
      customDateFrom: monthStartBusinessDate,
      customDateTo: todayBusinessDate,
      dateFrom: monthStart,
      dateTo: nowIso,
      officeId: branchIdFilter,
      officerId: officerIdFilter,
    })
  ), [branchIdFilter, monthStart, monthStartBusinessDate, nowIso, officerIdFilter, todayBusinessDate])
  const portfolioReportFilterParams = useMemo(() => (
    buildDashboardReportFilterParams({
      reportId: 'operations-olb',
      categoryId: 'operations',
      officeId: branchIdFilter,
      officerId: officerIdFilter,
    })
  ), [branchIdFilter, officerIdFilter])
  const monthlyDisbursementsReportFilterParams = useMemo(() => (
    buildDashboardReportFilterParams({
      reportId: 'operations-disbursement',
      categoryId: 'operations',
      datePreset: 'custom_range',
      customDateFrom: monthStartBusinessDate,
      customDateTo: todayBusinessDate,
      dateFrom: monthStart,
      dateTo: nowIso,
      officeId: branchIdFilter,
      officerId: officerIdFilter,
    })
  ), [branchIdFilter, monthStart, monthStartBusinessDate, nowIso, officerIdFilter, todayBusinessDate])
  const todayDisbursementsReportFilterParams = useMemo(() => (
    buildDashboardReportFilterParams({
      reportId: 'operations-disbursement',
      categoryId: 'operations',
      datePreset: 'custom_range',
      customDateFrom: todayBusinessDate,
      customDateTo: todayBusinessDate,
      dateFrom: todayStart,
      dateTo: nowIso,
      officeId: branchIdFilter,
      officerId: officerIdFilter,
    })
  ), [branchIdFilter, nowIso, officerIdFilter, todayBusinessDate, todayStart])
  const arrearsCollectedTodayReportFilterParams = useMemo(() => (
    buildDashboardReportFilterParams({
      reportId: 'collections-summary',
      categoryId: 'collections',
      datePreset: 'custom_range',
      customDateFrom: todayBusinessDate,
      customDateTo: todayBusinessDate,
      dateFrom: todayStart,
      dateTo: nowIso,
      officeId: branchIdFilter,
      officerId: officerIdFilter,
      extraParams: {
        collectionFocus: 'arrears_only',
      },
    })
  ), [branchIdFilter, nowIso, officerIdFilter, todayBusinessDate, todayStart])
  const arrearsReportFilterParams = useMemo(() => (
    buildDashboardReportFilterParams({
      reportId: 'operations-red-flag',
      categoryId: 'operations',
      datePreset: 'custom_range',
      customDateFrom: todayBusinessDate,
      customDateTo: todayBusinessDate,
      officeId: branchIdFilter,
      officerId: officerIdFilter,
    })
  ), [branchIdFilter, officerIdFilter, todayBusinessDate])
  const par1ArrearsReportFilterParams = useMemo(() => (
    buildDashboardReportFilterParams({
      reportId: 'operations-red-flag',
      categoryId: 'operations',
      datePreset: 'custom_range',
      customDateFrom: todayBusinessDate,
      customDateTo: todayBusinessDate,
      officeId: branchIdFilter,
      officerId: officerIdFilter,
      extraParams: { minimumDaysPastDue: '1' },
    })
  ), [branchIdFilter, officerIdFilter, todayBusinessDate])
  const par30ArrearsReportFilterParams = useMemo(() => (
    buildDashboardReportFilterParams({
      reportId: 'operations-red-flag',
      categoryId: 'operations',
      datePreset: 'custom_range',
      customDateFrom: todayBusinessDate,
      customDateTo: todayBusinessDate,
      officeId: branchIdFilter,
      officerId: officerIdFilter,
      extraParams: { minimumDaysPastDue: '30' },
    })
  ), [branchIdFilter, officerIdFilter, todayBusinessDate])
  const par60ArrearsReportFilterParams = useMemo(() => (
    buildDashboardReportFilterParams({
      reportId: 'operations-red-flag',
      categoryId: 'operations',
      datePreset: 'custom_range',
      customDateFrom: todayBusinessDate,
      customDateTo: todayBusinessDate,
      officeId: branchIdFilter,
      officerId: officerIdFilter,
      extraParams: { minimumDaysPastDue: '60' },
    })
  ), [branchIdFilter, officerIdFilter, todayBusinessDate])
  const par90ArrearsReportFilterParams = useMemo(() => (
    buildDashboardReportFilterParams({
      reportId: 'operations-red-flag',
      categoryId: 'operations',
      datePreset: 'custom_range',
      customDateFrom: todayBusinessDate,
      customDateTo: todayBusinessDate,
      officeId: branchIdFilter,
      officerId: officerIdFilter,
      extraParams: { minimumDaysPastDue: '90' },
    })
  ), [branchIdFilter, officerIdFilter, todayBusinessDate])
  const highRiskArrearsReportFilterParams = useMemo(() => (
    buildDashboardReportFilterParams({
      reportId: 'operations-red-flag',
      categoryId: 'operations',
      datePreset: 'custom_range',
      customDateFrom: todayBusinessDate,
      customDateTo: todayBusinessDate,
      officeId: branchIdFilter,
      officerId: officerIdFilter,
      extraParams: { agingBucket: '91_plus' },
    })
  ), [branchIdFilter, officerIdFilter, todayBusinessDate])
  const scaffoldShortcutTargets = useMemo(() => ({
    par1: {
      destinationRoute: '/reports',
      filterParams: par1ArrearsReportFilterParams,
      ariaLabel: 'Open arrears report for PAR 1+ accounts in this dashboard scope',
    },
    par30: {
      destinationRoute: '/reports',
      filterParams: par30ArrearsReportFilterParams,
      ariaLabel: 'Open Customer arrears Report for PAR 30 accounts in this dashboard scope',
    },
    par60: {
      destinationRoute: '/reports',
      filterParams: par60ArrearsReportFilterParams,
      ariaLabel: 'Open Customer arrears Report for PAR 60 accounts in this dashboard scope',
    },
    par90: {
      destinationRoute: '/reports',
      filterParams: par90ArrearsReportFilterParams,
      ariaLabel: 'Open Customer arrears Report for PAR 90 accounts in this dashboard scope',
    },
    npl: {
      destinationRoute: '/reports',
      filterParams: highRiskArrearsReportFilterParams,
      ariaLabel: 'Open Customer arrears Report for NPL accounts in this dashboard scope',
    },
    totalArrears: {
      destinationRoute: '/reports',
      filterParams: arrearsReportFilterParams,
      ariaLabel: 'Open Customer arrears Report for borrowers in arrears for this dashboard scope',
    },
    overdueInstallments: {
      destinationRoute: '/loans',
      filterParams: arrearsLoansFilterParams,
      ariaLabel: 'Open loan facilities with overdue installments for this dashboard scope',
    },
    nplLoans: {
      destinationRoute: '/reports',
      filterParams: highRiskArrearsReportFilterParams,
      ariaLabel: 'Open Customer arrears Report for non-performing loans in this dashboard scope',
    },
    nplAndWrittenOff: {
      destinationRoute: '/reports',
      filterParams: highRiskArrearsReportFilterParams,
      ariaLabel: 'Open the highest-risk arrears report for this dashboard scope',
    },
    collectionsDueToday: {
      destinationRoute: '/reports',
      filterParams: collectionsDueTodayReportFilterParams,
      ariaLabel: 'Open Loans Due Report for customers due today in this dashboard scope',
    },
    collectionsToday: {
      destinationRoute: '/reports',
      filterParams: collectionsTodayReportFilterParams,
      ariaLabel: 'Open Collections Report for payments received today in this dashboard scope',
    },
    unpaidDues: {
      destinationRoute: '/reports',
      filterParams: collectionsDueTodayReportFilterParams,
      ariaLabel: 'Open Loans Due Report for unpaid dues in this dashboard scope',
    },
    repayments: {
      destinationRoute: '/reports',
      filterParams: collectionsTodayReportFilterParams,
      ariaLabel: "Open Collections Report for today's repayments in this dashboard scope",
    },
  }), [
    arrearsLoansFilterParams,
    arrearsReportFilterParams,
    collectionsDueTodayReportFilterParams,
    collectionsTodayReportFilterParams,
    highRiskArrearsReportFilterParams,
    par1ArrearsReportFilterParams,
    par30ArrearsReportFilterParams,
    par60ArrearsReportFilterParams,
    par90ArrearsReportFilterParams,
  ])
  const dashboardScaffoldShortcutTargets = isPortfolioViewer
    ? {
      ...scaffoldShortcutTargets,
      overdueInstallments: {
        ...scaffoldShortcutTargets.overdueInstallments,
        destinationRoute: undefined,
      },
    }
    : scaffoldShortcutTargets
  const branchLabel = activeAgent?.branchName
    || (String(selectedOffice?.scopeType || '').toLowerCase() === 'branch' ? selectedOffice?.name : null)
    || (isPortfolioViewer ? 'All assigned branches' : null)
    || user?.branch_name
    || 'Assigned branch'
  const heroHeadline = activeAgent
    ? activeAgent.name
    : (selectedOffice?.name || (isBranchManager ? branchLabel : (isPortfolioViewer ? 'Investor portfolio' : 'Dashboard')))

  const heroSubtitle = activeAgent
    ? `${branchLabel} - ${activeAgent.name}`
    : dashboardModeLabel
  const overdueInstallments = Number(portfolio?.overdue_installments || 0)
  const parRatioClass = portfolioAtRiskRatio >= 0.1
    ? styles.textRed
    : portfolioAtRiskRatio >= 0.05
      ? styles.textAmber
      : styles.textGreen
  const coverageClass = collectionCoverage >= 1
    ? styles.textGreen
    : collectionCoverage >= 0.6
      ? styles.textAmber
      : styles.textRed
  const unpaidDuesClass = scheduledDueStillUnpaid > 0 ? styles.textAmber : styles.textGreen
  const attentionItems = [
    { key: 'par', text: `PAR 1+ at ${formatPercent(portfolioAtRiskRatio)}`, toneClass: parRatioClass },
    { key: 'coverage', text: `Coverage ${formatPercent(collectionCoverage)}`, toneClass: coverageClass },
    ...(scheduledDueStillUnpaid > 0 ? [{ key: 'unpaid', text: `${formatMoney(scheduledDueStillUnpaid)} unpaid today`, toneClass: styles.textAmber }] : []),
    ...(overdueInstallments > 0 ? [{ key: 'overdue', text: `${formatCount(overdueInstallments)} overdue instalments`, toneClass: styles.textAmber }] : []),
    ...(nplLoanCount > 0 ? [{ key: 'npl', text: `${formatCount(nplLoanCount)} NPL loans`, toneClass: styles.textRed }] : []),
    ...(pendingApprovalsCount > 0 ? [{ key: 'approvals', text: `${formatCount(pendingApprovalsCount)} awaiting approval`, toneClass: '' }] : []),
  ]
  const vitalSignCards = [
    {
      label: 'PAR ratio',
      value: formatPercent(portfolioAtRiskRatio),
      meta: `${formatMoney(portfolioAtRiskBalance)} at risk`,
      destinationRoute: '/reports',
      filterParams: arrearsReportFilterParams,
      ariaLabel: 'Open the highest-priority arrears report for this dashboard scope',
      toneClass: parRatioClass,
    },
    {
      label: 'Coverage',
      value: formatPercent(collectionCoverage),
      meta: scheduledDueToday > 0
        ? `Ksh ${formatCurrency(collectionsToday)} collected of Ksh ${formatCurrency(scheduledDueToday)} due`
        : 'No scheduled dues today',
      destinationRoute: '/reports',
      filterParams: collectionsDueTodayReportFilterParams,
      ariaLabel: 'Open the collections due report used for today coverage',
      toneClass: coverageClass,
    },
    {
      label: 'Unpaid dues',
      value: formatMoney(scheduledDueStillUnpaid),
      meta: scheduledDueStillUnpaid > 0
        ? `${repaidLoanCount} repayment${repaidLoanCount === 1 ? '' : 's'} posted today`
        : 'All scheduled dues cleared',
      destinationRoute: '/reports',
      filterParams: collectionsDueTodayReportFilterParams,
      ariaLabel: 'Open the loans due report for today unpaid dues',
      toneClass: unpaidDuesClass,
    },
    {
      label: 'Active loans',
      value: String(activeLoans),
      meta: `OLB ${formatMoney(outstandingBalance)}`,
      destinationRoute: isPortfolioViewer ? '/reports' : (canReadLoanRecords ? '/loans' : undefined),
      filterParams: isPortfolioViewer ? portfolioReportFilterParams : activePortfolioFilterParams,
      ariaLabel: isPortfolioViewer
        ? 'Open the portfolio report for this assigned branch scope'
        : 'Open the active loan facilities for this dashboard scope',
      toneClass: '',
    },
  ]
  const todayActivityCards = [
    {
      label: 'Disbursed today',
      value: String(dailyDisbursedLoans),
      meta: dailyDisbursedLoans > 0
        ? `New ${dailyNewDisbursements} · Repeat ${dailyRepeatDisbursements}`
        : 'Loans issued',
      destinationRoute: '/reports',
      filterParams: todayDisbursementsReportFilterParams,
      ariaLabel: "Open today's disbursement report for this dashboard scope",
      toneClass: dailyDisbursedLoans > 0 ? styles.textGreen : '',
    },
    {
      label: 'New today',
      value: String(dailyNewDisbursements),
      meta: 'First-time borrowers',
      destinationRoute: '/reports',
      filterParams: todayDisbursementsReportFilterParams,
      ariaLabel: "Open today's new-customer disbursement report for this dashboard scope",
      toneClass: dailyNewDisbursements > 0 ? styles.textGreen : '',
    },
    {
      label: 'Repeat today',
      value: String(dailyRepeatDisbursements),
      meta: 'Repeat borrowers',
      destinationRoute: '/reports',
      filterParams: todayDisbursementsReportFilterParams,
      ariaLabel: "Open today's repeat-customer disbursement report for this dashboard scope",
      toneClass: dailyRepeatDisbursements > 0 ? styles.textGreen : '',
    },
    {
      label: 'Collected today',
      value: formatMoney(collectionsToday),
      meta: 'Scheduled dues',
      destinationRoute: '/reports',
      filterParams: collectionsTodayReportFilterParams,
      ariaLabel: 'Open the collections report for payments received today in this dashboard scope',
      toneClass: collectionsToday > 0 ? styles.textGreen : '',
    },
    {
      label: 'Arrears recovered',
      value: formatMoney(arrearsCollectedToday),
      meta: 'Past-due collections',
      destinationRoute: '/reports',
      filterParams: arrearsCollectedTodayReportFilterParams,
      ariaLabel: 'Open the collections report for overdue recoveries collected today in this dashboard scope',
      toneClass: arrearsCollectedToday > 0 ? styles.textGreen : '',
    },
  ]
  const monthToDateCards = [
    {
      label: 'New customers',
      value: String(monthlyNewCustomers),
      meta: 'Registered this month',
      destinationRoute: '/reports',
      filterParams: monthlyCustomersReportFilterParams,
      ariaLabel: 'Open the customers report for this dashboard month',
      toneClass: monthlyNewCustomers > 0 ? styles.textGreen : '',
    },
    {
      label: 'Loans disbursed',
      value: String(monthlyDisbursedLoans),
      meta: `New ${monthlyNewDisbursements} · Repeat ${monthlyRepeatDisbursements}`,
      destinationRoute: '/reports',
      filterParams: monthlyDisbursementsReportFilterParams,
      ariaLabel: 'Open the disbursement report for this dashboard month',
      toneClass: monthlyDisbursedLoans > 0 ? styles.textGreen : '',
    },
    {
      label: 'Declined loans',
      value: String(monthlyDeclinedLoans),
      meta: 'Applications declined',
      destinationRoute: canReadLoanRecords ? '/loans' : undefined,
      filterParams: rejectedLoansFilterParams,
      ariaLabel: 'Open rejected loans for this dashboard scope',
      toneClass: monthlyDeclinedLoans > 0 ? styles.textAmber : '',
    },
  ]


  function openFilterModal() {
    setDraftOfficeId(effectiveSelectedOfficeId)
    setDraftOfficerId(effectiveSelectedOfficerId)
    openFilter()
  }

  function applyDashboardFilter() {
    setSelectedOfficeId(effectiveDraftOfficeId)
    setSelectedOfficerId(effectiveDraftOfficerId)
    const next = new URLSearchParams(searchParams)
    next.delete('branchId')
    next.delete('dashboardScope')
    next.delete('officerId')
    if (String(draftSelectedOffice?.scopeType || '').toLowerCase() === 'overall') {
      next.set('dashboardScope', 'all')
    } else {
      const nextBranchId = toPositiveNumber(effectiveDraftOfficeId)
      if (nextBranchId) next.set('branchId', String(nextBranchId))
    }
    const nextOfficerId = toPositiveNumber(effectiveDraftOfficerId)
    if (nextOfficerId) next.set('officerId', String(nextOfficerId))
    setSearchParams(next)
    closeFilter()
  }

  function resetOfficerFilter() {
    setSelectedOfficerId('')
    setDraftOfficerId('')
    const next = new URLSearchParams(searchParams)
    next.delete('officerId')
    setSearchParams(next)
  }

  function switchInvestorDashboardContext(nextOfficeId: string) {
    setSelectedOfficeId(nextOfficeId)
    setSelectedOfficerId('')
    const next = new URLSearchParams(searchParams)
    next.delete('branchId')
    next.delete('dashboardScope')
    next.delete('officerId')
    if (nextOfficeId === 'all-assigned') {
      next.set('dashboardScope', 'all')
    } else if (toPositiveNumber(nextOfficeId)) {
      next.set('branchId', nextOfficeId)
    }
    setSearchParams(next)
  }

  function switchManagerDashboardContext(nextOfficerId: string) {
    setSelectedOfficerId(nextOfficerId)
    setDraftOfficerId(nextOfficerId)
    const next = new URLSearchParams(searchParams)
    if (nextOfficerId) next.set('officerId', nextOfficerId)
    else next.delete('officerId')
    setSearchParams(next, { replace: true })
  }

  function handleFilterModalKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (event.key !== 'Tab') {
      return
    }

    const focusableElements = getFocusableElements(filterModalRef.current)
    if (focusableElements.length === 0) {
      event.preventDefault()
      filterModalRef.current?.focus()
      return
    }

    const firstElement = focusableElements[0]
    const lastElement = focusableElements[focusableElements.length - 1]
    const activeElement = document.activeElement

    if (event.shiftKey) {
      if (activeElement === firstElement || activeElement === filterModalRef.current) {
        event.preventDefault()
        lastElement.focus()
      }
      return
    }

    if (activeElement === lastElement) {
      event.preventDefault()
      firstElement.focus()
    }
  }

  useEffect(() => {
    if (!isBranchManager && isFilterOpen) {
      closeFilter()
    }
  }, [closeFilter, isBranchManager, isFilterOpen])

  useEffect(() => {
    if (!isFilterOpen) {
      return
    }

    lastFocusedElementRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const fallbackFocusTarget = filterTriggerRef.current

    const focusTimer = window.setTimeout(() => {
      const focusableElements = getFocusableElements(filterModalRef.current)
      const nextFocusTarget = focusableElements[0] ?? filterModalRef.current
      nextFocusTarget?.focus()
    }, 0)

    return () => {
      window.clearTimeout(focusTimer)
      const returnFocusTarget = lastFocusedElementRef.current ?? fallbackFocusTarget
      window.setTimeout(() => {
        returnFocusTarget?.focus()
      }, 0)
    }
  }, [isFilterOpen])

  useEffect(() => {
    if (!isFilterOpen) {
      return
    }

    function handleEscapeKey(event: KeyboardEvent) {
      if (event.key !== 'Escape') {
        return
      }

      event.preventDefault()
      closeFilter()
    }

    window.addEventListener('keydown', handleEscapeKey)

    return () => {
      window.removeEventListener('keydown', handleEscapeKey)
    }
  }, [closeFilter, isFilterOpen])

  return (
    <div className={styles.page}>

      {/* â”€â”€ Hero: data-driven headline â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
      <section className={styles.hero}>
        <div>
          <p className={styles.eyebrow}>
            {activeAgent ? 'Officer view - ' + branchLabel : 'Dashboard'}
          </p>
          <h1 className={styles.heroHeadline}>{heroHeadline}</h1>
          <p className={styles.subtitle}>{heroSubtitle}</p>
        </div>
        <div className={styles.heroTools}>
          {/* Primary CTA â€” surfaced only when there's an actionable state */}
          {isBranchManager && pendingApprovalsCount > 0 && !isLoading && (
            <Link className={styles.ctaPrimary} to="/approvals">
              Open approvals queue
            </Link>
          )}
          {isPortfolioViewer && (
            <div className={styles.scopeSummaryInline}>
              {canSelectInvestorBranch ? (
                <label className={styles.contextSelector}>
                  <span>Viewing performance for</span>
                  <select
                    aria-label="Select investor dashboard branch"
                    value={effectiveSelectedOfficeId}
                    onChange={(event) => switchInvestorDashboardContext(event.target.value)}
                  >
                    {offices.map((entry) => (
                      <option key={entry.id} value={entry.id}>{branchOptionLabel(entry)}</option>
                    ))}
                  </select>
                </label>
              ) : (
                <span className={styles.scopeChip}>
                  Viewing: <strong>{selectedOffice?.name || (offices.length === 0 ? 'Institution portfolio' : branchLabel)}</strong>
                </span>
              )}
              <span className={styles.scopeChip}>{dashboardModeLabel}</span>
            </div>
          )}
          {canFilterDashboard && (
            <div className={styles.scopeSummaryInline}>
              <span className={styles.scopeChip}>
                {officeLabel}: <strong>{selectedOffice?.name || branchLabel}</strong>
              </span>
              <span className={styles.scopeChip}>
                {agentLabel}: <strong>{activeAgent?.name || 'All officers'}</strong>
              </span>
              <span className={styles.scopeChip}>{dashboardModeLabel}</span>
              <button
                ref={filterTriggerRef}
                type="button"
                className={styles.scopeAction}
                onClick={openFilterModal}
              >
                Filter
              </button>
              {activeAgent && (
                <button type="button" className={styles.scopeActionMuted} onClick={resetOfficerFilter}>
                  Back to branch
                </button>
              )}
            </div>
          )}
          {canSwitchOfficerDirectly && (
            <label className={styles.contextSelector}>
              <span>Viewing performance for</span>
              <select
                aria-label="Select branch manager dashboard view"
                value={effectiveSelectedOfficerId}
                onChange={(event) => switchManagerDashboardContext(event.target.value)}
              >
                <option value="">Entire Branch</option>
                {availableAgents.map((entry) => (
                  <option key={entry.id} value={entry.id}>{entry.name} – Loan Officer</option>
                ))}
              </select>
            </label>
          )}
          {isBranchManager && !canFilterDashboard && !canSwitchOfficerDirectly && (
            <span className={styles.scopeChip}>Viewing: <strong>{selectedOffice?.name || branchLabel}</strong></span>
          )}
        </div>
      </section>

      <AsyncState
        loading={isLoading}
        error={isError}
        loadingText={loadingText}
        errorText={errorText}
        onRetry={() => {
          void Promise.all([
            ...(canReadClientDirectory ? [clientsQuery.refetch()] : []),
            portfolioQuery.refetch(),
            monthlyClientSummaryQuery.refetch(),
            monthlyDisbursementsQuery.refetch(),
            dailyDisbursementsQuery.refetch(),
            collectionsSummaryQuery.refetch(),
            collectionsTodayQuery.refetch(),
            duesQuery.refetch(),
            arrearsQuery.refetch(),
          ])
        }}
      />

      {!isLoading && !isError ? (
        <>
          <section className={styles.vitalStrip} aria-label="Portfolio vital signs">
            {vitalSignCards.map((card) => (
              <DashboardMetricCard
                key={card.label}
                className={`stat stat--xl ${styles.priorityCard} ${styles.priorityCardInteractive}`}
                destinationRoute={card.destinationRoute}
                filterParams={card.filterParams}
                ariaLabel={card.ariaLabel}
              >
                <span className="stat__label">{card.label}</span>
                <strong className={`stat__value ${card.toneClass}`.trim()}>{card.value}</strong>
                <span className="stat__caption">{card.meta}</span>
              </DashboardMetricCard>
            ))}
          </section>

          <p className={styles.alertLine} role="status">
            <span className={styles.alertDot} aria-hidden="true" />
            <strong>Needs attention first</strong>
            {attentionItems.map((item) => (
              <span key={item.key} className={item.toneClass}>{item.text}</span>
            ))}
          </p>
          {/* â”€â”€ Zone 0: Contextual notice â€” at the TOP where it gets seen â”€â”€â”€â”€ */}
          {/* â”€â”€ Zone 1: Today's urgency â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
          <div className={`${styles.middleSectionGrid} ${styles.legacyDashboardSections}`}>
            <section className={`${styles.panel} ${styles.scaffoldSection}`}>
              <div className={styles.scaffoldHeader}>
                <h2>Today</h2>
                <div className={styles.panelBadge}>
                  <span>{scheduledDueToday > 0 ? `Ksh ${formatCurrency(scheduledDueToday)}` : 'Ksh 0.00'}</span>
                  <small>due today</small>
                </div>
              </div>

              <div className={styles.kpiGrid}>
                <DashboardMetricCard
                  className={`${styles.kpiCard} ${styles.kpiCardInteractive}`}
                  destinationRoute="/reports"
                  filterParams={collectionsDueTodayReportFilterParams}
                  ariaLabel="Open Loans Due Report for customers due today in this dashboard scope"
                >
                  <div className={styles.kpiLabel}>Collections due today</div>
                  <div className={styles.kpiValue}>Ksh {formatCurrency(scheduledDueToday)}</div>
                  <div className={styles.kpiMeta}>
                    <span className={styles.kpiLink}>Open Loans Due Report</span>
                  </div>
                </DashboardMetricCard>

                <DashboardMetricCard
                  className={`${styles.kpiCard} ${styles.kpiCardInteractive}`}
                  destinationRoute="/reports"
                  filterParams={collectionsTodayReportFilterParams}
                  ariaLabel="Open Collections Report for payments received today in this dashboard scope"
                >
                  <div className={styles.kpiLabel}>Collected today</div>
                  <div className={styles.kpiValue}>Ksh {formatCurrency(collectionsToday)}</div>
                  <div className={styles.kpiMeta}>
                    <span className={styles.kpiLink}>Open Collections Report</span>
                  </div>
                </DashboardMetricCard>

                <DashboardMetricCard
                  className={`${styles.kpiCard} ${styles.kpiCardInteractive}`}
                  destinationRoute="/reports"
                  filterParams={arrearsCollectedTodayReportFilterParams}
                  ariaLabel="Open Collections Report for overdue recoveries collected today in this dashboard scope"
                >
                  <div className={styles.kpiLabel}>Arrears collected</div>
                  <div className={`${styles.kpiValue} ${arrearsCollectedToday > 0 ? styles.textGreen : ''}`}>
                    Ksh {formatCurrency(arrearsCollectedToday)}
                  </div>
                  <div className={styles.kpiMeta}>
                    <span>Resets midnight</span>
                    <span className={styles.kpiLink}>Open Collections Report</span>
                  </div>
                </DashboardMetricCard>

                <DashboardMetricCard
                  className={`${styles.kpiCard} ${styles.kpiCardInteractive}`}
                  destinationRoute="/reports"
                  filterParams={collectionsDueTodayReportFilterParams}
                  ariaLabel="Open Customer Dues Report for today's unpaid dues"
                >
                  <div className={styles.kpiLabel}>Unpaid dues</div>
                  <div className={`${styles.kpiValue} ${scheduledDueStillUnpaid > 0 ? styles.textAmber : styles.textGreen}`}>
                    Ksh {formatCurrency(scheduledDueStillUnpaid)}
                  </div>
                  <div className={styles.kpiMeta}>
                    <span className={styles.kpiLink}>Open Customer Dues Report</span>
                  </div>
                </DashboardMetricCard>

                <DashboardMetricCard
                  className={`${styles.kpiCard} ${styles.kpiCardInteractive}`}
                  destinationRoute="/reports"
                  filterParams={collectionsDueTodayReportFilterParams}
                  ariaLabel="Open Loans Due Report used for today's coverage calculation"
                >
                  <div className={styles.kpiLabel}>Coverage</div>
                  <div className={`${styles.kpiValue} ${collectionCoverage >= 1 ? styles.textGreen : (collectionCoverage >= 0.6 ? styles.textAmber : styles.textRed)}`}>
                    {formatPercent(collectionCoverage)}
                  </div>
                  <div className={styles.kpiMeta}>
                    <span className={styles.kpiLink}>Open Loans Due Report</span>
                  </div>
                </DashboardMetricCard>
              </div>
              <div className={styles.muted}>
                Coverage compares today's scheduled dues against repayments applied to today's dues. Older overdue recoveries are tracked separately in Arrears collected and reset at midnight.
              </div>
            </section>

          {/* â”€â”€ Zone 2: Portfolio â€” ambient health metrics â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
            <section className={`${styles.panel} ${styles.scaffoldSection}`}>
              <div className={styles.scaffoldHeader}>
                <h2>Portfolio &amp; Disbursement</h2>
                <div className={styles.panelBadge}>
                  <span>{monthlyDisbursedLoans}</span>
                  <small>MTD disbursed</small>
                </div>
              </div>

              <div className={styles.metricGroup}>
                <div className={styles.metricGroupHeader}>
                  <div>
                    <h3>Total</h3>
                    <p>Does not reset</p>
                  </div>
                </div>

                <div className={styles.kpiGrid}>
                  <DashboardMetricCard
                    className={`${styles.kpiCard} ${canReadClientDirectory ? styles.kpiCardInteractive : ''}`.trim()}
                    destinationRoute={canReadClientDirectory ? '/clients' : undefined}
                    filterParams={dashboardListFilterParams}
                    ariaLabel={canReadClientDirectory ? 'Open the customer register for this dashboard scope' : undefined}
                  >
                    <div className={styles.kpiLabel}>{canReadClientDirectory ? 'Customers' : 'Active borrowers'}</div>
                    <div className={styles.kpiValue}>{borrowerCount}</div>
                    <div className={styles.kpiMeta}>
                      {canReadClientDirectory
                        ? <span className={styles.kpiLink}>Open customer register</span>
                        : <span>Across assigned branches</span>}
                    </div>
                  </DashboardMetricCard>

                  <DashboardMetricCard
                    className={`${styles.kpiCard} ${(isPortfolioViewer || canReadLoanRecords) ? styles.kpiCardInteractive : ''}`.trim()}
                    destinationRoute={isPortfolioViewer ? '/reports' : (canReadLoanRecords ? '/loans' : undefined)}
                    filterParams={isPortfolioViewer ? portfolioReportFilterParams : activePortfolioFilterParams}
                    ariaLabel={isPortfolioViewer
                      ? 'Open the portfolio report for this assigned branch scope'
                      : 'Open the active loan facilities for this dashboard scope'}
                  >
                    <div className={styles.kpiLabel}>Active loans</div>
                    <div className={styles.kpiValue}>{activeLoans}</div>
                    <div className={styles.kpiMeta}>
                      {isPortfolioViewer
                        ? <span className={styles.kpiLink}>Open portfolio report</span>
                        : (canReadLoanRecords ? <span className={styles.kpiLink}>Open loan facilities</span> : null)}
                    </div>
                  </DashboardMetricCard>

                  <DashboardMetricCard
                    className={`${styles.kpiCard} ${styles.kpiCardInteractive}`}
                    destinationRoute="/reports"
                    filterParams={portfolioReportFilterParams}
                    ariaLabel="Open the portfolio OLB report for this dashboard scope"
                  >
                    <div className={styles.kpiLabel}>OLB</div>
                    <div className={styles.kpiValue}>Ksh {formatCurrency(outstandingBalance)}</div>
                    <div className={styles.kpiMeta}>
                      <span className={styles.kpiLink}>Open portfolio report</span>
                    </div>
                  </DashboardMetricCard>
                </div>
              </div>

              <div className={styles.metricGroup}>
                <div className={styles.metricGroupHeader}>
                  <div>
                    <h3>This Month</h3>
                    <p>Renews monthly</p>
                  </div>
                </div>

                <div className={styles.kpiGrid}>
                  <DashboardMetricCard
                    className={`${styles.kpiCard} ${styles.kpiCardInteractive}`}
                    destinationRoute="/reports"
                    filterParams={monthlyCustomersReportFilterParams}
                    ariaLabel="Open the customers report for this dashboard month"
                  >
                    <div className={styles.kpiLabel}>New customers</div>
                    <div className={`${styles.kpiValue} ${monthlyNewCustomers > 0 ? styles.textGreen : ''}`}>{monthlyNewCustomers}</div>
                    <div className={styles.kpiMeta}>
                      <span>Resets monthly</span>
                      <span className={styles.kpiLink}>Open customers report</span>
                    </div>
                  </DashboardMetricCard>

                  <DashboardMetricCard
                    className={`${styles.kpiCard} ${styles.kpiCardInteractive}`}
                    destinationRoute="/reports"
                    filterParams={monthlyDisbursementsReportFilterParams}
                    ariaLabel="Open the disbursement report for this dashboard month"
                  >
                    <div className={styles.kpiLabel}>Disbursed loans</div>
                    <div className={`${styles.kpiValue} ${monthlyDisbursedLoans > 0 ? styles.textGreen : ''}`}>{monthlyDisbursedLoans}</div>
                    <div className={styles.kpiMeta}>
                      <span>New {monthlyNewDisbursements} / Repeat {monthlyRepeatDisbursements}</span>
                      <span className={styles.kpiLink}>Open disbursement report</span>
                    </div>
                  </DashboardMetricCard>

                  <DashboardMetricCard
                    className={`${styles.kpiCard} ${styles.kpiCardInteractive}`}
                    destinationRoute="/loans"
                    filterParams={rejectedLoansFilterParams}
                    ariaLabel="Open rejected loans for this dashboard scope"
                  >
                    <div className={styles.kpiLabel}>Declined loans</div>
                    <div className={`${styles.kpiValue} ${monthlyDeclinedLoans > 0 ? styles.textAmber : ''}`}>{monthlyDeclinedLoans}</div>
                    <div className={styles.kpiMeta}>
                      <span>Resets monthly</span>
                      <span className={styles.kpiLink}>Open rejected loans</span>
                    </div>
                  </DashboardMetricCard>
                </div>
              </div>

              <div className={styles.metricGroup}>
                <div className={styles.metricGroupHeader}>
                  <div>
                    <h3>Today</h3>
                    <p>Renews daily</p>
                  </div>
                </div>

                <div className={styles.kpiGrid}>
                  <DashboardMetricCard
                    className={`${styles.kpiCard} ${styles.kpiCardInteractive}`}
                    destinationRoute="/reports"
                    filterParams={todayDisbursementsReportFilterParams}
                    ariaLabel="Open today's disbursement report for this dashboard scope"
                  >
                    <div className={styles.kpiLabel}>Disbursed today</div>
                    <div className={`${styles.kpiValue} ${dailyDisbursedLoans > 0 ? styles.textGreen : ''}`}>{dailyDisbursedLoans}</div>
                    <div className={styles.kpiMeta}>
                      <span>Resets daily</span>
                      <span className={styles.kpiLink}>Open disbursement report</span>
                    </div>
                  </DashboardMetricCard>

                  <DashboardMetricCard
                    className={`${styles.kpiCard} ${styles.kpiCardInteractive}`}
                    destinationRoute="/reports"
                    filterParams={todayDisbursementsReportFilterParams}
                    ariaLabel="Open today's new-customer disbursements for this dashboard scope"
                  >
                    <div className={styles.kpiLabel}>New today</div>
                    <div className={`${styles.kpiValue} ${dailyNewDisbursements > 0 ? styles.textGreen : ''}`}>{dailyNewDisbursements}</div>
                    <div className={styles.kpiMeta}>
                      <span>New customer disbursements</span>
                      <span className={styles.kpiLink}>Open disbursement report</span>
                    </div>
                  </DashboardMetricCard>

                  <DashboardMetricCard
                    className={`${styles.kpiCard} ${styles.kpiCardInteractive}`}
                    destinationRoute="/reports"
                    filterParams={todayDisbursementsReportFilterParams}
                    ariaLabel="Open today's repeat-customer disbursements for this dashboard scope"
                  >
                    <div className={styles.kpiLabel}>Repeat today</div>
                    <div className={`${styles.kpiValue} ${dailyRepeatDisbursements > 0 ? styles.textGreen : ''}`}>{dailyRepeatDisbursements}</div>
                    <div className={styles.kpiMeta}>
                      <span>Repeat customer disbursements</span>
                      <span className={styles.kpiLink}>Open disbursement report</span>
                    </div>
                  </DashboardMetricCard>
                </div>
              </div>
            </section>
          </div>

          {/* â”€â”€ Zone 3: Deep-dive analytics panels (lazy) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
          <div className={styles.board}>
          <Suspense fallback={<section className={`${styles.boardPanel} ${styles.areaRisk}`}><div className={styles.boardHead}><h2>Portfolio Risk</h2></div></section>}>
            <DashboardScaffoldPanels
              totalArrears={totalArrears}
              par1Balance={par1Balance}
              par1Ratio={par1Ratio}
              par30Balance={par30Balance}
              par30Ratio={par30Ratio}
              par60Balance={par60Balance}
              par60Ratio={par60Ratio}
              par90Balance={par90Balance}
              par90Ratio={par90Ratio}
              portfolioAtRiskRatio={portfolioAtRiskRatio}
              writeOffOrNplTotal={writeOffOrNplTotal}
              nplBalance={nplBalance}
              nplRatio={nplRatio}
              nplLoanCount={nplLoanCount}
              collectionsToday={collectionsToday}
              scheduledDueToday={scheduledDueToday}
              collectionCoverage={collectionCoverage}
              scheduledDueStillUnpaid={scheduledDueStillUnpaid}
              repaidLoanCount={repaidLoanCount}
              writtenOffBalance={writtenOffBalance}
              overdueInstallments={overdueInstallments}
              shortcutTargets={dashboardScaffoldShortcutTargets}
            />
          </Suspense>

            <section className={`${styles.boardPanel} ${styles.areaToday}`} aria-labelledby="dash-today-title">
              <div className={styles.boardHead}>
                <h2 id="dash-today-title">Today <small>Lending and collections</small></h2>
              </div>
              <div className={styles.todayGrid}>
                {todayActivityCards.map((card) => (
                  <DashboardMetricCard
                    key={card.label}
                    className={`stat stat--md ${styles.boardCell}`}
                    destinationRoute={card.destinationRoute}
                    filterParams={card.filterParams}
                    ariaLabel={card.ariaLabel}
                  >
                    <span className="stat__label">{card.label}</span>
                    <strong className={`stat__value ${card.toneClass}`.trim()}>{card.value}</strong>
                    <span className="stat__caption">{card.meta}</span>
                  </DashboardMetricCard>
                ))}
              </div>
            </section>

            <section className={`${styles.boardPanel} ${styles.areaMtd}`} aria-labelledby="dash-mtd-title">
              <div className={styles.boardHead}>
                <h2 id="dash-mtd-title">Month to date <small>Portfolio and lending</small></h2>
              </div>
              <div className={styles.mtdLead}>
                <DashboardMetricCard
                  className={`stat stat--hero ${styles.mtdBook}`}
                  destinationRoute="/reports"
                  filterParams={portfolioReportFilterParams}
                  ariaLabel="Open the portfolio OLB report for this dashboard scope"
                >
                  <span className="stat__label">Current book (OLB)</span>
                  <strong className="stat__value">{formatMoney(outstandingBalance)}</strong>
                </DashboardMetricCard>
                <div className={`stat stat--lg ${styles.mtdSide}`}>
                  <span className="stat__label">Customers</span>
                  <strong className="stat__value">{formatCount(borrowerCount)}</strong>
                </div>
                <div className={`stat stat--lg ${styles.mtdSide}`}>
                  <span className="stat__label">Active loans</span>
                  <strong className="stat__value">{formatCount(activeLoans)}</strong>
                </div>
              </div>
              <div className={styles.mtdCards}>
                {monthToDateCards.map((card) => (
                  <DashboardMetricCard
                    key={card.label}
                    className={`stat stat--md ${styles.boardCell}`}
                    destinationRoute={card.destinationRoute}
                    filterParams={card.filterParams}
                    ariaLabel={card.ariaLabel}
                  >
                    <span className="stat__label">{card.label}</span>
                    <strong className={`stat__value ${card.toneClass}`.trim()}>{card.value}</strong>
                    <span className="stat__caption">{card.meta}</span>
                  </DashboardMetricCard>
                ))}
              </div>
            </section>
          </div>
        </>
      ) : null}

      {/* â”€â”€ Filter modal (unchanged) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€ */}
      {isFilterOpen ? (
        <div className={styles.overlay} role="presentation" onClick={closeFilter}>
          <div
            ref={filterModalRef}
            className={styles.modal}
            role="dialog"
            aria-modal="true"
            aria-labelledby="dashboard-filter-title"
            aria-describedby="dashboard-filter-description"
            tabIndex={-1}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={handleFilterModalKeyDown}
          >
            <div className={styles.modalHeader}>
              <div>
                <h2 id="dashboard-filter-title">Filter Dashboard</h2>
                <p id="dashboard-filter-description">Choose an authorised branch and, optionally, a loan officer.</p>
              </div>
              <button type="button" className={styles.modalClose} onClick={closeFilter} aria-label="Close dashboard filter">
                <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ display: 'block', margin: 'auto' }}>
                  <line x1="18" y1="6" x2="6" y2="18"></line>
                  <line x1="6" y1="6" x2="18" y2="18"></line>
                </svg>
              </button>
            </div>

            <div className={styles.filterGrid}>
              <label className={styles.field}>
                <span>{officeLabel}</span>
                <select
                  value={effectiveDraftOfficeId}
                  onChange={(event) => setDraftOfficeId(event.target.value)}
                  disabled={offices.length <= 1}
                >
                  <option value="">Select office...</option>
                  {offices.map((entry) => (
                    <option key={entry.id} value={entry.id}>
                      {branchOptionLabel(entry, { withCode: true })}
                    </option>
                  ))}
                </select>
              </label>

              <label className={styles.field}>
                <span>{agentLabel}</span>
                <select value={effectiveDraftOfficerId} onChange={(event) => setDraftOfficerId(event.target.value)}>
                  <option value="">All officers</option>
                  {draftAvailableAgents.map((entry) => (
                    <option key={entry.id} value={entry.id}>{entry.name}</option>
                  ))}
                </select>
              </label>
            </div>

            <div className={styles.modalActions}>
              <button type="button" className={styles.filterReset} onClick={closeFilter}>Close</button>
              <button type="button" className={styles.filterButton} onClick={applyDashboardFilter}>Apply filter</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}



