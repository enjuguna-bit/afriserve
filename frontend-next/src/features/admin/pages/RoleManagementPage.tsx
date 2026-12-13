import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { AsyncState } from '../../../components/common/AsyncState'
import { useAuth } from '../../../hooks/useAuth'
import { createAccessRole, getAccessRoleHistory, getAccessRoleUsers, getAccessRoles, grantRolePermission, listUsers, revokeRolePermission, updateAccessRole, updateUserRoles } from '../../../services/adminService'
import type { AccessRole, AdminUser } from '../../../types/admin'
import { Stat } from '../../../components/common/Stat'
import styles from './RoleManagementPage.module.css'

const PERMISSION_GROUPS = [
  { label: 'Users and roles', prefix: 'user.' },
  { label: 'Borrowers', prefix: 'client.' },
  { label: 'Loans', prefix: 'loan.' },
  { label: 'Collections', prefix: 'collection.' },
  { label: 'Reports and analytics', prefix: 'report.' },
  { label: 'Mobile money', prefix: 'mobile_money.' },
  { label: 'Organization', prefix: 'branch.' },
  { label: 'Hierarchy', prefix: 'hierarchy.' },
  { label: 'System and audit', prefix: 'system.' },
]

type RoleDraft = {
  key: string
  name: string
  description: string
  baseRole: string
  permissions: string[]
  isActive: boolean
}

function toDraft(role: AccessRole): RoleDraft {
  return {
    key: role.key,
    name: role.label,
    description: role.description || '',
    baseRole: role.base_role,
    permissions: role.permissions.map((permission) => permission.permission_id),
    isActive: role.isActive,
  }
}

function userRoles(user: AdminUser) {
  const assigned = Array.isArray(user.assigned_roles) ? user.assigned_roles : [...(user.roles || []), user.role]
  return [...new Set(assigned.map((role) => String(role || '').trim()).filter(Boolean))]
}

export function RoleManagementPage() {
  const { user: currentUser } = useAuth()
  const queryClient = useQueryClient()
  const [selectedRoleKey, setSelectedRoleKey] = useState('')
  const [editingRole, setEditingRole] = useState<RoleDraft | null>(null)
  const [showUsers, setShowUsers] = useState(false)
  const [showHistory, setShowHistory] = useState(false)
  const [queryError, setQueryError] = useState('')
  const [bulkRoleKey, setBulkRoleKey] = useState('')
  const [bulkPermissionId, setBulkPermissionId] = useState('')
  const [bulkMessage, setBulkMessage] = useState('')

  const rolesQuery = useQuery({ queryKey: ['admin', 'access-roles'], queryFn: getAccessRoles })
  const roles = rolesQuery.data?.roles || []
  const selectedRole = roles.find((role) => role.key === selectedRoleKey) || null
  // Only compared by value (JSON) in the save handler, so no memoisation is needed;
  // the React Compiler could not preserve the previous manual useMemo.
  const selectedPermissions = selectedRole?.permissions.map((permission) => permission.permission_id) || []
  const roleUsersQuery = useQuery({
    queryKey: ['admin', 'access-role-users', selectedRoleKey],
    queryFn: () => getAccessRoleUsers(selectedRoleKey),
    enabled: Boolean(selectedRoleKey && showUsers),
  })
  const roleHistoryQuery = useQuery({
    queryKey: ['admin', 'access-role-history', selectedRoleKey],
    queryFn: () => getAccessRoleHistory(selectedRoleKey),
    enabled: Boolean(selectedRoleKey && showHistory),
  })
  const usersQuery = useQuery({
    queryKey: ['admin', 'users', 'role-assignment'],
    queryFn: () => listUsers({ limit: 500, offset: 0, sortBy: 'fullName', sortOrder: 'asc' }),
    enabled: Boolean(selectedRoleKey && showUsers),
  })

  const saveMutation = useMutation({
    mutationFn: async (draft: RoleDraft) => {
      if (draft.key) {
        const changedPermissions = JSON.stringify([...draft.permissions].sort()) !== JSON.stringify([...selectedPermissions].sort())
        if (changedPermissions && !window.confirm(`Update permissions for every user assigned to “${draft.name}”? Their access will refresh automatically.`)) {
          throw new Error('Role update cancelled.')
        }
        return updateAccessRole(draft.key, {
          name: draft.name,
          description: draft.description,
          permissions: draft.permissions,
          isActive: draft.isActive,
        })
      }
      return createAccessRole({
        name: draft.name,
        description: draft.description,
        baseRole: draft.baseRole,
        permissions: draft.permissions,
      })
    },
    onSuccess: async () => {
      setEditingRole(null)
      await queryClient.invalidateQueries({ queryKey: ['admin', 'access-roles'] })
      await queryClient.invalidateQueries({ queryKey: ['admin', 'user-roles'] })
    },
    onError: (error) => setQueryError(error instanceof Error ? error.message : 'Could not save the role.'),
  })

  const assignmentMutation = useMutation({
    mutationFn: ({ target, assign }: { target: AdminUser; assign: boolean }) => {
      const rolesForUser = userRoles(target)
      const nextRoles = assign
        ? [...new Set([...rolesForUser, selectedRoleKey])]
        : rolesForUser.filter((role) => role !== selectedRoleKey)
      const assignedRoles = nextRoles.length > 0 ? nextRoles : [target.role]
      const primaryRole = assignedRoles.includes(target.role) ? target.role : assignedRoles[0]
      return updateUserRoles(target.id, {
        role: primaryRole,
        roles: assignedRoles,
        branchId: target.branch_id,
        branchIds: target.assigned_branch_ids || [],
        primaryRegionId: target.primary_region_id,
      })
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['admin', 'access-role-users', selectedRoleKey] }),
        queryClient.invalidateQueries({ queryKey: ['admin', 'users'] }),
        queryClient.invalidateQueries({ queryKey: ['admin', 'access-roles'] }),
      ])
    },
    onError: (error) => setQueryError(error instanceof Error ? error.message : 'Could not update the user role.'),
  })

  // One action: grant or revoke one permission for every user in a role (admins and IT).
  const bulkMutation = useMutation({
    mutationFn: ({ action }: { action: 'grant' | 'revoke' }) => (action === 'grant'
      ? grantRolePermission(bulkRoleKey, bulkPermissionId)
      : revokeRolePermission(bulkRoleKey, bulkPermissionId)),
    onSuccess: async (result) => {
      setQueryError('')
      setBulkMessage(result.changed
        ? `${result.message} (${result.affectedUserCount} user${result.affectedUserCount === 1 ? '' : 's'}; their access refreshes automatically).`
        : result.message)
      await queryClient.invalidateQueries({ queryKey: ['admin', 'access-roles'] })
    },
    onError: (error) => {
      setBulkMessage('')
      setQueryError(error instanceof Error ? error.message : 'Could not change the role permission.')
    },
  })

  function runBulkChange(action: 'grant' | 'revoke') {
    const role = roles.find((entry) => entry.key === bulkRoleKey)
    if (!role || !bulkPermissionId) return
    const verb = action === 'grant' ? 'Give' : 'Remove'
    const preposition = action === 'grant' ? 'to' : 'from'
    if (window.confirm(`${verb} "${bulkPermissionId}" ${preposition} every user with the ${role.label} role (${Number(role.assigned_users || 0)} assigned)?`)) {
      bulkMutation.mutate({ action })
    }
  }

  function togglePermission(permissionId: string) {
    setEditingRole((draft) => {
      if (!draft) return draft
      const permissions = new Set(draft.permissions)
      if (permissions.has(permissionId)) permissions.delete(permissionId)
      else permissions.add(permissionId)
      return { ...draft, permissions: [...permissions].sort() }
    })
  }

  if (rolesQuery.isLoading) return <AsyncState loading loadingText="Loading roles..." />
  if (rolesQuery.isError || !rolesQuery.data) return <AsyncState error errorText="Could not load role definitions." onRetry={() => { void rolesQuery.refetch() }} />

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>Access control</p>
          <h1>Roles and permissions</h1>
          <p>Manage role access for this organization. Permission changes apply to every assigned user.</p>
        </div>
        <button type="button" className={styles.primaryButton} onClick={() => {
          setQueryError('')
          setEditingRole({ key: '', name: '', description: '', baseRole: 'loan_officer', permissions: [], isActive: true })
        }}>Create role</button>
      </header>

      {queryError ? <p className={styles.error} role="alert">{queryError}</p> : null}

      <section className={styles.detailPanel} aria-label="Change a permission for a whole role">
        <div className={styles.panelHeader}>
          <div>
            <p className={styles.eyebrow}>One step</p>
            <h2>Give or remove a permission for everyone in a role</h2>
          </div>
        </div>
        <div className={styles.bulkRow}>
          <label>
            <span>Role</span>
            <select value={bulkRoleKey} onChange={(event) => { setBulkRoleKey(event.target.value); setBulkMessage('') }}>
              <option value="">Choose a role</option>
              {roles.filter((role) => !role.isProtected).map((role) => (
                <option key={role.key} value={role.key}>{role.label} ({Number(role.assigned_users || 0)} assigned)</option>
              ))}
            </select>
          </label>
          <label>
            <span>Permission</span>
            <select value={bulkPermissionId} onChange={(event) => { setBulkPermissionId(event.target.value); setBulkMessage('') }}>
              <option value="">Choose a permission</option>
              {rolesQuery.data.permissions.map((permission) => (
                <option key={permission.permission_id} value={permission.permission_id}>
                  {permission.permission_id}{roles.find((role) => role.key === bulkRoleKey)?.permissions.some((entry) => entry.permission_id === permission.permission_id) ? ' (has it)' : ''}
                </option>
              ))}
            </select>
          </label>
          <div className={styles.actions}>
            <button type="button" className={styles.primaryButton} disabled={!bulkRoleKey || !bulkPermissionId || bulkMutation.isPending} onClick={() => runBulkChange('grant')}>Give to all</button>
            <button type="button" disabled={!bulkRoleKey || !bulkPermissionId || bulkMutation.isPending} onClick={() => runBulkChange('revoke')}>Remove from all</button>
          </div>
        </div>
        {bulkMessage ? <p role="status">{bulkMessage}</p> : null}
      </section>

      <section className={styles.roleGrid} aria-label="Available roles">
        {roles.map((role) => (
          <article key={role.key} className={`${styles.roleCard} ${selectedRoleKey === role.key ? styles.selectedCard : ''}`}>
            <div className={styles.roleCardHeader}>
              <div>
                <span className={styles.roleType}>{role.isSystem ? 'System role' : 'Custom role'}</span>
                <h2>{role.label}</h2>
              </div>
              {role.isProtected ? <span className={styles.protectedBadge}>Protected</span> : null}
            </div>
            <p className={styles.roleDescription}>{role.description}</p>
            <div className={styles.roleMeta}>
              <Stat size="md" label="Assigned" value={Number(role.assigned_users || 0)} />
              <Stat size="md" label="Active" value={Number(role.active_users || 0)} />
              <Stat size="md" label="Permissions" value={role.permissions.length} />
            </div>
            <div className={styles.actions}>
              <button type="button" onClick={() => { setSelectedRoleKey(role.key); setShowUsers(true); setShowHistory(false) }}>Users</button>
              <button type="button" onClick={() => { setSelectedRoleKey(role.key); setShowHistory(true); setShowUsers(false) }}>History</button>
              <button type="button" disabled={role.isProtected} onClick={() => {
                setQueryError('')
                setSelectedRoleKey(role.key)
                setEditingRole(toDraft(role))
              }}>Edit</button>
              {!role.isSystem ? (
                <button type="button" onClick={() => {
                  if (window.confirm(`${role.isActive ? 'Deactivate' : 'Reactivate'} ${role.label}?`)) {
                    saveMutation.mutate({ ...toDraft(role), isActive: !role.isActive })
                  }
                }}>{role.isActive ? 'Deactivate' : 'Reactivate'}</button>
              ) : null}
            </div>
          </article>
        ))}
      </section>

      {selectedRole && showUsers ? (
        <section className={styles.detailPanel}>
          <div className={styles.panelHeader}>
            <div><p className={styles.eyebrow}>Assignments</p><h2>{selectedRole.label} users</h2></div>
            <button type="button" onClick={() => setShowUsers(false)}>Close</button>
          </div>
          {usersQuery.isLoading || roleUsersQuery.isLoading ? <p>Loading users…</p> : null}
          {usersQuery.isError || roleUsersQuery.isError ? <p className={styles.error}>Could not load role assignments.</p> : null}
          {usersQuery.data && roleUsersQuery.data ? (
            <div className={styles.userList}>
              {usersQuery.data.data.map((target) => {
                const assigned = userRoles(target).includes(selectedRole.key)
                const assignedIds = new Set(roleUsersQuery.data.users.map((entry) => Number(entry.id)))
                const hasRole = assigned || assignedIds.has(target.id)
                const canRemove = userRoles(target).length > 1 || !selectedRole.isSystem
                return (
                  <div className={styles.userRow} key={target.id}>
                    <div><strong>{target.full_name}</strong><span>{target.email} · {target.branch_name || 'Organization scope'}</span></div>
                    {target.id === currentUser?.id ? <span className={styles.muted}>Current user</span> : (
                      <button
                        type="button"
                        disabled={assignmentMutation.isPending || (hasRole && !canRemove)}
                        onClick={() => assignmentMutation.mutate({ target, assign: !hasRole })}
                      >{hasRole ? (canRemove ? 'Remove role' : 'Keep one role') : 'Assign role'}</button>
                    )}
                  </div>
                )
              })}
            </div>
          ) : null}
        </section>
      ) : null}

      {selectedRole && showHistory ? (
        <section className={styles.detailPanel}>
          <div className={styles.panelHeader}>
            <div><p className={styles.eyebrow}>Audit trail</p><h2>{selectedRole.label} history</h2></div>
            <button type="button" onClick={() => setShowHistory(false)}>Close</button>
          </div>
          {roleHistoryQuery.isLoading ? <p>Loading role history…</p> : null}
          {roleHistoryQuery.isError ? <p className={styles.error}>Could not load role history.</p> : null}
          {roleHistoryQuery.data?.entries.length === 0 ? <p className={styles.muted}>No role changes recorded yet.</p> : null}
          {roleHistoryQuery.data?.entries.map((entry, index) => (
            <article className={styles.historyRow} key={String(entry.id || index)}>
              <strong>{String(entry.action || '').replaceAll('.', ' ')}</strong>
              <span>{String(entry.actor_name || 'System')} · {String(entry.created_at || '')}</span>
              <pre>{String(entry.details || '')}</pre>
            </article>
          ))}
        </section>
      ) : null}

      {editingRole ? (
        <div className={styles.overlay} role="presentation" onClick={() => setEditingRole(null)}>
          <section className={styles.editor} role="dialog" aria-modal="true" aria-labelledby="role-editor-title" onClick={(event) => event.stopPropagation()}>
            <div className={styles.panelHeader}>
              <div><p className={styles.eyebrow}>{editingRole.key ? 'Edit role' : 'New custom role'}</p><h2 id="role-editor-title">{editingRole.key ? editingRole.name : 'Create a role'}</h2></div>
              <button type="button" onClick={() => setEditingRole(null)} aria-label="Close role editor">Close</button>
            </div>
            <label className={styles.field}>Role name
              <input value={editingRole.name} maxLength={80} onChange={(event) => setEditingRole({ ...editingRole, name: event.target.value })} />
            </label>
            <label className={styles.field}>Description
              <textarea rows={2} maxLength={500} value={editingRole.description} onChange={(event) => setEditingRole({ ...editingRole, description: event.target.value })} />
            </label>
            {!editingRole.key ? (
              <label className={styles.field}>Organizational scope
                <select value={editingRole.baseRole} onChange={(event) => setEditingRole({ ...editingRole, baseRole: event.target.value })}>
                  {roles.filter((role) => role.isSystem && !role.isProtected && role.isActive).map((role) => (
                    <option key={role.key} value={role.key}>{role.label}</option>
                  ))}
                </select>
              </label>
            ) : null}
            <div className={styles.permissionHeading}>
              <h3>Permissions</h3><span>{editingRole.permissions.length} selected</span>
            </div>
            <div className={styles.permissionGroups}>
              {PERMISSION_GROUPS.map((group) => {
                const entries = rolesQuery.data.permissions.filter((permission) => permission.permission_id.startsWith(group.prefix))
                if (entries.length === 0) return null
                return (
                  <details key={group.prefix} open>
                    <summary>{group.label}</summary>
                    <div className={styles.permissionList}>
                      {entries.map((permission) => (
                        <label key={permission.permission_id} className={styles.permissionRow}>
                          <input type="checkbox" checked={editingRole.permissions.includes(permission.permission_id)} onChange={() => togglePermission(permission.permission_id)} />
                          <span><strong>{permission.permission_id}</strong><small>{permission.description}</small></span>
                        </label>
                      ))}
                    </div>
                  </details>
                )
              })}
              {rolesQuery.data.permissions.filter((permission) => !PERMISSION_GROUPS.some((group) => permission.permission_id.startsWith(group.prefix))).length > 0 ? (
                <details open>
                  <summary>Other permissions</summary>
                  <div className={styles.permissionList}>
                    {rolesQuery.data.permissions.filter((permission) => !PERMISSION_GROUPS.some((group) => permission.permission_id.startsWith(group.prefix))).map((permission) => (
                      <label key={permission.permission_id} className={styles.permissionRow}>
                        <input type="checkbox" checked={editingRole.permissions.includes(permission.permission_id)} onChange={() => togglePermission(permission.permission_id)} />
                        <span><strong>{permission.permission_id}</strong><small>{permission.description}</small></span>
                      </label>
                    ))}
                  </div>
                </details>
              ) : null}
            </div>
            <footer className={styles.editorActions}>
              <button type="button" onClick={() => setEditingRole(null)}>Cancel</button>
              <button type="button" className={styles.primaryButton} disabled={saveMutation.isPending} onClick={() => {
                setQueryError('')
                if (!editingRole.name.trim() || !editingRole.description.trim()) {
                  setQueryError('Add a role name and description before saving.')
                  return
                }
                saveMutation.mutate(editingRole)
              }}>{saveMutation.isPending ? 'Saving…' : 'Save role'}</button>
            </footer>
          </section>
        </div>
      ) : null}
    </main>
  )
}
