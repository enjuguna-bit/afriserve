import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { getLoanApprovalLimits, setBranchManagerApprovalLimit } from '../../../services/loanService'
import { useToastStore } from '../../../store/toastStore'
import { getApiErrorMessage } from '../../../utils/apiErrors'
import { formatDisplayDateTime } from '../../../utils/dateFormatting'
import styles from './ApprovalDesk.module.css'

const QUERY_KEY = ['loan-approval-limits']

function money(value: unknown) {
  return `Ksh ${Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`
}

/**
 * Tenant-wide branch-manager approval limit. Admins, area managers and investors can change
 * it; branch managers see it read-only so they know when a loan must go to someone else.
 */
export function ApprovalLimitPanel({ canEdit }: { canEdit: boolean }) {
  const queryClient = useQueryClient()
  const pushToast = useToastStore((state) => state.pushToast)
  const [draft, setDraft] = useState<string | null>(null)
  const [error, setError] = useState('')

  const limitsQuery = useQuery({ queryKey: QUERY_KEY, queryFn: getLoanApprovalLimits })
  const saveMutation = useMutation({
    mutationFn: (value: number | null) => setBranchManagerApprovalLimit(value),
    onSuccess: (data) => {
      queryClient.setQueryData(QUERY_KEY, data)
      setDraft(null)
      setError('')
      pushToast({
        type: 'success',
        message: data.branchManagerMaxPrincipal == null
          ? 'Branch managers can now approve loans of any amount.'
          : `Branch managers can now approve loans up to ${money(data.branchManagerMaxPrincipal)}.`,
      })
    },
    onError: (mutationError) => setError(getApiErrorMessage(mutationError, 'The limit was not saved.')),
  })

  const settings = limitsQuery.data
  const current = settings?.branchManagerMaxPrincipal ?? null
  const value = draft ?? (current == null ? '' : String(current))

  return (
    <section className={styles.panel} aria-labelledby="approval-limit-title">
      <div className={styles.panelHeader}>
        <div>
          <h2 id="approval-limit-title">Branch manager approval limit</h2>
          <p className={styles.muted}>Admins and investors can approve any amount. Loans above this limit must be approved by one of them.</p>
        </div>
      </div>
      {limitsQuery.isLoading ? <p className={styles.muted} role="status">Loading…</p> : null}
      {limitsQuery.isError ? <p className={styles.errorText} role="alert">{getApiErrorMessage(limitsQuery.error, 'Could not load the limit.')}</p> : null}
      {settings ? (
        <>
          <p>
            Current limit: <strong>{current == null ? 'No limit' : money(current)}</strong>
            {settings.source === 'server_config' ? <span className={styles.muted}> (server default)</span> : null}
            {settings.updatedAt ? <span className={styles.muted}> · changed {formatDisplayDateTime(settings.updatedAt)}</span> : null}
          </p>
          {canEdit ? (
            <form
              className={styles.limitForm}
              onSubmit={(event) => {
                event.preventDefault()
                const parsed = Number(value)
                if (!value.trim() || !Number.isFinite(parsed) || parsed <= 0) {
                  setError('Enter an amount greater than zero, or use “Remove limit”.')
                  return
                }
                saveMutation.mutate(parsed)
              }}
            >
              <label className={styles.inlineField}>
                <span>New limit (Ksh)</span>
                <input type="number" inputMode="numeric" min={1} step="1" value={value} onChange={(event) => setDraft(event.target.value)} />
              </label>
              <div className={styles.actions}>
                <button type="submit" disabled={saveMutation.isPending}>{saveMutation.isPending ? 'Saving…' : 'Save limit'}</button>
                {current != null ? (
                  <button
                    type="button"
                    className={styles.secondary}
                    disabled={saveMutation.isPending}
                    onClick={() => {
                      if (window.confirm('Remove the limit? Branch managers will be able to approve loans of any amount.')) {
                        saveMutation.mutate(null)
                      }
                    }}
                  >
                    Remove limit
                  </button>
                ) : null}
              </div>
              {error ? <p className={styles.errorText} role="alert">{error}</p> : null}
            </form>
          ) : null}
        </>
      ) : null}
    </section>
  )
}
