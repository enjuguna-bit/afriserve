import { Link } from 'react-router-dom'
import { useClientHistory } from '../../clients/hooks/useClients'
import { getApiErrorMessage } from '../../../utils/apiErrors'
import styles from './ApprovalDesk.module.css'

type HistoryView = {
  kyc_status?: string | null
  loanSummary?: {
    total_loans?: number
    active_loans?: number
    closed_loans?: number
    written_off_loans?: number
    rejected_loans?: number
    total_repaid?: number
    total_outstanding_balance?: number
    overdue_history?: {
      currently_overdue_loans?: number
      currently_overdue_amount?: number
      paid_late_installments?: number
      total_installments?: number
      max_current_days_overdue?: number
    }
  }
}

function money(value: unknown) {
  return `Ksh ${Number(value || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`
}

/**
 * Borrower track record for the reviewer, inline in the approval queue, so a decision
 * does not need a trip to the client page and back.
 */
export function BorrowerSnapshot({ clientId }: { clientId: number }) {
  const historyQuery = useClientHistory(clientId)

  if (historyQuery.isLoading) {
    return <p className={styles.muted} role="status">Loading borrower history…</p>
  }
  if (historyQuery.isError) {
    return <p className={styles.errorText} role="alert">{getApiErrorMessage(historyQuery.error, 'Could not load borrower history.')}</p>
  }

  const history = (historyQuery.data || {}) as HistoryView
  const summary = history.loanSummary || {}
  const overdue = summary.overdue_history || {}
  const totalLoans = Number(summary.total_loans || 0)
  const lateShare = Number(overdue.total_installments || 0) > 0
    ? Math.round((Number(overdue.paid_late_installments || 0) / Number(overdue.total_installments || 1)) * 100)
    : 0
  const flags: string[] = []
  if (Number(overdue.currently_overdue_loans || 0) > 0) flags.push(`In arrears now: ${money(overdue.currently_overdue_amount)} (${Number(overdue.max_current_days_overdue || 0)} days)`)
  if (Number(summary.written_off_loans || 0) > 0) flags.push(`${summary.written_off_loans} written-off loan(s)`)
  if (lateShare >= 20) flags.push(`${lateShare}% of instalments paid late`)

  return (
    <div className={styles.snapshot}>
      {totalLoans <= 1 ? (
        <p className={styles.muted}>First loan with us — no repayment history yet.</p>
      ) : (
        <dl className={styles.snapshotGrid}>
          <dt>Previous loans</dt><dd>{totalLoans - 1} ({Number(summary.closed_loans || 0)} fully repaid)</dd>
          <dt>Active now</dt><dd>{Number(summary.active_loans || 0)} · {money(summary.total_outstanding_balance)} outstanding</dd>
          <dt>Repaid to date</dt><dd>{money(summary.total_repaid)}</dd>
          <dt>Paid late</dt><dd>{lateShare}% of instalments</dd>
        </dl>
      )}
      {flags.length > 0 ? (
        <ul className={styles.flagList}>
          {flags.map((flag) => <li key={flag}>{flag}</li>)}
        </ul>
      ) : totalLoans > 1 ? (
        <p className={styles.okText}>No arrears or write-offs on record.</p>
      ) : null}
      <Link to={`/clients/${clientId}`}>Full borrower profile</Link>
    </div>
  )
}
