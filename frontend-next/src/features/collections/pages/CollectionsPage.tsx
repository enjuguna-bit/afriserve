import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { AsyncState } from '../../../components/common/AsyncState'
import { useToastStore } from '../../../store/toastStore'
import { useAssignRecoveryOfficer, useCollectionsSummary, useCreateCollectionAction, useOverdueCollections, useRecoveryOfficers } from '../hooks/useCollections'
import type { CollectionOverdueRow } from '../../../types/collection'
import { formatDisplayDate } from '../../../utils/dateFormatting'
import { useAuthStore } from '../../../store/authStore'
import styles from './CollectionsPage.module.css'

type ActionKind = 'call' | 'visit' | 'notice' | 'promise'

const actionTypeByKind: Record<ActionKind, 'contact_attempt' | 'field_visit' | 'demand_notice' | 'promise_to_pay'> = {
  call: 'contact_attempt',
  visit: 'field_visit',
  notice: 'demand_notice',
  promise: 'promise_to_pay',
}

function formatCurrency(value: number | string) {
  return new Intl.NumberFormat(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(Number(value || 0))
}

function formatLoanRef(id: number) {
  return `LN-${String(id).padStart(6, '0')}`
}

function getBadgeClass(dpd: number) {
  if (dpd >= 91) return styles.dpdCritical
  if (dpd >= 61) return styles.dpdHigh
  if (dpd >= 31) return styles.dpdMid
  return styles.dpdLow
}

export function CollectionsPage() {
  const summaryQuery = useCollectionsSummary({})
  const overdueQuery = useOverdueCollections({ limit: 1000, offset: 0, sortBy: 'daysOverdue', sortOrder: 'desc' })
  const createActionMutation = useCreateCollectionAction()
  const assignOfficerMutation = useAssignRecoveryOfficer()
  const pushToast = useToastStore((state) => state.pushToast)
  const user = useAuthStore((state) => state.user)
  const roleSet = new Set([user?.role, ...(user?.roles || [])].map((role) => String(role || '').toLowerCase()))
  const canAssignRecovery = ['admin', 'operations_manager', 'area_manager'].some((role) => roleSet.has(role))
  const recoveryOfficersQuery = useRecoveryOfficers(canAssignRecovery)
  const [activeLoanId, setActiveLoanId] = useState<number | null>(null)
  const [assignmentLoan, setAssignmentLoan] = useState<CollectionOverdueRow | null>(null)
  const [selectedOfficerId, setSelectedOfficerId] = useState('')
  const [actionKind, setActionKind] = useState<ActionKind>('call')
  const [actionNote, setActionNote] = useState('')
  const [promiseAmount, setPromiseAmount] = useState('')
  const [promiseDate, setPromiseDate] = useState('')
  const [nextFollowUpDate, setNextFollowUpDate] = useState('')
  const [expandedOfficers, setExpandedOfficers] = useState<Set<string>>(new Set())

  const groupedOverdue = useMemo(() => {
    const groups = new Map<string, CollectionOverdueRow[]>()
    const rows = overdueQuery.data?.data || []
    rows.forEach((row) => {
      const officer = row.officer_name || 'Unassigned'
      if (!groups.has(officer)) {
        groups.set(officer, [])
      }
      groups.get(officer)?.push(row)
    })

    return Array.from(groups.entries())
      .map(([officer, rows]) => {
        const totalAmount = rows.reduce((acc, row) => acc + Number(row.overdue_amount || 0), 0)
        const criticalCount = rows.filter((r) => Number(r.days_overdue || 0) >= 91).length
        return { officer, rows, totalAmount, criticalCount }
      })
      .sort((a, b) => b.totalAmount - a.totalAmount)
  }, [overdueQuery.data?.data])

  const summary = summaryQuery.data
  const daysPastDueCounts = useMemo(() => {
    const rows = overdueQuery.data?.data || []
    return {
      early: rows.filter((row) => Number(row.days_overdue) >= 1 && Number(row.days_overdue) <= 30).length,
      monitoring: rows.filter((row) => Number(row.days_overdue) >= 31 && Number(row.days_overdue) <= 60).length,
      intensive: rows.filter((row) => Number(row.days_overdue) >= 61 && Number(row.days_overdue) <= 90).length,
      npl: rows.filter((row) => Number(row.days_overdue) >= 91).length,
    }
  }, [overdueQuery.data?.data])

  const toggleOfficer = (officer: string) => {
    setExpandedOfficers((prev) => {
      const next = new Set(prev)
      if (next.has(officer)) next.delete(officer)
      else next.add(officer)
      return next
    })
  }

  // Pre-expand top 2 officers by default when data loads. Adjusted during render when
  // the grouped data changes (same trigger as the previous effect) to avoid a cascading
  // render (react-hooks/set-state-in-effect).
  const [autoExpandSource, setAutoExpandSource] = useState<typeof groupedOverdue | null>(null)
  if (autoExpandSource !== groupedOverdue) {
    setAutoExpandSource(groupedOverdue)
    if (groupedOverdue.length > 0 && expandedOfficers.size === 0) {
      setExpandedOfficers(new Set(groupedOverdue.slice(0, 2).map((group) => group.officer)))
    }
  }

  return (
    <div className={styles.page}>
      <section className={styles.hero}>
        <div className={styles.heroBody}>
          <p className={styles.eyebrow}>Arrears management</p>
          <h1>Collections Workspace</h1>
          <p className={styles.subtitle}>
            Overdue accounts and follow-ups by officer.
          </p>
        </div>
        <div className={styles.heroBadge}>
          {summary?.open_collection_actions || 0} Open Actions
        </div>
      </section>

      {summary ? (
        <>
          <section className={styles.kpiStrip}>
            <div className={styles.kpiCard}>
              <p className={styles.kpiLabel}>Total Arrears</p>
              <div className={`${styles.kpiValue} ${styles.kpiAlert}`}>
                Ksh {formatCurrency(summary.overdue_amount)}
              </div>
              <p className={styles.kpiMeta}>{summary.overdue_loans} accounts</p>
            </div>
            <div className={styles.kpiCard}>
              <p className={styles.kpiLabel}>Open Follow-ups</p>
              <div className={styles.kpiValue}>{summary.open_collection_actions}</div>
              <p className={styles.kpiMeta}>Logged by agents</p>
            </div>
            <div className={styles.kpiCard}>
              <p className={styles.kpiLabel}>Active Promises</p>
              <div className={styles.kpiValue}>{summary.open_promises}</div>
              <p className={styles.kpiMeta}>Pending settlement</p>
            </div>
          </section>

          <section className={styles.bucketSection}>
            <h2>Days Past Due</h2>
            <div className={styles.bucketGrid}>
              <div className={`${styles.bucket} ${styles.sev1}`}>
                <span className={styles.bucketLabel}>1–30 days</span>
                <span className={styles.bucketCount}>{daysPastDueCounts.early}</span>
                <span className={styles.bucketAmount}>Early warning</span>
              </div>
              <div className={`${styles.bucket} ${styles.sev2}`}>
                <span className={styles.bucketLabel}>31–60 days</span>
                <span className={styles.bucketCount}>{daysPastDueCounts.monitoring}</span>
                <span className={styles.bucketAmount}>Monitoring</span>
              </div>
              <div className={`${styles.bucket} ${styles.sev3}`}>
                <span className={styles.bucketLabel}>61–90 days</span>
                <span className={styles.bucketCount}>{daysPastDueCounts.intensive}</span>
                <span className={styles.bucketAmount}>Intensive</span>
              </div>
              <div className={`${styles.bucket} ${styles.sev4}`}>
                <span className={styles.bucketLabel}>NPL</span>
                <span className={styles.bucketCount}>{daysPastDueCounts.npl}</span>
                <span className={styles.bucketAmount}>Critical recovery</span>
              </div>
            </div>
          </section>
        </>
      ) : null}

      <section className={styles.officerPanel}>
        <div className={styles.panelHeader}>
          <h2>Officer Workloads</h2>
          <span className={styles.panelMeta}>Ranked by exposure</span>
        </div>

        <AsyncState
          loading={overdueQuery.isLoading}
          error={overdueQuery.isError}
          empty={Boolean(overdueQuery.data && overdueQuery.data.data.length === 0)}
          loadingText="Loading overdue accounts..."
          errorText="Unable to load overdue data."
          emptyText="Excellent! No overdue accounts found."
          onRetry={() => {
            void overdueQuery.refetch()
          }}
        />

        {groupedOverdue.map((group) => {
          const isExpanded = expandedOfficers.has(group.officer)
          return (
            <div key={group.officer} className={styles.officerGroup}>
              <button
                type="button"
                className={styles.officerHeader}
                onClick={() => toggleOfficer(group.officer)}
                aria-expanded={isExpanded}
              >
                <span className={styles.officerName}>{group.officer}</span>
                <div className={styles.officerStats}>
                  <span className={styles.officerStatAlert}>
                    <strong>Ksh {formatCurrency(group.totalAmount)}</strong>
                  </span>
                  <span className={styles.officerStat}>
                    <strong>{group.rows.length}</strong> accounts
                  </span>
                  {group.criticalCount > 0 && (
                    <span className={styles.officerStatAlert}>
                      (<strong>{group.criticalCount}</strong> in NPL)
                    </span>
                  )}
                  <span className={`${styles.chevron} ${isExpanded ? styles.chevronOpen : ''}`}>▼</span>
                </div>
              </button>

              {isExpanded && (
                <div className={styles.tableWrap}>
                  <table className={styles.table}>
                    <thead>
                      <tr>
                        <th>Loan DPD</th>
                        <th>Client details</th>
                        <th>Recovery officer</th>
                        <th>Overdue amount</th>
                        <th>Next installment</th>
                        <th>Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {group.rows.map((row) => {
                        const dpd = Number(row.days_overdue || 0)
                        return (
                          <tr key={`${row.loan_id}-${row.due_date}`}>
                            <td>
                              <div className={styles.field}>
                                <span className={`${styles.dpdBadge} ${getBadgeClass(dpd)}`}>
                                  {dpd} days
                                </span>
                                <Link to={`/loans/${row.loan_id}`} className={styles.loanRef}>
                                  {formatLoanRef(row.loan_id)}
                                </Link>
                              </div>
                            </td>
                            <td className={styles.clientName}>
                              <strong>{row.client_name}</strong>
                              <span>{row.branch_code || 'No branch info'}</span>
                            </td>
                            <td>{row.officer_name || 'Unassigned'}</td>
                            <td className={styles.amountCell}>Ksh {formatCurrency(row.overdue_amount)}</td>
                            <td>{formatDisplayDate(row.due_date, '-')}</td>
                            <td>
                              <div className={styles.rowActions}>
                                {canAssignRecovery ? (
                                  <button
                                    type="button"
                                    className={styles.actionBtn}
                                    onClick={() => {
                                      setAssignmentLoan(row)
                                      setSelectedOfficerId(row.officer_id ? String(row.officer_id) : '')
                                    }}
                                  >
                                    {row.officer_id ? 'Reassign' : 'Assign'}
                                  </button>
                                ) : null}
                                <button
                                  type="button"
                                  className={styles.actionBtn}
                                  onClick={() => {
                                    setActiveLoanId(row.loan_id)
                                    setActionKind('call')
                                    setActionNote('')
                                  }}
                                >
                                  Log Action
                                </button>
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )
        })}
      </section>

      {/* Action Modal */}
      {activeLoanId ? (
        <div className={styles.overlay} role="dialog" aria-modal="true">
          <div className={styles.modal}>
            <div className={styles.modalHeader}>
              <div>
                <h3>Log Action</h3>
                <p>Record a follow-up for {formatLoanRef(activeLoanId)}.</p>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                onClick={() => setActiveLoanId(null)}
                aria-label="Close modal"
              >
                ✕
              </button>
            </div>

            <label className={styles.field}>
              <span>Interaction type</span>
              <select value={actionKind} onChange={(event) => setActionKind(event.target.value as ActionKind)}>
                <option value="call">Phone call</option>
                <option value="visit">Field visit</option>
                <option value="notice">Demand notice sent</option>
                <option value="promise">Promise to pay</option>
              </select>
            </label>

            {actionKind === 'promise' ? (
              <>
                <label className={styles.field}>
                  <span>Promised amount</span>
                  <input
                    type="number"
                    min="0.01"
                    step="0.01"
                    inputMode="decimal"
                    value={promiseAmount}
                    onChange={(event) => setPromiseAmount(event.target.value)}
                    required
                  />
                </label>
                <label className={styles.field}>
                  <span>Promise date</span>
                  <input
                    type="datetime-local"
                    value={promiseDate}
                    onChange={(event) => setPromiseDate(event.target.value)}
                    required
                  />
                </label>
              </>
            ) : null}

            <label className={styles.field}>
              <span>Next follow-up</span>
              <input
                type="datetime-local"
                value={nextFollowUpDate}
                onChange={(event) => setNextFollowUpDate(event.target.value)}
              />
            </label>

            <label className={styles.field}>
              <span>Notes</span>
              <textarea
                rows={4}
                value={actionNote}
                onChange={(event) => setActionNote(event.target.value)}
                placeholder="Customer response or outcome"
              />
            </label>

            <div className={styles.modalActions}>
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => setActiveLoanId(null)}
                disabled={createActionMutation.isPending}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.btnPrimary}
                disabled={
                  createActionMutation.isPending
                  || (actionKind === 'promise'
                    && (!promiseDate || !Number.isFinite(Number(promiseAmount)) || Number(promiseAmount) <= 0))
                }
                onClick={() => {
                  createActionMutation.mutate(
                    {
                      loanId: activeLoanId,
                      actionType: actionTypeByKind[actionKind],
                      actionNote: `${actionKind.toUpperCase()}: ${actionNote.trim() || 'No additional note recorded'}`,
                      ...(actionKind === 'promise' ? {
                        promiseDate: new Date(promiseDate).toISOString(),
                        promiseAmount: Number(promiseAmount),
                      } : {}),
                      ...(nextFollowUpDate ? { nextFollowUpDate: new Date(nextFollowUpDate).toISOString() } : {}),
                    },
                    {
                      onSuccess: () => {
                        pushToast({ type: 'success', message: 'Collection action logged.' })
                        setActiveLoanId(null)
                        setActionNote('')
                        setPromiseAmount('')
                        setPromiseDate('')
                        setNextFollowUpDate('')
                      },
                      onError: () => {
                        pushToast({ type: 'error', message: 'Failed to record the action. Try again.' })
                      },
                    },
                  )
                }}
              >
                {createActionMutation.isPending ? 'Logging...' : 'Log action'}
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {assignmentLoan ? (
        <div className={styles.overlay} role="dialog" aria-modal="true" aria-labelledby="recovery-assignment-title">
          <div className={styles.modal}>
            <div className={styles.modalHeader}>
              <div>
                <h3 id="recovery-assignment-title">Assign recovery</h3>
                <p>{formatLoanRef(assignmentLoan.loan_id)} · {assignmentLoan.client_name}</p>
              </div>
              <button
                type="button"
                className={styles.modalClose}
                onClick={() => setAssignmentLoan(null)}
                aria-label="Close assignment"
              >
                ✕
              </button>
            </div>

            <label className={styles.field}>
              <span>Recovery officer</span>
              <select
                value={selectedOfficerId}
                onChange={(event) => setSelectedOfficerId(event.target.value)}
                disabled={recoveryOfficersQuery.isLoading || recoveryOfficersQuery.isError}
              >
                <option value="">Unassigned</option>
                {(recoveryOfficersQuery.data || []).map((officer) => (
                  <option key={officer.id} value={officer.id}>
                    {officer.full_name}{officer.branch_name ? ` · ${officer.branch_name}` : ''}
                  </option>
                ))}
              </select>
            </label>
            {recoveryOfficersQuery.isLoading ? <p>Loading officers…</p> : null}
            {recoveryOfficersQuery.isError ? (
              <p role="alert">Unable to load officers. <button type="button" onClick={() => { void recoveryOfficersQuery.refetch() }}>Retry</button></p>
            ) : null}

            <div className={styles.modalActions}>
              <button
                type="button"
                className={styles.btnSecondary}
                onClick={() => setAssignmentLoan(null)}
                disabled={assignOfficerMutation.isPending}
              >
                Cancel
              </button>
              <button
                type="button"
                className={styles.btnPrimary}
                disabled={assignOfficerMutation.isPending || recoveryOfficersQuery.isLoading || recoveryOfficersQuery.isError}
                onClick={() => {
                  assignOfficerMutation.mutate(
                    {
                      loanId: assignmentLoan.loan_id,
                      officerId: selectedOfficerId ? Number(selectedOfficerId) : null,
                    },
                    {
                      onSuccess: () => {
                        pushToast({ type: 'success', message: selectedOfficerId ? 'Recovery assigned.' : 'Recovery unassigned.' })
                        setAssignmentLoan(null)
                      },
                      onError: () => pushToast({ type: 'error', message: 'Unable to update assignment.' }),
                    },
                  )
                }}
              >
                {assignOfficerMutation.isPending ? 'Saving…' : 'Save assignment'}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  )
}
