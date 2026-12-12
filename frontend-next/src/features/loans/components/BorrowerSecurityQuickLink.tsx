import { useState } from 'react'
import { Link } from 'react-router-dom'
import { useClientCollaterals, useClientGuarantors } from '../../clients/hooks/useClients'
import { useAddLoanCollateral, useAddLoanGuarantor } from '../hooks/useLoans'
import { useToastStore } from '../../../store/toastStore'
import { getApiErrorMessage } from '../../../utils/apiErrors'
import styles from '../pages/LoanDetailPage.module.css'

type Props = {
  loanId: number
  clientId: number
  requiredGuarantors: number
  requiredCollaterals: number
  linkedGuarantorIds: Set<number>
  linkedCollateralIds: Set<number>
  canManage: boolean
}

function formatKes(value: unknown) {
  const amount = Number(value || 0)
  return `KES ${amount.toLocaleString('en-KE', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`
}

/**
 * Shows the guarantors and collateral already registered on the borrower's
 * profile and links them to this loan in one click. Linking is what clears the
 * "Link at least N guarantor(s) / collateral" approval blockers; registering
 * them on the client alone does not.
 */
export function BorrowerSecurityQuickLink({
  loanId,
  clientId,
  requiredGuarantors,
  requiredCollaterals,
  linkedGuarantorIds,
  linkedCollateralIds,
  canManage,
}: Props) {
  const pushToast = useToastStore((state) => state.pushToast)
  const guarantorsQuery = useClientGuarantors(clientId)
  const collateralsQuery = useClientCollaterals(clientId)
  const addGuarantor = useAddLoanGuarantor(loanId)
  const addCollateral = useAddLoanCollateral(loanId)
  const [busyKey, setBusyKey] = useState<string | null>(null)

  const guarantors = (guarantorsQuery.data ?? []).filter((row) => Number(row.is_active ?? 1) === 1)
  const collaterals = (collateralsQuery.data ?? []).filter((row) => String(row.status || 'active') === 'active')
  const linkedGuarantorCount = linkedGuarantorIds.size
  const linkedCollateralCount = linkedCollateralIds.size
  const guarantorsShort = Math.max(requiredGuarantors - linkedGuarantorCount, 0)
  const collateralsShort = Math.max(requiredCollaterals - linkedCollateralCount, 0)
  const unlinkedGuarantors = guarantors.filter((row) => !linkedGuarantorIds.has(Number(row.id)))
  const unlinkedCollaterals = collaterals.filter((row) => !linkedCollateralIds.has(Number(row.id)))
  const isBusy = busyKey !== null

  async function linkGuarantor(guarantorId: number, guaranteeAmount: number) {
    await addGuarantor.mutateAsync({
      guarantorId,
      ...(guaranteeAmount > 0 ? { guaranteeAmount } : {}),
    })
  }

  async function linkCollateral(collateralAssetId: number) {
    await addCollateral.mutateAsync({ collateralAssetId })
  }

  async function runLink(key: string, action: () => Promise<void>, successMessage: string) {
    setBusyKey(key)
    try {
      await action()
      pushToast({ type: 'success', message: successMessage })
    } catch (error) {
      pushToast({ type: 'error', message: getApiErrorMessage(error, 'Unable to link to this loan.') })
    } finally {
      setBusyKey(null)
    }
  }

  async function linkAllNeeded() {
    setBusyKey('all')
    let linked = 0
    try {
      for (const row of unlinkedGuarantors.slice(0, guarantorsShort)) {
        await linkGuarantor(Number(row.id), Number(row.guarantee_amount || 0))
        linked += 1
      }
      for (const row of unlinkedCollaterals.slice(0, collateralsShort)) {
        await linkCollateral(Number(row.id))
        linked += 1
      }
      pushToast({ type: 'success', message: `Linked ${linked} item${linked === 1 ? '' : 's'} to the loan.` })
    } catch (error) {
      pushToast({
        type: 'error',
        message: `${linked > 0 ? `Linked ${linked}, then stopped: ` : ''}${getApiErrorMessage(error, 'Unable to link to this loan.')}`,
      })
    } finally {
      setBusyKey(null)
    }
  }

  const canFillFromProfile = (guarantorsShort > 0 && unlinkedGuarantors.length > 0)
    || (collateralsShort > 0 && unlinkedCollaterals.length > 0)
  const profileCoversAll = unlinkedGuarantors.length >= guarantorsShort && unlinkedCollaterals.length >= collateralsShort
  const loading = guarantorsQuery.isLoading || collateralsQuery.isLoading

  return (
    <div className={`${styles.card} ${styles.securityQuick}`}>
      <div className={styles.securityQuickHeader}>
        <div>
          <h3>Security for approval</h3>
          <p className={styles.securityQuickCounts}>
            <span className={guarantorsShort === 0 ? styles.securityOk : styles.securityShort}>
              Guarantors {linkedGuarantorCount} of {requiredGuarantors}
            </span>
            <span className={collateralsShort === 0 ? styles.securityOk : styles.securityShort}>
              Collateral {linkedCollateralCount} of {requiredCollaterals}
            </span>
          </p>
        </div>
        {canManage && canFillFromProfile ? (
          <button type="button" className={styles.securityQuickPrimary} disabled={isBusy} onClick={() => void linkAllNeeded()}>
            {busyKey === 'all' ? 'Linking…' : 'Link from borrower profile'}
          </button>
        ) : null}
      </div>

      {loading ? <p>Loading the borrower's guarantors and collateral…</p> : null}

      {!loading && (guarantorsShort > 0 || collateralsShort > 0) && !profileCoversAll ? (
        <p className={styles.securityQuickHint}>
          The borrower profile does not have enough {unlinkedGuarantors.length < guarantorsShort ? 'guarantors' : 'collateral'} yet.
          {' '}<Link to={`/clients/${clientId}?add=${unlinkedGuarantors.length < guarantorsShort ? 'guarantor' : 'collateral'}`}>Add them on the borrower profile</Link>, then come back and link them here.
        </p>
      ) : null}

      {!loading && (unlinkedGuarantors.length > 0 || unlinkedCollaterals.length > 0) ? (
        <ul className={styles.securityQuickList}>
          {unlinkedGuarantors.map((row) => (
            <li key={`g-${row.id}`}>
              <span>
                <strong>{row.full_name}</strong>
                <small>Guarantor · {row.phone || 'no phone'}{Number(row.guarantee_amount || 0) > 0 ? ` · guarantees ${formatKes(row.guarantee_amount)}` : ''}</small>
              </span>
              {canManage ? (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void runLink(`g-${row.id}`, () => linkGuarantor(Number(row.id), Number(row.guarantee_amount || 0)), 'Guarantor linked to loan.')}
                >
                  {busyKey === `g-${row.id}` ? 'Linking…' : 'Link'}
                </button>
              ) : null}
            </li>
          ))}
          {unlinkedCollaterals.map((row) => (
            <li key={`c-${row.id}`}>
              <span>
                <strong>{row.description}</strong>
                <small>Collateral · {String(row.asset_type || '').replace(/_/g, ' ')} · {formatKes(row.estimated_value)}</small>
              </span>
              {canManage ? (
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => void runLink(`c-${row.id}`, () => linkCollateral(Number(row.id)), 'Collateral linked to loan.')}
                >
                  {busyKey === `c-${row.id}` ? 'Linking…' : 'Link'}
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      {!canManage && (guarantorsShort > 0 || collateralsShort > 0) ? (
        <p className={styles.securityQuickHint}>The loan officer needs to link these before the loan can be approved.</p>
      ) : null}
    </div>
  )
}
