import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { hasAnyRole } from '../../../app/roleAccess'
import { useAuth } from '../../../hooks/useAuth'
import {
  createIdentityChangeRequest,
  listIdentityChangeRequests,
  reviewIdentityChangeRequest,
} from '../../../services/clientService'
import { queryKeys } from '../../../services/queryKeys'
import { useToastStore } from '../../../store/toastStore'
import type { IdentityChangeField, IdentityChangeRequest, IdentityChangeStatus } from '../../../types/client'
import { getApiErrorMessage } from '../../../utils/apiErrors'
import { formatDisplayDateTime } from '../../../utils/dateFormatting'
import styles from '../../loans/components/ApprovalDesk.module.css'

const QUERY_KEY = ['client-identity-change-requests']
// Same roles as the API (decision 2026-12-12).
const REQUEST_ROLES = ['admin', 'operations_manager', 'branch_manager', 'loan_officer']
const FIELD_LABELS: Record<IdentityChangeField, string> = {
  nationalId: 'National ID',
  phone: 'Phone number',
  kraPin: 'KRA PIN',
}
const STATUS_LABELS: Record<IdentityChangeStatus, string> = {
  pending: 'Waiting for admin approval',
  approved: 'Approved and applied',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
}

type AuthUser = ReturnType<typeof useAuth>['user']

function hasPermission(user: AuthUser, permission: string) {
  return !Array.isArray(user?.permissions) || user.permissions.includes(permission)
}

function useIdentityAccess() {
  const { user } = useAuth()
  const currentUserId = Number(user?.id || 0) || null
  return {
    currentUserId,
    canRequest: hasAnyRole(user, REQUEST_ROLES) && hasPermission(user, 'client.identity_change.request'),
    canReview: hasAnyRole(user, ['admin']) && hasPermission(user, 'client.pii.override'),
  }
}

function ChangeList({ request }: { request: IdentityChangeRequest }) {
  return (
    <ul className={styles.flagList}>
      {request.changes.map((change) => (
        <li key={change.field}>
          <strong>{FIELD_LABELS[change.field] || change.field}:</strong> {change.from || '(empty)'} → {change.to}
        </li>
      ))}
    </ul>
  )
}

function ReviewControls({ request, currentUserId, canReview }: { request: IdentityChangeRequest; currentUserId: number | null; canReview: boolean }) {
  const queryClient = useQueryClient()
  const pushToast = useToastStore((state) => state.pushToast)
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const isOwn = currentUserId != null && request.requestedByUserId === currentUserId

  const mutation = useMutation({
    mutationFn: (action: 'approve' | 'reject' | 'cancel') => reviewIdentityChangeRequest(request.id, action, note.trim() || undefined),
    onSuccess: (data) => {
      setError('')
      pushToast({ type: 'success', message: data.message })
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY })
      void queryClient.invalidateQueries({ queryKey: queryKeys.clients.all })
    },
    onError: (mutationError) => setError(getApiErrorMessage(mutationError, 'The decision was not saved.')),
  })

  if (request.status !== 'pending') {
    return (
      <span>
        {STATUS_LABELS[request.status]}
        {request.reviewedByName ? ` by ${request.reviewedByName}` : ''}
        {request.reviewedAt ? ` · ${formatDisplayDateTime(request.reviewedAt)}` : ''}
        {request.reviewNote ? ` — ${request.reviewNote}` : ''}
      </span>
    )
  }

  if (isOwn) {
    return (
      <div className={styles.reviewStack}>
        <span className={styles.muted}>You made this request, so a different admin must approve it.</span>
        <div className={styles.actions}>
          <button type="button" className={styles.secondary} disabled={mutation.isPending} onClick={() => mutation.mutate('cancel')}>
            {mutation.isPending ? 'Saving…' : 'Cancel request'}
          </button>
        </div>
        {error ? <p className={styles.errorText} role="alert">{error}</p> : null}
      </div>
    )
  }

  if (!canReview) {
    return <span className={styles.muted}>Waiting for an admin to approve.</span>
  }

  return (
    <div className={styles.reviewStack}>
      <input
        type="text"
        placeholder="Note (required to reject)"
        aria-label="Review note"
        value={note}
        onChange={(event) => setNote(event.target.value)}
      />
      <div className={styles.actions}>
        <button
          type="button"
          disabled={mutation.isPending}
          onClick={() => {
            const summary = request.changes.map((change) => `${FIELD_LABELS[change.field]}: ${change.from || '(empty)'} → ${change.to}`).join('\n')
            if (!window.confirm(`Apply this correction to ${request.clientName || `client #${request.clientId}`}?\n\n${summary}\n\nConfirm you have seen the supporting document.`)) return
            mutation.mutate('approve')
          }}
        >
          {mutation.isPending ? 'Saving…' : 'Approve and apply'}
        </button>
        <button
          type="button"
          className={styles.secondary}
          disabled={mutation.isPending}
          onClick={() => {
            if (note.trim().length < 5) {
              setError('Write a short reason (5+ characters) before rejecting.')
              return
            }
            mutation.mutate('reject')
          }}
        >
          Reject
        </button>
      </div>
      {error ? <p className={styles.errorText} role="alert">{error}</p> : null}
    </div>
  )
}

type ClientIdentity = { id: number; phone?: string | null; national_id?: string | null; kra_pin?: string | null }

/**
 * Client detail panel: shows the identity fields' correction history, lets allowed roles
 * request a correction, and lets admins (other than the requester) approve or reject.
 */
export function IdentityCorrectionPanel({ client }: { client: ClientIdentity }) {
  const queryClient = useQueryClient()
  const pushToast = useToastStore((state) => state.pushToast)
  const { currentUserId, canRequest, canReview } = useIdentityAccess()
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState({ nationalId: '', phone: '', kraPin: '', reason: '', evidenceUrl: '' })
  const [formError, setFormError] = useState('')
  const [warnings, setWarnings] = useState<string[]>([])

  const requestsQuery = useQuery({
    queryKey: [...QUERY_KEY, 'client', client.id],
    queryFn: () => listIdentityChangeRequests({ status: 'all', clientId: client.id }),
  })
  const requests = requestsQuery.data || []
  const pending = requests.find((request) => request.status === 'pending') || null

  const createMutation = useMutation({
    mutationFn: () => createIdentityChangeRequest(client.id, {
      ...(form.nationalId.trim() ? { nationalId: form.nationalId.trim() } : {}),
      ...(form.phone.trim() ? { phone: form.phone.trim() } : {}),
      ...(form.kraPin.trim() ? { kraPin: form.kraPin.trim().toUpperCase() } : {}),
      reason: form.reason.trim(),
      ...(form.evidenceUrl.trim() ? { evidenceUrl: form.evidenceUrl.trim() } : {}),
    }),
    onSuccess: (data) => {
      setFormError('')
      setWarnings(data.warnings || [])
      setForm({ nationalId: '', phone: '', kraPin: '', reason: '', evidenceUrl: '' })
      setOpen(false)
      pushToast({ type: 'success', message: data.message })
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY })
    },
    onError: (error) => setFormError(getApiErrorMessage(error, 'The request was not saved.')),
  })

  const submit = () => {
    if (!form.nationalId.trim() && !form.phone.trim() && !form.kraPin.trim()) {
      setFormError('Enter at least one corrected value.')
      return
    }
    if (form.reason.trim().length < 10) {
      setFormError('Explain the correction in at least 10 characters (for example which document you checked).')
      return
    }
    createMutation.mutate()
  }

  return (
    <section className={styles.panel} id="identity-correction" aria-labelledby="identity-correction-title">
      <div className={styles.panelHeader}>
        <div>
          <h2 id="identity-correction-title">Identity corrections</h2>
          <p className={styles.muted}>
            National ID, phone number and KRA PIN change only after an admin approves a correction request.
            The old and new values are kept in the audit log. KYC status is not changed.
          </p>
        </div>
        {canRequest && !pending && !open ? (
          <button type="button" onClick={() => setOpen(true)}>Request correction</button>
        ) : null}
      </div>

      {warnings.length > 0 ? (
        <ul className={styles.flagList} role="status">
          {warnings.map((warning) => <li key={warning}>{warning}</li>)}
        </ul>
      ) : null}

      {open ? (
        <div className={styles.limitForm}>
          <label className={styles.inlineField}>
            <span>National ID (now {client.national_id || 'empty'})</span>
            <input value={form.nationalId} onChange={(event) => setForm({ ...form, nationalId: event.target.value })} placeholder="Leave blank to keep" />
          </label>
          <label className={styles.inlineField}>
            <span>Phone (now {client.phone || 'empty'})</span>
            <input value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} placeholder="Leave blank to keep" inputMode="tel" />
          </label>
          <label className={styles.inlineField}>
            <span>KRA PIN (now {client.kra_pin || 'empty'})</span>
            <input value={form.kraPin} onChange={(event) => setForm({ ...form, kraPin: event.target.value })} placeholder="A123456789B" />
          </label>
          <label className={styles.inlineField}>
            <span>Reason</span>
            <input value={form.reason} onChange={(event) => setForm({ ...form, reason: event.target.value })} placeholder="e.g. Typo at onboarding; ID card checked" />
          </label>
          <label className={styles.inlineField}>
            <span>Document link (optional)</span>
            <input value={form.evidenceUrl} onChange={(event) => setForm({ ...form, evidenceUrl: event.target.value })} placeholder="https://…" inputMode="url" />
          </label>
          <div className={styles.actions}>
            <button type="button" disabled={createMutation.isPending} onClick={submit}>
              {createMutation.isPending ? 'Sending…' : 'Send for admin approval'}
            </button>
            <button type="button" className={styles.secondary} onClick={() => { setOpen(false); setFormError('') }}>Close</button>
          </div>
          {formError ? <p className={styles.errorText} role="alert">{formError}</p> : null}
        </div>
      ) : null}

      {requestsQuery.isLoading ? <p className={styles.muted} role="status">Loading corrections…</p> : null}
      {requestsQuery.isError ? <p className={styles.errorText} role="alert">{getApiErrorMessage(requestsQuery.error, 'Could not load corrections.')}</p> : null}
      {!requestsQuery.isLoading && !requestsQuery.isError && requests.length === 0 ? (
        <p className={styles.muted}>No corrections have been requested for this client.</p>
      ) : null}

      {requests.length > 0 ? (
        <div className={styles.tableScroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Change</th>
                <th>Reason</th>
                <th>Requested</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {requests.map((request) => (
                <tr key={request.id}>
                  <td><ChangeList request={request} /></td>
                  <td>
                    {request.reason}
                    {request.evidenceUrl ? <div><a href={request.evidenceUrl} target="_blank" rel="noreferrer">Document</a></div> : null}
                  </td>
                  <td>{request.requestedByName || `User #${request.requestedByUserId}`}<div className={styles.muted}>{formatDisplayDateTime(request.requestedAt)}</div></td>
                  <td><ReviewControls request={request} currentUserId={currentUserId} canReview={canReview} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  )
}

/** Approvals page queue: every pending identity correction in the admin's scope. */
export function IdentityCorrectionQueue() {
  const { currentUserId, canReview } = useIdentityAccess()
  const [status, setStatus] = useState<IdentityChangeStatus>('pending')
  const queueQuery = useQuery({
    queryKey: [...QUERY_KEY, 'queue', status],
    queryFn: () => listIdentityChangeRequests({ status }),
  })
  const rows = queueQuery.data || []

  return (
    <section className={styles.panel} aria-labelledby="identity-queue-title">
      <div className={styles.panelHeader}>
        <div>
          <h2 id="identity-queue-title">Identity corrections</h2>
          <p className={styles.muted}>Corrections of National ID, phone number or KRA PIN. An admin other than the requester must approve.</p>
        </div>
        <label className={styles.inlineField}>
          <span>Show</span>
          <select value={status} onChange={(event) => setStatus(event.target.value as IdentityChangeStatus)}>
            <option value="pending">Waiting for approval</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </label>
      </div>
      {queueQuery.isLoading ? <p className={styles.muted} role="status">Loading corrections…</p> : null}
      {queueQuery.isError ? <p className={styles.errorText} role="alert">{getApiErrorMessage(queueQuery.error, 'Could not load corrections.')}</p> : null}
      {!queueQuery.isLoading && !queueQuery.isError && rows.length === 0 ? (
        <p className={styles.muted}>{status === 'pending' ? 'No identity corrections are waiting.' : 'Nothing to show.'}</p>
      ) : null}
      {rows.length > 0 ? (
        <div className={styles.tableScroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Client</th>
                <th>Change</th>
                <th>Reason</th>
                <th>Requested</th>
                <th>Decision</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((request) => (
                <tr key={request.id}>
                  <td>
                    <Link to={`/clients/${request.clientId}`}>{request.clientName || `Client #${request.clientId}`}</Link>
                    {request.branchName ? <div className={styles.muted}>{request.branchName}</div> : null}
                  </td>
                  <td><ChangeList request={request} /></td>
                  <td>
                    {request.reason}
                    {request.evidenceUrl ? <div><a href={request.evidenceUrl} target="_blank" rel="noreferrer">Document</a></div> : null}
                  </td>
                  <td>{request.requestedByName || `User #${request.requestedByUserId}`}<div className={styles.muted}>{formatDisplayDateTime(request.requestedAt)}</div></td>
                  <td><ReviewControls request={request} currentUserId={currentUserId} canReview={canReview} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  )
}
