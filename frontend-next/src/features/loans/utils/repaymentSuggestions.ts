import type { LoanStatement } from '../../../types/loan'

export function round2(value: number) {
  return Math.round(value * 100) / 100
}

/**
 * Suggested amounts from the live schedule: arrears (overdue instalments), the next
 * instalment, and full payoff. The default is what the borrower owes now, not the
 * whole balance, so a weekly collection needs no retyping.
 */
export function getRepaymentSuggestions(statement: LoanStatement) {
  const balance = round2(Number(statement.loan.balance || 0))
  const schedule = Array.isArray(statement.amortization) ? statement.amortization : []
  const outstandingOf = (row: (typeof schedule)[number]) =>
    Math.max(0, Number(row.amount_outstanding ?? (Number(row.amount_due || 0) - Number(row.amount_paid || 0))))
  const overdue = schedule.filter((row) => String(row.status || '').toLowerCase() === 'overdue')
  const arrears = round2(overdue.reduce((sum, row) => sum + outstandingOf(row), 0))
  const next = schedule.find((row) => String(row.status || '').toLowerCase() !== 'overdue' && outstandingOf(row) > 0)
  const nextInstallment = next ? round2(outstandingOf(next)) : 0
  const penalties = round2(Number(statement.breakdown?.penalty_amount_accrued || 0))
  const dueNow = Math.min(balance, round2(arrears > 0 ? arrears : nextInstallment)) || balance
  return {
    balance,
    arrears,
    nextInstallment,
    nextDueDate: next?.due_date || null,
    penalties,
    dueNow,
  }
}
