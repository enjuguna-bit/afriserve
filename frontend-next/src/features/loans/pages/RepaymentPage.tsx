import { Link, useParams } from 'react-router-dom'
import { AsyncState } from '../../../components/common/AsyncState'
import { RepaymentEntry } from '../components/RepaymentEntry'
import { useLoanStatement } from '../hooks/useLoans'
import { getLoanActionState } from '../utils/workflow'

export function RepaymentPage() {
  const { id } = useParams()
  const loanId = Number(id)
  const statementQuery = useLoanStatement(loanId)

  if (!Number.isInteger(loanId) || loanId <= 0) {
    return <p>Invalid loan ID.</p>
  }

  const statement = statementQuery.data
  const clientName = String(statement?.loan.client_name || '').trim()
  const { canServe } = getLoanActionState(statement?.loan.status, statement?.workflow)

  return (
    <div>
      <h1>Record repayment{clientName ? ` — ${clientName}` : ''}</h1>
      <p>
        <Link to={`/loans/${loanId}`}>Back to loan #{loanId}</Link>
      </p>

      <AsyncState
        loading={statementQuery.isLoading}
        error={statementQuery.isError}
        loadingText="Loading loan balance..."
        errorText="Unable to load loan details."
        onRetry={() => {
          void statementQuery.refetch()
        }}
      />

      {statement ? (
        <RepaymentEntry
          key={loanId}
          loanId={loanId}
          statement={statement}
          canServe={canServe}
          blockedReason={`This loan is ${String(statement.loan.status || 'not open').replace(/_/g, ' ')}, so repayments cannot be recorded on it.`}
        />
      ) : null}
    </div>
  )
}
