import { useMemo, useState, type FormEvent } from 'react'
import {
  useActiveBranches,
  useActivateUser,
  useCreateUser,
  useDeactivateUser,
  useResetUserPassword,
  useUserRoles,
  useUsers,
} from '../hooks/useAdmin'
import { AsyncState } from '../../../components/common/AsyncState'
import { useToastStore } from '../../../store/toastStore'
import type { CreateUserRequest } from '../../../types/admin'
import { formatDisplayText } from '../../../utils/displayFormatting'
import { buildBranchAreaOptions } from '../utils/branchAssignment'
import styles from './UserManagementPage.module.css'
import { getApiErrorMessage } from '../../../utils/apiErrors'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { OwnershipBadge } from '../../../components/common/OwnershipBadge'
import { linkUserOrganization, listOrganizations } from '../../../services/organizationService'
import { queryPolicies } from '../../../services/queryPolicies'
import { queryKeys } from '../../../services/queryKeys'

/** Roles whose visibility comes from an organization link (HQ / franchise, 2026-12-13). */
const ORGANIZATION_LINKED_ROLES = new Set(['investor', 'partner'])

type CreateUserFormState = {
  fullName: string
  email: string
  password: string
  role: string
  roles: string[]
  branchId: string
  areaKey: string
  branchIds: number[]
}

type ResetPasswordTarget = {
  userId: number
  fullName: string
}

type ResetPasswordFormState = {
  newPassword: string
  confirmPassword: string
}

type RoleOption = {
  key: string
  label: string
  branchAssignment: 'prohibited' | 'optional_multiple' | 'required_single' | 'required_multiple'
  scopePriority: number
}

const DEFAULT_ROLE = 'loan_officer'

function isStrongPassword(value: string): boolean {
  return /[a-z]/.test(value)
    && /[A-Z]/.test(value)
    && /[0-9]/.test(value)
    && /[^A-Za-z0-9]/.test(value)
    && value.length >= 12
}


export function UserManagementPage() {
  const [search, setSearch] = useState('')
  const [modalOpen, setModalOpen] = useState(false)
  const [createError, setCreateError] = useState<string | null>(null)
  const [resetPasswordTarget, setResetPasswordTarget] = useState<ResetPasswordTarget | null>(null)
  const [resetPasswordForm, setResetPasswordForm] = useState<ResetPasswordFormState>({
    newPassword: '',
    confirmPassword: '',
  })
  const [resetPasswordError, setResetPasswordError] = useState<string | null>(null)
  const [formState, setFormState] = useState<CreateUserFormState>({
    fullName: '',
    email: '',
    password: '',
    role: DEFAULT_ROLE,
    roles: [DEFAULT_ROLE],
    branchId: '',
    areaKey: '',
    branchIds: [],
  })

  const usersQuery = useUsers({ limit: 100, offset: 0, search: search || undefined })
  const queryClient = useQueryClient()
  const organizationsQuery = useQuery({
    queryKey: ['admin', 'organizations'],
    queryFn: listOrganizations,
    ...queryPolicies.list,
  })
  const organizations = organizationsQuery.data?.organizations ?? []
  const linkOrganizationMutation = useMutation({
    mutationFn: ({ userId, organizationId }: { userId: number; organizationId: number | null }) => (
      linkUserOrganization(userId, { organizationId, reason: 'Linked from user management' })
    ),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.admin.all })
    },
  })
  const rolesQuery = useUserRoles()
  const branchesQuery = useActiveBranches()
  const activateUserMutation = useActivateUser()
  const createUserMutation = useCreateUser()
  const deactivateUserMutation = useDeactivateUser()
  const resetPasswordMutation = useResetUserPassword()
  const pushToast = useToastStore((state) => state.pushToast)

  const roleOptions = useMemo<RoleOption[]>(() => {
    const fromApiRoles = Array.isArray(rolesQuery.data?.roles) ? rolesQuery.data.roles : []
    return fromApiRoles.length > 0
      ? fromApiRoles.map((entry) => ({
        key: entry.key,
        label: entry.label || entry.key,
        branchAssignment: entry.branchAssignment || 'prohibited',
        scopePriority: entry.scopePriority || 0,
      }))
      : [{ key: DEFAULT_ROLE, label: 'Loan Officer', branchAssignment: 'required_single', scopePriority: 1 }]
  }, [rolesQuery.data])
  const activeBranches = useMemo(() => branchesQuery.data?.data || [], [branchesQuery.data])
  const branchOptions = useMemo(
    () => activeBranches.map((branch) => ({
      id: Number(branch.id),
      label: `${formatDisplayText(branch.region_name, 'Region')} - ${formatDisplayText(branch.name, `Branch #${branch.id}`)}${formatDisplayText(branch.code, '') ? ` (${formatDisplayText(branch.code, '')})` : ''}`,
    })),
    [activeBranches],
  )
  const areaOptions = useMemo(() => buildBranchAreaOptions(activeBranches), [activeBranches])
  const selectedRole = useMemo(() => {
    const normalizedRole = formState.role.trim()
    if (roleOptions.some((entry) => entry.key === normalizedRole)) {
      return normalizedRole
    }
    return roleOptions[0]?.key || DEFAULT_ROLE
  }, [formState.role, roleOptions])
  const selectedRoles = useMemo(() => {
    const normalizedRoles = [...new Set(formState.roles.map((entry) => String(entry || '').trim()).filter(Boolean))]
    if (selectedRole && !normalizedRoles.includes(selectedRole)) {
      return [selectedRole, ...normalizedRoles]
    }
    return normalizedRoles.length > 0 ? normalizedRoles : (selectedRole ? [selectedRole] : [])
  }, [formState.roles, selectedRole])
  const effectiveAssignmentRole = useMemo(() => {
    const candidateRoles = selectedRoles
      .map((key) => roleOptions.find((entry) => entry.key === key))
      .filter((entry): entry is RoleOption => Boolean(entry))
    candidateRoles.sort((left, right) => {
      const priorityDifference = left.scopePriority - right.scopePriority
      if (priorityDifference !== 0) return priorityDifference
      if (left.key === selectedRole) return -1
      if (right.key === selectedRole) return 1
      return left.key.localeCompare(right.key)
    })
    return candidateRoles[0]?.key || selectedRole
  }, [roleOptions, selectedRole, selectedRoles])
  const assignmentRule = roleOptions.find((entry) => entry.key === effectiveAssignmentRole)?.branchAssignment || 'prohibited'
  const isAreaManagerRole = effectiveAssignmentRole === 'area_manager'
  const isMultiBranchRole = assignmentRule === 'optional_multiple' || assignmentRule === 'required_multiple'
  const isBranchScopedRole = assignmentRule === 'required_single'
  const isOptionalBranchAssignment = assignmentRule === 'optional_multiple'
  const selectedAreaOption = useMemo(() => {
    if (!isAreaManagerRole || areaOptions.length === 0) {
      return null
    }
    return areaOptions.find((option) => option.key === formState.areaKey) || null
  }, [areaOptions, formState.areaKey, isAreaManagerRole])
  const effectiveAreaKey = selectedAreaOption?.key || ''
  const effectiveBranchIds = isAreaManagerRole ? (selectedAreaOption?.branchIds || []) : formState.branchIds
  const preferredRole = roleOptions.some((entry) => entry.key === DEFAULT_ROLE)
    ? DEFAULT_ROLE
    : (roleOptions[0]?.key || DEFAULT_ROLE)

  function resetForm() {
    setFormState({
      fullName: '',
      email: '',
      password: '',
      role: preferredRole,
      roles: [preferredRole],
      branchId: '',
      areaKey: '',
      branchIds: [],
    })
    setCreateError(null)
  }

  function closeResetPasswordModal() {
    setResetPasswordTarget(null)
    setResetPasswordForm({
      newPassword: '',
      confirmPassword: '',
    })
    setResetPasswordError(null)
  }

  function handleCreateUser(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setCreateError(null)

    const fullName = formState.fullName.trim()
    const email = formState.email.trim().toLowerCase()
    const password = formState.password
    const role = selectedRole.trim()
    const roles = [...new Set(selectedRoles.map((entry) => entry.trim().toLowerCase()).filter(Boolean))]

    if (fullName.length < 2) {
      setCreateError('Full name must be at least 2 characters.')
      return
    }
    if (!email) {
      setCreateError('Email is required.')
      return
    }
    if (!isStrongPassword(password)) {
      setCreateError('Password must be at least 12 chars with upper, lower, number, and symbol.')
      return
    }
    if (!role) {
      setCreateError('Role is required.')
      return
    }

    const payload: CreateUserRequest = {
      fullName,
      email,
      password,
      role,
      roles: roles.includes(role) ? roles : [role, ...roles],
    }

    if (isBranchScopedRole) {
      const parsedBranchId = Number(formState.branchId)
      if (!Number.isInteger(parsedBranchId) || parsedBranchId <= 0) {
        setCreateError('Select a branch for this role.')
        return
      }
      payload.branchId = parsedBranchId
    }

    if (isMultiBranchRole) {
      if (isAreaManagerRole && !effectiveAreaKey.trim()) {
        setCreateError('Select an area for this role.')
        return
      }
      if (effectiveBranchIds.length === 0 && !isOptionalBranchAssignment) {
        setCreateError(isAreaManagerRole
          ? 'The selected area does not contain any active branches.'
          : 'Select at least one branch for this role.')
        return
      }
      if (effectiveBranchIds.length > 0) {
        payload.branchIds = effectiveBranchIds
      }
    }

    createUserMutation.mutate(payload, {
      onSuccess: () => {
        pushToast({ type: 'success', message: 'User created successfully.' })
        resetForm()
        setModalOpen(false)
      },
      onError: (error) => {
        const message = getApiErrorMessage(error, 'Failed to create user.')
        setCreateError(message)
        pushToast({ type: 'error', message })
      },
    })
  }

  function handleSubmitPasswordReset(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()

    if (!resetPasswordTarget) {
      return
    }

    const nextPassword = resetPasswordForm.newPassword
    const confirmPassword = resetPasswordForm.confirmPassword

    if (!nextPassword || !confirmPassword) {
      setResetPasswordError('Enter and confirm the new password.')
      return
    }
    if (!isStrongPassword(nextPassword)) {
      setResetPasswordError('Password must be at least 12 chars with upper, lower, number, and symbol.')
      return
    }
    if (nextPassword !== confirmPassword) {
      setResetPasswordError('Passwords do not match.')
      return
    }

    setResetPasswordError(null)
    resetPasswordMutation.mutate(
      {
        userId: resetPasswordTarget.userId,
        payload: { newPassword: nextPassword },
      },
      {
        onSuccess: () => {
          pushToast({ type: 'success', message: `Password reset for ${resetPasswordTarget.fullName}.` })
          closeResetPasswordModal()
        },
        onError: (error) => {
          const message = getApiErrorMessage(error, `Failed to reset password for ${resetPasswordTarget.fullName}.`)
          setResetPasswordError(message)
          pushToast({ type: 'error', message })
        },
      },
    )
  }

  return (
    <div>
      <div className={styles.header}>
        <h1>User Management</h1>
        <button
          type="button"
          onClick={() => {
            resetForm()
            setModalOpen(true)
          }}
        >
          Create user
        </button>
      </div>

      <div className={styles.toolbar}>
        <input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search by name or email"
        />
      </div>

      <AsyncState
        loading={usersQuery.isLoading}
        error={usersQuery.isError}
        empty={Boolean(usersQuery.data && usersQuery.data.data.length === 0)}
        loadingText="Loading users..."
        errorText="Unable to load users."
        emptyText="No users found."
        onRetry={() => {
          void usersQuery.refetch()
        }}
      />

      {usersQuery.data && usersQuery.data.data.length > 0 ? (
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Name</th>
              <th>Role</th>
              <th>Branch</th>
              <th>Organization</th>
              <th>Status</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {(usersQuery.data?.data ?? []).map((user) => {
              const displayName = formatDisplayText(user.full_name, `User #${user.id}`)
              const roleNames = Array.isArray(user.roles)
                ? user.roles.map((role) => formatDisplayText(role, '')).filter(Boolean)
                : []
              const roleLabel = roleNames.length > 0 ? roleNames.join(', ') : formatDisplayText(user.role)

              return (
                <tr key={user.id}>
                  <td>{displayName}</td>
                  <td>{roleLabel}</td>
                  <td>{formatDisplayText(user.branch_name)}</td>
                  <td>
                    {ORGANIZATION_LINKED_ROLES.has(String(user.role || '').toLowerCase()) ? (
                      <select
                        aria-label={`Organization for ${displayName}`}
                        value={user.organization_id ? String(user.organization_id) : ''}
                        disabled={linkOrganizationMutation.isPending}
                        onChange={(event) => {
                          const organizationId = event.target.value ? Number(event.target.value) : null
                          linkOrganizationMutation.mutate({ userId: user.id, organizationId }, {
                            onSuccess: () => {
                              pushToast({ type: 'success', message: `${displayName} ${organizationId ? 'linked to the organization' : 'unlinked'}. They must sign in again.` })
                            },
                            onError: (error) => {
                              pushToast({ type: 'error', message: getApiErrorMessage(error, `Failed to update ${displayName}'s organization.`) })
                            },
                          })
                        }}
                      >
                        <option value="">Not linked (sees assigned branches only)</option>
                        {organizations.map((organization) => (
                          <option key={organization.id} value={organization.id}>
                            {organization.org_type === 'hq' ? `${organization.name} (HQ)` : organization.name}
                          </option>
                        ))}
                      </select>
                    ) : user.branch_id ? (
                      <OwnershipBadge type={user.branch_ownership_type} short />
                    ) : (
                      <span className={styles.subtle}>Network</span>
                    )}
                  </td>
                  <td>{user.is_active === 1 ? 'active' : 'inactive'}</td>
                  <td>
                    <div className={styles.actions}>
                      <button
                        type="button"
                        disabled={activateUserMutation.isPending || deactivateUserMutation.isPending}
                        onClick={() => {
                          const isActive = user.is_active === 1
                          const mutation = isActive ? deactivateUserMutation : activateUserMutation
                          mutation.mutate(user.id, {
                            onSuccess: () => {
                              pushToast({ type: 'success', message: `User ${displayName} ${isActive ? 'deactivated' : 'reactivated'}.` })
                            },
                            onError: (error) => {
                              pushToast({
                                type: 'error',
                                message: getApiErrorMessage(error, `Failed to ${isActive ? 'deactivate' : 'reactivate'} ${displayName}.`),
                              })
                            },
                          })
                        }}
                      >
                        {activateUserMutation.isPending || deactivateUserMutation.isPending
                          ? (user.is_active === 1 ? 'Deactivating...' : 'Reactivating...')
                          : (user.is_active === 1 ? 'Deactivate' : 'Reactivate')}
                      </button>
                      <button
                        type="button"
                        disabled={resetPasswordMutation.isPending && resetPasswordTarget?.userId === user.id}
                        onClick={() => {
                          setResetPasswordTarget({ userId: user.id, fullName: displayName })
                          setResetPasswordForm({
                            newPassword: '',
                            confirmPassword: '',
                          })
                          setResetPasswordError(null)
                        }}
                      >
                        Reset password
                      </button>
                    </div>
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      ) : null}

      {modalOpen ? (
        <div className={styles.overlay} role="dialog" aria-modal="true">
          <div className={styles.modal}>
            <h2>Create user</h2>
            <form className={styles.form} onSubmit={handleCreateUser}>
              <label className={styles.field}>
                <span>Full name</span>
                <input
                  value={formState.fullName}
                  onChange={(event) => setFormState((prev) => ({ ...prev, fullName: event.target.value }))}
                  required
                />
              </label>
              <label className={styles.field}>
                <span>Email</span>
                <input
                  type="email"
                  value={formState.email}
                  onChange={(event) => setFormState((prev) => ({ ...prev, email: event.target.value }))}
                  required
                />
              </label>
              <label className={styles.field}>
                <span>Password</span>
                <input
                  type="password"
                  value={formState.password}
                  onChange={(event) => setFormState((prev) => ({ ...prev, password: event.target.value }))}
                  required
                />
              </label>
              <label className={styles.field}>
                <span>Role</span>
                <select
                  value={selectedRole}
                  onChange={(event) => {
                    const nextRole = event.target.value
                    setFormState((prev) => ({
                      ...prev,
                      role: nextRole,
                      roles: [nextRole],
                      branchId: '',
                      areaKey: nextRole === 'area_manager' ? prev.areaKey : '',
                      branchIds: [],
                    }))
                    setCreateError(null)
                  }}
                >
                  {roleOptions.map((role) => (
                    <option key={role.key} value={role.key}>{role.label}</option>
                  ))}
                </select>
              </label>
              <label className={styles.field}>
                <span>Assigned roles</span>
                <select
                  multiple
                  className={styles.multiSelect}
                  value={selectedRoles}
                  onChange={(event) => {
                    const selectedRoles = Array.from(event.currentTarget.selectedOptions).map((option) => option.value)
                    const deduped = [...new Set(selectedRoles)]
                    const nextRoles = deduped.includes(selectedRole) ? deduped : [selectedRole, ...deduped]
                    setFormState((prev) => ({ ...prev, roles: nextRoles }))
                    setCreateError(null)
                  }}
                >
                  {roleOptions.map((role) => (
                    <option key={role.key} value={role.key}>{role.label}</option>
                  ))}
                </select>
              </label>

              {isBranchScopedRole ? (
                <label className={styles.field}>
                  <span>Branch</span>
                  <select
                    value={formState.branchId}
                    onChange={(event) => setFormState((prev) => ({ ...prev, branchId: event.target.value }))}
                  >
                    <option value="">Select branch</option>
                    {branchOptions.map((branch) => (
                      <option key={branch.id} value={branch.id}>{branch.label}</option>
                    ))}
                  </select>
                </label>
              ) : null}

              {isAreaManagerRole ? (
                <div className={styles.field}>
                  <span>Area</span>
                  <select
                    value={effectiveAreaKey}
                    onChange={(event) => {
                      const nextArea = areaOptions.find((option) => option.key === event.target.value)
                      setFormState((prev) => ({
                        ...prev,
                        areaKey: event.target.value,
                        branchIds: nextArea?.branchIds || [],
                      }))
                      setCreateError(null)
                    }}
                  >
                    <option value="">Select area</option>
                    {areaOptions.map((option) => (
                      <option key={option.key} value={option.key}>
                        {option.label} ({option.branchCount} branches)
                      </option>
                    ))}
                  </select>
                  {selectedAreaOption ? (
                    <div className={styles.assignmentPreview}>
                      <div className={styles.assignmentPreviewTitle}>
                        {selectedAreaOption.branchCount} active branches will be assigned from {selectedAreaOption.label}.
                      </div>
                      <div className={styles.assignmentPreviewList}>
                        {selectedAreaOption.branchLabels.map((branchLabel) => (
                          <span key={branchLabel} className={styles.assignmentPreviewChip}>{branchLabel}</span>
                        ))}
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : null}

              {isMultiBranchRole && !isAreaManagerRole ? (
                <label className={styles.field}>
                  <span>Branches{isOptionalBranchAssignment ? ' (optional)' : ''}</span>
                  <select
                    multiple
                    className={styles.multiSelect}
                    value={effectiveBranchIds.map(String)}
                    onChange={(event) => {
                      const selectedIds = Array.from(event.currentTarget.selectedOptions)
                        .map((option) => Number(option.value))
                        .filter((value) => Number.isInteger(value) && value > 0)
                      setFormState((prev) => ({ ...prev, branchIds: selectedIds }))
                    }}
                  >
                    {branchOptions.map((branch) => (
                      <option key={branch.id} value={branch.id}>
                        {branch.label}
                      </option>
                    ))}
                  </select>
                </label>
              ) : null}

              {createError ? <p className={styles.error}>{createError}</p> : null}
              <div className={styles.modalActions}>
                <button type="submit" disabled={createUserMutation.isPending}>
                  {createUserMutation.isPending ? 'Creating...' : 'Create user'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setModalOpen(false)
                    setCreateError(null)
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {resetPasswordTarget ? (
        <div className={styles.overlay} role="dialog" aria-modal="true">
          <div className={styles.modal}>
            <h2>Reset password</h2>
            <p className={styles.helperText}>Set a new password for {resetPasswordTarget.fullName}. Existing sessions will be invalidated.</p>
            <form className={styles.form} onSubmit={handleSubmitPasswordReset}>
              <label className={styles.field}>
                <span>New password</span>
                <input
                  type="password"
                  value={resetPasswordForm.newPassword}
                  onChange={(event) => {
                    setResetPasswordForm((prev) => ({ ...prev, newPassword: event.target.value }))
                    setResetPasswordError(null)
                  }}
                  autoComplete="new-password"
                  required
                />
              </label>
              <label className={styles.field}>
                <span>Confirm password</span>
                <input
                  type="password"
                  value={resetPasswordForm.confirmPassword}
                  onChange={(event) => {
                    setResetPasswordForm((prev) => ({ ...prev, confirmPassword: event.target.value }))
                    setResetPasswordError(null)
                  }}
                  autoComplete="new-password"
                  required
                />
              </label>
              <p className={styles.helperText}>Password must be at least 12 characters and include uppercase, lowercase, number, and symbol.</p>
              {resetPasswordError ? <p className={styles.error}>{resetPasswordError}</p> : null}
              <div className={styles.modalActions}>
                <button type="submit" disabled={resetPasswordMutation.isPending}>
                  {resetPasswordMutation.isPending ? 'Resetting...' : 'Reset password'}
                </button>
                <button type="button" onClick={closeResetPasswordModal}>
                  Cancel
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  )
}
