import { useMemo, useState, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AsyncState } from '../../../components/common/AsyncState'
import { queryPolicies } from '../../../services/queryPolicies'
import { createBranch, deactivateBranch, getHierarchyPerformance, listBranches, listRegions, reactivateBranch, updateBranch } from '../../../services/branchService'
import { useUpdateUserProfile, useUsers } from '../hooks/useAdmin'
import { useToastStore } from '../../../store/toastStore'
import { formatDisplayText } from '../../../utils/displayFormatting'
import { OwnershipBadge } from '../../../components/common/OwnershipBadge'
import {
  changeBranchOwnership,
  createOrganization,
  createOrganizationBranch,
  getOwnershipReview,
  listOrganizations,
} from '../../../services/organizationService'
import type { OwnershipType } from '../../../types/branch'
import styles from './BranchManagementPage.module.css'

type BranchFormState = {
  name: string
  locationAddress: string
  county: string
  town: string
  regionId: string
  contactPhone: string
  contactEmail: string
  branchCode: string
}

function buildBranchPayload(values: BranchFormState): Record<string, unknown> {
  return {
    name: values.name.trim(),
    locationAddress: values.locationAddress.trim(),
    county: values.county.trim(),
    town: values.town.trim(),
    regionId: Number(values.regionId),
    contactPhone: values.contactPhone.trim() || undefined,
    contactEmail: values.contactEmail.trim() || undefined,
    branchCode: values.branchCode.trim() || undefined,
  }
}

type OwnershipFilter = 'all' | OwnershipType

function apiErrorMessage(error: unknown, fallback: string): string {
  const message = (error as { response?: { data?: { message?: unknown } } })?.response?.data?.message
  return typeof message === 'string' && message.trim() ? message : fallback
}

export function BranchManagementPage() {
  const queryClient = useQueryClient()
  const pushToast = useToastStore((state) => state.pushToast)
  const [createModalOpen, setCreateModalOpen] = useState(false)
  const [createForm, setCreateForm] = useState<BranchFormState>({
    name: '',
    locationAddress: '',
    county: '',
    town: '',
    regionId: '',
    contactPhone: '',
    contactEmail: '',
    branchCode: '',
  })
  const [editingBranchId, setEditingBranchId] = useState<number | null>(null)
  const [editForm, setEditForm] = useState<BranchFormState>({
    name: '',
    locationAddress: '',
    county: '',
    town: '',
    regionId: '',
    contactPhone: '',
    contactEmail: '',
    branchCode: '',
  })
  const [managerSelection, setManagerSelection] = useState<Record<number, string>>({})
  // HQ / franchise ownership (2026-12-13).
  const [ownershipFilter, setOwnershipFilter] = useState<OwnershipFilter>('all')
  const [createOwnerId, setCreateOwnerId] = useState<string>('hq')
  const [transfer, setTransfer] = useState<{ branchId: number; branchName: string; currentOrganizationId: number | null; organizationId: string; reason: string } | null>(null)
  const [orgForm, setOrgForm] = useState({ name: '', code: '', investorName: '' })
  const [orgFormOpen, setOrgFormOpen] = useState(false)

  const regionsQuery = useQuery({
    queryKey: ['admin', 'regions'],
    queryFn: listRegions,
    ...queryPolicies.list,
  })
  const branchesQuery = useQuery({
    queryKey: ['admin', 'branches', 'all'],
    queryFn: () => listBranches({ limit: 500, offset: 0, sortBy: 'name', sortOrder: 'asc' }),
    ...queryPolicies.list,
  })
  const hierarchyPerfQuery = useQuery({
    queryKey: ['admin', 'hierarchy-performance'],
    queryFn: () => getHierarchyPerformance({}),
    ...queryPolicies.report,
  })
  const managersQuery = useUsers({ limit: 200, offset: 0, role: 'operations_manager', isActive: 'true' })
  const organizationsQuery = useQuery({
    queryKey: ['admin', 'organizations'],
    queryFn: listOrganizations,
    ...queryPolicies.list,
  })
  const reviewQuery = useQuery({
    queryKey: ['admin', 'organizations', 'ownership-review'],
    queryFn: getOwnershipReview,
    ...queryPolicies.list,
  })
  const invalidateOwnership = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin', 'branches'] })
    void queryClient.invalidateQueries({ queryKey: ['admin', 'organizations'] })
    void queryClient.invalidateQueries({ queryKey: ['admin', 'hierarchy-performance'] })
  }
  const transferMutation = useMutation({
    mutationFn: ({ branchId, organizationId, reason }: { branchId: number; organizationId: number; reason: string }) => (
      changeBranchOwnership(branchId, { organizationId, reason })
    ),
    onSuccess: invalidateOwnership,
  })
  const createOrganizationMutation = useMutation({
    mutationFn: createOrganization,
    onSuccess: invalidateOwnership,
  })

  const updateUserProfileMutation = useUpdateUserProfile()
  const createBranchMutation = useMutation({
    // Head Office creates HQ branches; choosing a franchise organization creates the
    // branch inside that organization. Ownership is decided by the server from the
    // workflow, never sent in the branch payload.
    mutationFn: ({ payload, ownerId }: { payload: Record<string, unknown>; ownerId: string }) => (
      ownerId === 'hq' ? createBranch(payload) : createOrganizationBranch(Number(ownerId), payload)
    ),
    onSuccess: invalidateOwnership,
  })
  const updateBranchMutation = useMutation({
    mutationFn: ({ branchId, payload }: { branchId: number; payload: Record<string, unknown> }) => updateBranch(branchId, payload),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'branches'] })
      void queryClient.invalidateQueries({ queryKey: ['admin', 'hierarchy-performance'] })
    },
  })
  const branchStatusMutation = useMutation({
    mutationFn: ({ branchId, isActive }: { branchId: number; isActive: boolean }) => (
      isActive ? reactivateBranch(branchId) : deactivateBranch(branchId)
    ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ['admin', 'branches'] })
      void queryClient.invalidateQueries({ queryKey: ['admin', 'hierarchy-performance'] })
    },
  })

  const regions = useMemo(() => regionsQuery.data?.data ?? [], [regionsQuery.data])
  const allBranches = useMemo(() => branchesQuery.data?.data ?? [], [branchesQuery.data])
  const branches = useMemo(() => (
    ownershipFilter === 'all'
      ? allBranches
      : allBranches.filter((branch) => (branch.ownership_type || 'unclassified') === ownershipFilter)
  ), [allBranches, ownershipFilter])
  const organizations = useMemo(() => organizationsQuery.data?.organizations ?? [], [organizationsQuery.data])
  const franchiseOrganizations = useMemo(
    () => organizations.filter((organization) => organization.org_type === 'franchise' && Number(organization.is_active) === 1),
    [organizations],
  )
  const reviewRows = reviewQuery.data?.branches ?? []
  const ownershipCounts = useMemo(() => {
    const counts = { all: allBranches.length, hq: 0, franchise: 0, unclassified: 0 }
    allBranches.forEach((branch) => {
      const type = branch.ownership_type || 'unclassified'
      counts[type] += 1
    })
    return counts
  }, [allBranches])
  const activeManagers = useMemo(() => managersQuery.data?.data ?? [], [managersQuery.data])

  const loanCountsByBranch = useMemo(() => {
    const map = new Map<number, number>()
    const rows = hierarchyPerfQuery.data?.branchPerformance || []
    rows.forEach((row) => {
      map.set(Number(row.branch_id), Number(row.total_loans || 0))
    })
    return map
  }, [hierarchyPerfQuery.data?.branchPerformance])

  const managerByBranchId = useMemo(() => {
    const map = new Map<number, { id: number; full_name: string }>()
    activeManagers.forEach((manager) => {
      const branchId = Number(manager.branch_id || 0)
      if (!Number.isInteger(branchId) || branchId <= 0 || map.has(branchId)) {
        return
      }
      map.set(branchId, { id: manager.id, full_name: manager.full_name })
    })
    return map
  }, [activeManagers])

  const regionsWithBranches = useMemo(() => {
    const regionMap = new Map<number, { id: number; name: string; branches: typeof branches }>()
    regions.forEach((region) => {
      regionMap.set(Number(region.id), { id: Number(region.id), name: formatDisplayText(region.name, `Region ${region.id}`), branches: [] })
    })
    branches.forEach((branch) => {
      const regionId = Number(branch.region_id || 0)
      if (!regionMap.has(regionId)) {
        regionMap.set(regionId, { id: regionId, name: `Region ${regionId}`, branches: [] })
      }
      regionMap.get(regionId)?.branches.push(branch)
    })

    return Array.from(regionMap.values())
      .map((region) => ({
        ...region,
        branches: [...region.branches].sort((left, right) => left.name.localeCompare(right.name)),
      }))
      .sort((left, right) => left.name.localeCompare(right.name))
  }, [regions, branches])

  function resetCreateForm() {
    setCreateForm({
      name: '',
      locationAddress: '',
      county: '',
      town: '',
      regionId: regions[0] ? String(regions[0].id) : '',
      contactPhone: '',
      contactEmail: '',
      branchCode: '',
    })
  }

  function openEdit(branch: (typeof branches)[number]) {
    setEditingBranchId(branch.id)
    setEditForm({
      name: branch.name || '',
      locationAddress: branch.location_address || '',
      county: branch.county || '',
      town: branch.town || '',
      regionId: String(branch.region_id || ''),
      contactPhone: branch.contact_phone || '',
      contactEmail: branch.contact_email || '',
      branchCode: branch.code || '',
    })
  }

  function submitCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    createBranchMutation.mutate({ payload: buildBranchPayload(createForm), ownerId: createOwnerId }, {
      onSuccess: () => {
        const owner = createOwnerId === 'hq' ? 'an HQ branch' : 'a franchise branch'
        pushToast({ type: 'success', message: `Branch created as ${owner}.` })
        setCreateModalOpen(false)
        resetCreateForm()
      },
      onError: (error) => {
        pushToast({ type: 'error', message: apiErrorMessage(error, 'Failed to create branch.') })
      },
    })
  }

  function submitTransfer(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!transfer) return
    const organizationId = Number(transfer.organizationId)
    if (!Number.isInteger(organizationId) || organizationId <= 0) return
    transferMutation.mutate({ branchId: transfer.branchId, organizationId, reason: transfer.reason.trim() }, {
      onSuccess: () => {
        pushToast({ type: 'success', message: `Ownership of ${transfer.branchName} updated.` })
        setTransfer(null)
      },
      onError: (error) => {
        pushToast({ type: 'error', message: apiErrorMessage(error, 'Failed to change ownership.') })
      },
    })
  }

  function submitOrganization(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    createOrganizationMutation.mutate({
      name: orgForm.name.trim(),
      code: orgForm.code.trim(),
      investorName: orgForm.investorName.trim() || undefined,
    }, {
      onSuccess: () => {
        pushToast({ type: 'success', message: 'Franchise organization created.' })
        setOrgForm({ name: '', code: '', investorName: '' })
        setOrgFormOpen(false)
      },
      onError: (error) => {
        pushToast({ type: 'error', message: apiErrorMessage(error, 'Failed to create organization.') })
      },
    })
  }

  function openTransfer(branchId: number, branchName: string, currentOrganizationId: number | null) {
    setTransfer({ branchId, branchName, currentOrganizationId, organizationId: '', reason: '' })
  }

  function submitEdit(branchId: number) {
    updateBranchMutation.mutate(
      {
        branchId,
        payload: buildBranchPayload(editForm),
      },
      {
        onSuccess: () => {
          pushToast({ type: 'success', message: 'Branch updated.' })
          setEditingBranchId(null)
        },
        onError: () => {
          pushToast({ type: 'error', message: 'Failed to update branch.' })
        },
      },
    )
  }

  return (
    <div>
      <div className={styles.header}>
        <h1>Branch Management</h1>
        <button
          type="button"
          onClick={() => {
            resetCreateForm()
            setCreateOwnerId('hq')
            setCreateModalOpen(true)
          }}
        >
          Create branch
        </button>
      </div>

      <section className={styles.orgPanel} aria-label="Branch ownership">
        <div className={styles.orgPanelHeader}>
          <div>
            <h2>Ownership</h2>
            <p className={styles.subtle}>Head Office branches and investor franchise branches are kept separate in scope, dashboards and the Monitor.</p>
          </div>
          <button type="button" onClick={() => setOrgFormOpen((open) => !open)} aria-expanded={orgFormOpen}>
            {orgFormOpen ? 'Close' : 'New franchise organization'}
          </button>
        </div>
        {orgFormOpen ? (
          <form className={styles.orgForm} onSubmit={submitOrganization}>
            <label className={styles.field}>
              <span>Organization name</span>
              <input value={orgForm.name} onChange={(event) => setOrgForm((prev) => ({ ...prev, name: event.target.value }))} required minLength={2} />
            </label>
            <label className={styles.field}>
              <span>Code</span>
              <input value={orgForm.code} onChange={(event) => setOrgForm((prev) => ({ ...prev, code: event.target.value }))} required minLength={2} maxLength={20} pattern="[A-Za-z0-9_-]+" />
            </label>
            <label className={styles.field}>
              <span>Investor (optional)</span>
              <input value={orgForm.investorName} onChange={(event) => setOrgForm((prev) => ({ ...prev, investorName: event.target.value }))} />
            </label>
            <button type="submit" disabled={createOrganizationMutation.isPending}>
              {createOrganizationMutation.isPending ? 'Creating...' : 'Create'}
            </button>
          </form>
        ) : null}
        <div className={styles.orgList}>
          {organizations.map((organization) => (
            <div key={organization.id} className={styles.orgCard}>
              <OwnershipBadge type={organization.org_type} short />
              <strong>{organization.name}</strong>
              <span className={styles.subtle}>
                {`${organization.active_branch_count ?? 0} active branch${Number(organization.active_branch_count) === 1 ? '' : 'es'}`}
                {organization.org_type === 'franchise' ? ` · ${organization.linked_user_count ?? 0} linked user${Number(organization.linked_user_count) === 1 ? '' : 's'}` : ''}
                {organization.investor_name ? ` · ${organization.investor_name}` : ''}
                {Number(organization.is_active) !== 1 ? ' · inactive' : ''}
              </span>
            </div>
          ))}
        </div>
        {reviewRows.length > 0 ? (
          <details className={styles.reviewBanner}>
            <summary>
              <strong>{`${reviewRows.length} branch${reviewRows.length === 1 ? ' needs' : 'es need'} an owner`}</strong>
              <span>{' '}These branches existed before ownership was introduced. They are left out of HQ-only and franchise-only figures until you confirm the owner. Open to review.</span>
            </summary>
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Branch</th>
                  <th>Loans</th>
                  <th>Clients</th>
                  <th>Evidence</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                {reviewRows.map((row) => (
                  <tr key={row.branch_id}>
                    <td>{formatDisplayText(row.branch_name, `Branch #${row.branch_id}`)}{Number(row.is_active) !== 1 ? ' (inactive)' : ''}</td>
                    <td>{row.loan_count}</td>
                    <td>{row.client_count}</td>
                    <td className={styles.subtle}>
                      {[
                        Number(row.assigned_investor_count) > 0 ? `${row.assigned_investor_count} investor assignment(s)` : null,
                        Number(row.assigned_partner_count) > 0 ? `${row.assigned_partner_count} partner assignment(s)` : null,
                        Number(row.investor_capital_count) > 0 ? `${row.investor_capital_count} investor capital record(s)` : null,
                      ].filter(Boolean).join(' · ') || 'No investor links'}
                    </td>
                    <td>
                      <button type="button" onClick={() => openTransfer(row.branch_id, row.branch_name, null)}>Set owner</button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        ) : null}
        <div className={styles.filterRow} role="group" aria-label="Filter branches by ownership">
          {(['all', 'hq', 'franchise', 'unclassified'] as const).map((key) => (
            <button
              key={key}
              type="button"
              className={ownershipFilter === key ? styles.chipActive : styles.chip}
              aria-pressed={ownershipFilter === key}
              onClick={() => setOwnershipFilter(key)}
            >
              {key === 'all' ? 'All' : key === 'hq' ? 'HQ' : key === 'franchise' ? 'Franchise' : 'Unclassified'}
              <span className={styles.chipCount}>{ownershipCounts[key]}</span>
            </button>
          ))}
        </div>
      </section>

      <AsyncState
        loading={regionsQuery.isLoading || branchesQuery.isLoading || hierarchyPerfQuery.isLoading || managersQuery.isLoading}
        error={regionsQuery.isError || branchesQuery.isError || hierarchyPerfQuery.isError || managersQuery.isError}
        empty={Boolean(!regionsQuery.isLoading && !branchesQuery.isLoading && regionsWithBranches.length === 0)}
        loadingText="Loading branch hierarchy..."
        errorText="Unable to load branch hierarchy."
        emptyText="No branch records found."
        onRetry={() => {
          void Promise.all([
            regionsQuery.refetch(),
            branchesQuery.refetch(),
            hierarchyPerfQuery.refetch(),
            managersQuery.refetch(),
          ])
        }}
      />

      <div className={`scroll-region ${styles.regionList}`} aria-label="Branches by region">
      {regionsWithBranches.map((region) => (
        <section key={region.id} className={styles.regionBlock}>
          <h2>{region.name}</h2>
          {region.branches.length === 0 ? (
            <p className={styles.subtle}>No branches in this region.</p>
          ) : (
            <table className={styles.table}>
              <thead>
                <tr>
                  <th>Branch</th>
                  <th>Ownership</th>
                  <th>Code</th>
                  <th>Loans</th>
                  <th>Status</th>
                  <th>Manager</th>
                  <th>Actions</th>
                </tr>
              </thead>
              <tbody>
                {region.branches.map((branch) => {
                  const assignedManager = managerByBranchId.get(branch.id)
                  const selectedManager = managerSelection[branch.id] ?? String(assignedManager?.id || '')
                  const isEditing = editingBranchId === branch.id
                  const isBranchActive = Number(branch.is_active) === 1
                  return (
                    <tr key={branch.id}>
                      <td>
                        {isEditing ? (
                          <input
                            value={editForm.name}
                            onChange={(event) => setEditForm((prev) => ({ ...prev, name: event.target.value }))}
                          />
                        ) : (
                          formatDisplayText(branch.name, `Branch #${branch.id}`)
                        )}
                      </td>
                      <td>
                        <OwnershipBadge type={branch.ownership_type} organizationName={branch.organization_name} />
                      </td>
                      <td>
                        {isEditing ? (
                          <input
                            value={editForm.branchCode}
                            onChange={(event) => setEditForm((prev) => ({ ...prev, branchCode: event.target.value }))}
                          />
                        ) : (
                          formatDisplayText(branch.code)
                        )}
                      </td>
                      <td>{loanCountsByBranch.get(branch.id) ?? 0}</td>
                      <td>{branch.is_active === 1 ? 'active' : 'inactive'}</td>
                      <td>
                        <div className={styles.managerCell}>
                          <select
                            value={selectedManager}
                            onChange={(event) => {
                              setManagerSelection((prev) => ({ ...prev, [branch.id]: event.target.value }))
                            }}
                          >
                            <option value="">Unassigned</option>
                            {activeManagers.map((manager) => (
                              <option key={manager.id} value={manager.id}>{manager.full_name}</option>
                            ))}
                          </select>
                          <button
                            type="button"
                            disabled={updateUserProfileMutation.isPending || !selectedManager}
                            onClick={() => {
                              const managerId = Number(selectedManager)
                              if (!Number.isInteger(managerId) || managerId <= 0) {
                                return
                              }
                              updateUserProfileMutation.mutate(
                                { userId: managerId, payload: { branchId: branch.id } },
                                {
                                  onSuccess: () => {
                                    pushToast({ type: 'success', message: `Manager assigned to ${formatDisplayText(branch.name, `Branch #${branch.id}`)}.` })
                                  },
                                  onError: () => {
                                    pushToast({ type: 'error', message: `Failed to assign manager to ${formatDisplayText(branch.name, `Branch #${branch.id}`)}.` })
                                  },
                                },
                              )
                            }}
                          >
                            Assign
                          </button>
                        </div>
                        {assignedManager ? <div className={styles.subtle}>{`Current: ${formatDisplayText(assignedManager.full_name)}`}</div> : null}
                      </td>
                      <td>
                        <div className={styles.actions}>
                          {isEditing ? (
                            <>
                              <button
                                type="button"
                                disabled={updateBranchMutation.isPending}
                                onClick={() => submitEdit(branch.id)}
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingBranchId(null)}
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <>
                              <button type="button" onClick={() => openEdit(branch)}>Edit</button>
                              <button
                                type="button"
                                onClick={() => openTransfer(branch.id, formatDisplayText(branch.name, `Branch #${branch.id}`), branch.organization_id ?? null)}
                              >
                                Ownership
                              </button>
                              <button
                                type="button"
                                disabled={branchStatusMutation.isPending}
                                onClick={() => {
                                  const nextIsActive = !isBranchActive
                                  branchStatusMutation.mutate({ branchId: branch.id, isActive: nextIsActive }, {
                                    onSuccess: () => {
                                      const action = nextIsActive ? 'reactivated' : 'deactivated'
                                      pushToast({ type: 'success', message: `${formatDisplayText(branch.name, `Branch #${branch.id}`)} ${action}.` })
                                    },
                                    onError: () => {
                                      const action = nextIsActive ? 'reactivate' : 'deactivate'
                                      pushToast({ type: 'error', message: `Failed to ${action} ${formatDisplayText(branch.name, `Branch #${branch.id}`)}.` })
                                    },
                                  })
                                }}
                              >
                                {branchStatusMutation.isPending
                                  ? (isBranchActive ? 'Deactivating...' : 'Reactivating...')
                                  : (isBranchActive ? 'Deactivate' : 'Reactivate')}
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          )}
        </section>
      ))}
      </div>

      {createModalOpen ? (
        <div className={styles.overlay} role="dialog" aria-modal="true">
          <div className={styles.modal}>
            <h2>Create Branch</h2>
            <form className={styles.form} onSubmit={submitCreate}>
              <label className={styles.field}>
                <span>Owner</span>
                <select value={createOwnerId} onChange={(event) => setCreateOwnerId(event.target.value)}>
                  <option value="hq">Head Office (HQ branch)</option>
                  {franchiseOrganizations.map((organization) => (
                    <option key={organization.id} value={organization.id}>{`${organization.name} (franchise branch)`}</option>
                  ))}
                </select>
                <small className={styles.subtle}>Ownership is fixed at creation; only an administrator can transfer it later, with a reason.</small>
              </label>
              <label className={styles.field}>
                <span>Name</span>
                <input
                  value={createForm.name}
                  onChange={(event) => setCreateForm((prev) => ({ ...prev, name: event.target.value }))}
                  required
                />
              </label>
              <label className={styles.field}>
                <span>Location address</span>
                <input
                  value={createForm.locationAddress}
                  onChange={(event) => setCreateForm((prev) => ({ ...prev, locationAddress: event.target.value }))}
                  required
                />
              </label>
              <div className={styles.grid}>
                <label className={styles.field}>
                  <span>County</span>
                  <input
                    value={createForm.county}
                    onChange={(event) => setCreateForm((prev) => ({ ...prev, county: event.target.value }))}
                    required
                  />
                </label>
                <label className={styles.field}>
                  <span>Town</span>
                  <input
                    value={createForm.town}
                    onChange={(event) => setCreateForm((prev) => ({ ...prev, town: event.target.value }))}
                    required
                  />
                </label>
              </div>
              <div className={styles.grid}>
                <label className={styles.field}>
                  <span>Region</span>
                  <select
                    value={createForm.regionId}
                    onChange={(event) => setCreateForm((prev) => ({ ...prev, regionId: event.target.value }))}
                    required
                  >
                    <option value="">Select region</option>
                    {regions.map((region) => (
                      <option key={region.id} value={region.id}>{region.name}</option>
                    ))}
                  </select>
                </label>
                <label className={styles.field}>
                  <span>Branch code (optional)</span>
                  <input
                    value={createForm.branchCode}
                    onChange={(event) => setCreateForm((prev) => ({ ...prev, branchCode: event.target.value }))}
                  />
                </label>
              </div>
              <div className={styles.grid}>
                <label className={styles.field}>
                  <span>Contact phone (optional)</span>
                  <input
                    value={createForm.contactPhone}
                    onChange={(event) => setCreateForm((prev) => ({ ...prev, contactPhone: event.target.value }))}
                  />
                </label>
                <label className={styles.field}>
                  <span>Contact email (optional)</span>
                  <input
                    type="email"
                    value={createForm.contactEmail}
                    onChange={(event) => setCreateForm((prev) => ({ ...prev, contactEmail: event.target.value }))}
                  />
                </label>
              </div>
              <div className={styles.actions}>
                <button type="submit" disabled={createBranchMutation.isPending}>
                  {createBranchMutation.isPending ? 'Creating...' : 'Create branch'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCreateModalOpen(false)
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {transfer ? (
        <div className={styles.overlay} role="dialog" aria-modal="true" aria-labelledby="ownership-dialog-title">
          <div className={styles.modal}>
            <h2 id="ownership-dialog-title">{`Branch ownership · ${transfer.branchName}`}</h2>
            <form className={styles.form} onSubmit={submitTransfer}>
              <label className={styles.field}>
                <span>New owner</span>
                <select
                  value={transfer.organizationId}
                  onChange={(event) => setTransfer((prev) => (prev ? { ...prev, organizationId: event.target.value } : prev))}
                  required
                >
                  <option value="">Select owner</option>
                  {organizations
                    .filter((organization) => Number(organization.is_active) === 1 && organization.id !== transfer.currentOrganizationId)
                    .map((organization) => (
                      <option key={organization.id} value={organization.id}>
                        {organization.org_type === 'hq' ? `${organization.name} (HQ)` : `${organization.name} (franchise)`}
                      </option>
                    ))}
                </select>
              </label>
              <label className={styles.field}>
                <span>Reason (kept in the audit trail)</span>
                <textarea
                  value={transfer.reason}
                  onChange={(event) => setTransfer((prev) => (prev ? { ...prev, reason: event.target.value } : prev))}
                  required
                  minLength={5}
                  rows={3}
                />
              </label>
              <p className={styles.subtle}>Loans, clients and transactions stay with the branch. Reports follow the branch's current owner.</p>
              <div className={styles.actions}>
                <button type="submit" disabled={transferMutation.isPending}>
                  {transferMutation.isPending ? 'Saving...' : 'Save ownership'}
                </button>
                <button type="button" onClick={() => setTransfer(null)}>Cancel</button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  )
}
