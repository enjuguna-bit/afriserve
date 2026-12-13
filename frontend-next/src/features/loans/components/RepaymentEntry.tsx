import { useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import { useToastStore } from '../../../store/toastStore'
import type { LoanStatement } from '../../../types/loan'
import { getApiErrorMessage } from '../../../utils/apiErrors'
import { formatDisplayDateTime } from '../../../utils/dateFormatting'
import { useCreateRepayment } from '../hooks/useLoans'
import { getRepaymentSuggestions, round2 } from '../utils/repaymentSuggestions'
import { Stat } from '../../../components/common/Stat'
import styles from './RepaymentEntry.module.css'

type Channel = 'cash' | 'mobile_money' | 'bank_transfer' | 'cheque' | 'card'

const CHANNELS: Array<{ value: Channel; label: string }> = [
  { value: 'cash', label: 'Cash' },
  { value: 'mobile_money', label: 'Mobile money' },
  { value: 'bank_transfer', label: 'Bank transfer' },
  { value: 'cheque', label: 'Cheque' },
  { value: 'card', label: 'Card' },
]

// Only the reference fields that make sense for the chosen channel are shown.
const CHANNEL_FIELDS: Record<Channel, { provider?: string; providerDefault?: string; receipt?: string; reference?: string; phone?: boolean }> = {
  cash: { receipt: 'Cash receipt number (optional)' },
  mobile_money: { provider: 'Provider', providerDefault: 'M-Pesa', receipt: 'Transaction code', phone: true },
  bank_transfer: { provider: 'Bank', reference: 'Bank reference' },
  cheque: { provider: 'Bank', reference: 'Cheque number' },
  card: { provider: 'Card network', reference: 'Card slip reference' },
}

type RepaymentResult = {
  repayment?: {
    id?: number
    amount?: number | string
    paid_at?: string
    external_receipt?: string | null
    external_reference?: string | null
    penalty_amount?: number | string | null
    interest_amount?: number | string | null
    principal_amount?: number | string | null
    overpayment_amount?: number | string | null
  }
  loan?: { balance?: number | string; status?: string }
  allocations?: { penalty?: number; interest?: number; principal?: number }
  overpaymentCredit?: { amount?: number }
  idempotentReplay?: boolean
}

function money(value: unknown) {
  const amount = Number(value || 0)
  return `Ksh ${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
}

type RepaymentEntryProps = {
  loanId: number
  statement: LoanStatement
  canServe: boolean
  /** Shown when posting is not possible, e.g. "Repayments open once the loan is disbursed." */
  blockedReason?: string
  onFinished?: () => void
}

export function RepaymentEntry({ loanId, statement, canServe, blockedReason, onFinished }: RepaymentEntryProps) {
  const pushToast = useToastStore((state) => state.pushToast)
  const repaymentMutation = useCreateRepayment(loanId)
  const suggestions = useMemo(() => getRepaymentSuggestions(statement), [statement])
  const clientName = String(statement.loan.client_name || '').trim() || `loan #${loanId}`

  const [amount, setAmount] = useState(() => suggestions.dueNow.toFixed(2))
  const [channel, setChannel] = useState<Channel>('cash')
  const [provider, setProvider] = useState('')
  const [receipt, setReceipt] = useState('')
  const [reference, setReference] = useState('')
  const [payerPhone, setPayerPhone] = useState('')
  const [note, setNote] = useState('')
  const [stage, setStage] = useState<'edit' | 'confirm' | 'done'>('edit')
  const [formError, setFormError] = useState('')
  const [result, setResult] = useState<RepaymentResult | null>(null)

  const fields = CHANNEL_FIELDS[channel]
  const parsedAmount = Number(amount)
  const exceedsBalance = Number.isFinite(parsedAmount) && parsedAmount > suggestions.balance + 0.005

  if (!canServe && stage !== 'done') {
    return (
      <p className={styles.blocked} role="status">
        {blockedReason || 'Repayments can only be recorded on active, overdue or restructured loans.'}
      </p>
    )
  }

  function resetForm() {
    setAmount(suggestions.dueNow.toFixed(2))
    setReceipt('')
    setReference('')
    setPayerPhone('')
    setNote('')
    setFormError('')
    setResult(null)
    setStage('edit')
  }

  function submit() {
    setFormError('')
    repaymentMutation.mutate(
      {
        amount: round2(parsedAmount),
        note: note.trim() || undefined,
        paymentChannel: channel,
        paymentProvider: (provider.trim() || fields.providerDefault || '').trim() || undefined,
        externalReceipt: receipt.trim() || undefined,
        externalReference: reference.trim() || undefined,
        payerPhone: fields.phone ? payerPhone.trim() || undefined : undefined,
      },
      {
        onSuccess: (data: RepaymentResult) => {
          setResult(data)
          setStage('done')
          pushToast({
            type: 'success',
            message: data?.idempotentReplay
              ? `This payment was already recorded for ${clientName}; no second entry was made.`
              : `Payment of ${money(parsedAmount)} recorded for ${clientName}.`,
          })
        },
        onError: (error) => {
          // Keep the message on the form so it can be read and acted on.
          setFormError(getApiErrorMessage(error, 'The repayment was not posted.'))
          setStage('edit')
        },
      },
    )
  }

  if (stage === 'done' && result) {
    // The stored repayment row is the authoritative split; the allocations summary is a fallback.
    const stored = result.repayment || {}
    const pick = (storedValue: unknown, fallback: unknown) => Number(storedValue ?? fallback ?? 0)
    const allocations = {
      penalty: pick(stored.penalty_amount, result.allocations?.penalty),
      interest: pick(stored.interest_amount, result.allocations?.interest),
      principal: pick(stored.principal_amount, result.allocations?.principal),
    }
    const overpayment = pick(stored.overpayment_amount, result.overpaymentCredit?.amount)
    return (
      <section className={styles.receipt} aria-labelledby={`receipt-${loanId}`}>
        <h3 id={`receipt-${loanId}`}>Payment receipt</h3>
        <dl className={styles.receiptGrid}>
          <dt>Borrower</dt><dd>{clientName}</dd>
          <dt>Amount received</dt><dd><strong>{money(result.repayment?.amount ?? parsedAmount)}</strong></dd>
          <dt>Channel</dt><dd>{CHANNELS.find((item) => item.value === channel)?.label}</dd>
          {result.repayment?.external_receipt || result.repayment?.external_reference ? (
            <><dt>Reference</dt><dd>{result.repayment?.external_receipt || result.repayment?.external_reference}</dd></>
          ) : null}
          <dt>Date</dt><dd>{formatDisplayDateTime(result.repayment?.paid_at || new Date().toISOString())}</dd>
          {Number(allocations.penalty || 0) > 0 ? <><dt>Penalties cleared</dt><dd>{money(allocations.penalty)}</dd></> : null}
          <dt>Interest paid</dt><dd>{money(allocations.interest)}</dd>
          <dt>Principal paid</dt><dd>{money(allocations.principal)}</dd>
          {overpayment > 0 ? <><dt>Advance credit</dt><dd>{money(overpayment)}</dd></> : null}
          <dt>Balance now</dt><dd><strong>{money(result.loan?.balance)}</strong></dd>
        </dl>
        {result.idempotentReplay ? (
          <p className={styles.note}>This payment had already been recorded, so nothing new was posted.</p>
        ) : null}
        <div className={styles.actions}>
          <button type="button" onClick={() => window.print()}>Print receipt</button>
          <button type="button" onClick={resetForm}>Record another payment</button>
          {onFinished ? <button type="button" onClick={onFinished}>Done</button> : <Link to={`/loans/${loanId}`}>Back to loan</Link>}
        </div>
      </section>
    )
  }

  return (
    <form
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault()
        if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
          setFormError('Enter an amount greater than zero.')
          return
        }
        if (stage === 'edit') {
          setFormError('')
          setStage('confirm')
          return
        }
        submit()
      }}
    >
      <div className={styles.summary}>
        <Stat size="xl" label="Balance" value={money(suggestions.balance)} />
        {suggestions.arrears > 0 ? <Stat size="lg" tone="bad" label="In arrears" value={money(suggestions.arrears)} /> : null}
        {suggestions.penalties > 0 ? <Stat size="lg" tone="warn" label="Penalties" value={money(suggestions.penalties)} caption="Taken first" /> : null}
      </div>

      <fieldset className={styles.fieldset} disabled={stage === 'confirm' || repaymentMutation.isPending}>
        <label className={styles.field}>
          <span>Amount received</span>
          <input
            type="number"
            inputMode="decimal"
            min={0.01}
            step="0.01"
            required
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
          />
        </label>
        <div className={styles.chips} role="group" aria-label="Suggested amounts">
          {suggestions.arrears > 0 ? (
            <button type="button" onClick={() => setAmount(suggestions.arrears.toFixed(2))}>Arrears {money(suggestions.arrears)}</button>
          ) : null}
          {suggestions.nextInstallment > 0 ? (
            <button type="button" onClick={() => setAmount(suggestions.nextInstallment.toFixed(2))}>
              Next instalment {money(suggestions.nextInstallment)}
            </button>
          ) : null}
          <button type="button" onClick={() => setAmount(suggestions.balance.toFixed(2))}>Pay off {money(suggestions.balance)}</button>
        </div>
        {exceedsBalance ? (
          <p className={styles.note}>This is more than the balance. The extra {money(parsedAmount - suggestions.balance)} will be kept as an advance credit.</p>
        ) : null}

        <label className={styles.field}>
          <span>Paid by</span>
          <select value={channel} onChange={(event) => { setChannel(event.target.value as Channel); setProvider('') }}>
            {CHANNELS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </label>
        {fields.provider ? (
          <label className={styles.field}>
            <span>{fields.provider}</span>
            <input type="text" value={provider} placeholder={fields.providerDefault || ''} onChange={(event) => setProvider(event.target.value)} />
          </label>
        ) : null}
        {fields.receipt ? (
          <label className={styles.field}>
            <span>{fields.receipt}</span>
            <input type="text" value={receipt} onChange={(event) => setReceipt(event.target.value)} />
          </label>
        ) : null}
        {fields.reference ? (
          <label className={styles.field}>
            <span>{fields.reference}</span>
            <input type="text" value={reference} onChange={(event) => setReference(event.target.value)} />
          </label>
        ) : null}
        {fields.phone ? (
          <label className={styles.field}>
            <span>Payer phone (optional)</span>
            <input type="tel" inputMode="tel" value={payerPhone} placeholder="07XX XXX XXX" onChange={(event) => setPayerPhone(event.target.value)} />
          </label>
        ) : null}
        <label className={styles.field}>
          <span>Note (optional)</span>
          <input type="text" value={note} onChange={(event) => setNote(event.target.value)} />
        </label>
      </fieldset>

      {formError ? <p className={styles.error} role="alert">{formError}</p> : null}

      {stage === 'confirm' ? (
        <div className={styles.confirm} role="group" aria-label="Confirm payment">
          <p>
            Record <strong>{money(parsedAmount)}</strong> by {CHANNELS.find((item) => item.value === channel)?.label.toLowerCase()} for{' '}
            <strong>{clientName}</strong>?
          </p>
          <div className={styles.actions}>
            <button type="submit" className={styles.primary} disabled={repaymentMutation.isPending}>
              {repaymentMutation.isPending ? 'Posting…' : 'Yes, record payment'}
            </button>
            <button type="button" onClick={() => setStage('edit')} disabled={repaymentMutation.isPending}>Change</button>
          </div>
        </div>
      ) : (
        <div className={styles.actions}>
          <button type="submit" className={styles.primary}>Review payment</button>
        </div>
      )}
    </form>
  )
}
