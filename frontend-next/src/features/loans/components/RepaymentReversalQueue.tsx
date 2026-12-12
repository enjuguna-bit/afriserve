import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { listRepaymentReversals, reviewRepaymentReversal } from '../../../services/loanService'
import { queryKeys } from '../../../services/queryKeys'
import { useToastStore } from '../../../store/toastStore'
import { getApiErrorMessage } from '../../../utils/apiErrors'
import { formatDisplayDateTime } from '../../../utils/dateFormatting'
import styles from './ApprovalDesk.module.css'

const QUERY_KEY = ['repayment-reversals']

function money(value: unknown) {
  return `Ksh ${Number(value || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

/**
 * Finance checker queue for repayment reversals. The person who asked for a reversal
 * (or who recorded the payment) cannot approve it; the buttons say so instead of failing.
 */
export function RepaymentReversalQueue({ currentUserId }: { currentUserId: number | null }) {
  const queryClient = useQueryClient()
  const pushToast = useToastStore((state) => state.pushToast)
  const [status, setStatus] = useState<'pending' | 'approved' | 'rejected'>('pending')
  const [notes, setNotes] = useState<Record<number, string>>({})
  const [errors, setErrors] = useState<Record<number, string>>({})

  const reversalsQuery = useQuery({
    queryKey: [...QUERY_KEY, status],
    queryFn: () => listRepaymentReversals(status),
  })

  const reviewMutation = useMutation({
    mutationFn: (input: { requestId: number; decision: 'approve' | 'reject'; note?: string }) =>
      reviewRepaymentReversal(input.requestId, input.decision, input.note),
    onSuccess: (_data, input) => {
      setErrors((current) => ({ ...current, [input.requestId]: '' }))
      pushToast({
        type: 'success',
        message: input.decision === 'approve'
          ? 'Reversal approved. The balance has been restored and the payment is marked as reversed.'
          : 'Reversal request declined. The payment stands.',
      })
      void queryClient.invalidateQueries({ queryKey: QUERY_KEY })
      void queryClient.invalidateQueries({ queryKey: queryKeys.loans.all })
    },
    onError: (error, input) => {
      setErrors((current) => ({ ...current, [input.requestId]: getApiErrorMessage(error, 'The decision was not saved.') }))
    },
  })

  const rows = reversalsQuery.data || []

  return (
    <section className={styles.panel} aria-labelledby="reversal-queue-title">
      <div className={styles.panelHeader}>
        <div>
          <h2 id="reversal-queue-title">Repayment reversals</h2>
          <p className={styles.muted}>A second finance user must approve each reversal. Only payments in open periods can be reversed.</p>
        </div>
        <label className={styles.inlineField}>
          <span>Show</span>
          <select value={status} onChange={(event) => setStatus(event.target.value as typeof status)}>
            <option value="pending">Waiting for review</option>
            <option value="approved">Approved</option>
            <option value="rejected">Declined</option>
          </select>
        </label>
      </div>

      {reversalsQuery.isLoading ? <p className={styles.muted} role="status">Loading reversal requests…</p> : null}
      {reversalsQuery.isError ? (
        <p className={styles.errorText} role="alert">{getApiErrorMessage(reversalsQuery.error, 'Could not load reversal requests.')}</p>
      ) : null}
      {!reversalsQuery.isLoading && !reversalsQuery.isError && rows.length === 0 ? (
        <p className={styles.muted}>{status === 'pending' ? 'No reversals are waiting for review.' : 'Nothing to show.'}</p>
      ) : null}

      {rows.length > 0 ? (
        <div className={styles.tableScroll}>
          <table className={styles.table}>
            <thead>
              <tr>
                <th>Payment</th>
                <th>Reason</th>
                <th>Requested</th>
                <th>Decision</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => {
                const isOwnRequest = currentUserId != null && row.requested_by_user_id === currentUserId
                const isOwnPayment = currentUserId != null && row.repayment_recorded_by_user_id === currentUserId
                const blockedReason = isOwnRequest
                  ? 'You asked for this reversal, so another finance user must decide.'
                  : isOwnPayment
                    ? 'You recorded this payment, so another finance user must decide.'
                    : ''
                const busy = reviewMutation.isPending && reviewMutation.variables?.requestId === row.id
                return (
                  <tr key={row.id}>
                    <td>
                      <strong>{money(row.amount)}</strong>
                      <div className={styles.muted}>Paid {formatDisplayDateTime(row.repayment_paid_at)}</div>
                      <Link to={`/loans/${row.loan_id}?workspace=operations`}>Loan #{row.loan_id}</Link>
                    </td>
                    <td>{row.reason || '-'}</td>
                    <td>{formatDisplayDateTime(row.requested_at)}</td>
                    <td>
                      {row.status !== 'pending' ? (
                        <span>{row.status === 'approved' ? 'Approved' : 'Declined'} {formatDisplayDateTime(row.reviewed_at)}{row.review_note ? ` — ${row.review_note}` : ''}</span>
                      ) : blockedReason ? (
                        <span className={styles.muted}>{blockedReason}</span>
                      ) : (
                        <div className={styles.reviewStack}>
                          <input
                            type="text"
                            placeholder="Note (optional)"
                            value={notes[row.id] || ''}
                            onChange={(event) => setNotes((current) => ({ ...current, [row.id]: event.target.value }))}
                          />
                          <div className={styles.actions}>
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => {
                                if (!window.confirm(`Reverse the payment of ${money(row.amount)} on loan #${row.loan_id}? The loan balance goes back up by this amount.`)) return
                                reviewMutation.mutate({ requestId: row.id, decision: 'approve', note: notes[row.id]?.trim() || undefined })
                              }}
                            >
                              {busy ? 'Saving…' : 'Approve reversal'}
                            </button>
                            <button
                              type="button"
                              className={styles.secondary}
                              disabled={busy}
                              onClick={() => reviewMutation.mutate({ requestId: row.id, decision: 'reject', note: notes[row.id]?.trim() || undefined })}
                            >
                              Decline
                            </button>
                          </div>
                          {errors[row.id] ? <p className={styles.errorText} role="alert">{errors[row.id]}</p> : null}
                        </div>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  )
}
