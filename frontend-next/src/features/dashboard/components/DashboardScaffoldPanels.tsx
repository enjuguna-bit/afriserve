import styles from '../pages/DashboardPage.module.css'
import { DashboardMetricCard, type DashboardMetricShortcutConfig } from './DashboardMetricCard'
import { formatMoney, formatMoneyCompact, formatCount } from '../../../utils/numberFormatting'

type DashboardScaffoldPanelsProps = {
  totalArrears: number
  par1Balance: number
  par1Ratio: number
  par30Balance: number
  par30Ratio: number
  par60Balance: number
  par60Ratio: number
  par90Balance: number
  par90Ratio: number
  portfolioAtRiskRatio: number
  nplBalance: number
  nplRatio: number
  nplLoanCount: number
  writtenOffBalance: number
  writeOffOrNplTotal: number
  overdueInstallments: number
  collectionCoverage: number
  collectionsToday: number
  scheduledDueToday: number
  scheduledDueStillUnpaid: number
  repaidLoanCount: number
  shortcutTargets: {
    par1: DashboardMetricShortcutConfig
    par30: DashboardMetricShortcutConfig
    par60: DashboardMetricShortcutConfig
    par90: DashboardMetricShortcutConfig
    npl: DashboardMetricShortcutConfig
    totalArrears: DashboardMetricShortcutConfig
    overdueInstallments: DashboardMetricShortcutConfig
    nplLoans: DashboardMetricShortcutConfig
    nplAndWrittenOff: DashboardMetricShortcutConfig
    collectionsDueToday: DashboardMetricShortcutConfig
    collectionsToday: DashboardMetricShortcutConfig
    unpaidDues: DashboardMetricShortcutConfig
    repayments: DashboardMetricShortcutConfig
  }
}

function pct(ratio: number) {
  return `${(Number(ratio || 0) * 100).toFixed(2)}%`
}

function parTone(ratio: number): string {
  if (ratio < 0.05) return styles.textGreen
  if (ratio < 0.1) return styles.textAmber
  return styles.textRed
}

export function DashboardScaffoldPanels({
  totalArrears,
  par1Balance,
  par1Ratio,
  par30Balance,
  par30Ratio,
  par60Balance,
  par60Ratio,
  par90Balance,
  par90Ratio,
  portfolioAtRiskRatio,
  nplBalance,
  nplRatio,
  nplLoanCount,
  writtenOffBalance,
  writeOffOrNplTotal,
  overdueInstallments,
  collectionCoverage,
  collectionsToday,
  scheduledDueToday,
  scheduledDueStillUnpaid,
  repaidLoanCount,
  shortcutTargets,
}: DashboardScaffoldPanelsProps) {
  const coveragePct = Math.max(0, Math.min(100, Math.round(collectionCoverage * 100)))
  const coverageClass = coveragePct >= 100
    ? styles.textGreen
    : coveragePct >= 60
      ? styles.textAmber
      : styles.textRed

  // Cumulative buckets: bar length is the bucket's share of the loan book.
  const riskRows = [
    { key: 'par1', name: 'PAR 1+', ratio: par1Ratio, balance: par1Balance, bar: styles.barBlue, shortcut: shortcutTargets.par1 },
    { key: 'par30', name: 'PAR 30+', ratio: par30Ratio, balance: par30Balance, bar: styles.barGold, shortcut: shortcutTargets.par30 },
    { key: 'par60', name: 'PAR 60+', ratio: par60Ratio, balance: par60Balance, bar: styles.barGold, shortcut: shortcutTargets.par60 },
    { key: 'par90', name: 'PAR 90+', ratio: par90Ratio, balance: par90Balance, bar: styles.barRed, shortcut: shortcutTargets.par90 },
    { key: 'npl', name: 'NPL 91+', ratio: nplRatio, balance: nplBalance, bar: styles.barRed, shortcut: shortcutTargets.npl },
  ]
  const buckets = [
    { key: 'par1', name: 'PAR 1+', ratio: par1Ratio, balance: par1Balance, shortcut: shortcutTargets.par1 },
    { key: 'par30', name: 'PAR 30', ratio: par30Ratio, balance: par30Balance, shortcut: shortcutTargets.par30 },
    { key: 'par60', name: 'PAR 60', ratio: par60Ratio, balance: par60Balance, shortcut: shortcutTargets.par60 },
    { key: 'par90', name: 'PAR 90', ratio: par90Ratio, balance: par90Balance, shortcut: shortcutTargets.par90 },
    { key: 'npl', name: 'NPL 91+', ratio: nplRatio, balance: nplBalance, shortcut: shortcutTargets.npl },
  ]
  // A plain-language reading of the buckets, derived only from the figures above.
  const ageingNote = par1Balance > 0 && par1Balance === par90Balance
    ? `All at-risk balance is 90+ days (${formatMoney(par1Balance)} in every bucket)`
    : par1Balance > 0 && par30Balance === 0
      ? 'All arrears are under 30 days old'
      : null

  return (
    <>
      <section className={`${styles.boardPanel} ${styles.areaRisk}`} aria-labelledby="dash-risk-title">
        <div className={styles.boardHead}>
          <h2 id="dash-risk-title">Portfolio Risk</h2>
          <span className={`${styles.boardBadge} ${parTone(portfolioAtRiskRatio)}`}>{pct(portfolioAtRiskRatio)} <small>PAR 1+</small></span>
        </div>
        <ul className={styles.riskBars}>
          {riskRows.map((row) => (
            <li key={row.key}>
              <DashboardMetricCard
                className={styles.riskRow}
                destinationRoute={row.shortcut.destinationRoute}
                filterParams={row.shortcut.filterParams}
                ariaLabel={row.shortcut.ariaLabel}
                as="div"
              >
                <span className={styles.riskName}>{row.name}</span>
                <strong className={`${styles.riskValue} ${parTone(row.ratio)}`}>{pct(row.ratio)}</strong>
                <span className={styles.riskTrack} aria-hidden="true">
                  <span className={`${styles.riskFill} ${row.bar}`} style={{ width: `${Math.min(100, Math.max(0, row.ratio * 100))}%` }} />
                </span>
              </DashboardMetricCard>
            </li>
          ))}
          <li>
            <DashboardMetricCard
              className={styles.riskRow}
              destinationRoute={shortcutTargets.nplAndWrittenOff.destinationRoute}
              filterParams={shortcutTargets.nplAndWrittenOff.filterParams}
              ariaLabel={shortcutTargets.nplAndWrittenOff.ariaLabel}
              as="div"
            >
              <span className={styles.riskName}>Written off</span>
              <strong className={`${styles.riskValue} ${writtenOffBalance > 0 ? styles.textRed : styles.textGreen}`}>{formatMoney(writtenOffBalance)}</strong>
            </DashboardMetricCard>
          </li>
        </ul>
        <p className={styles.boardFoot}>Cumulative balances; NPL starts at 91 days.</p>
      </section>

      <section className={`${styles.boardPanel} ${styles.areaCollections}`} aria-labelledby="dash-collections-title">
        <div className={styles.boardHead}>
          <h2 id="dash-collections-title">Collections</h2>
          <span className={`${styles.boardBadge} ${coverageClass}`}>{coveragePct}% <small>coverage</small></span>
        </div>
        <div className={styles.coverageRail} role="img" aria-label={`Collected ${coveragePct}% of scheduled dues`}>
          <span className={styles.coverageFill} style={{ width: `${coveragePct}%` }} />
        </div>
        <div className={styles.boardPair}>
          <DashboardMetricCard
            className={`stat stat--lg ${styles.boardCell}`}
            destinationRoute={shortcutTargets.collectionsDueToday.destinationRoute}
            filterParams={shortcutTargets.collectionsDueToday.filterParams}
            ariaLabel={shortcutTargets.collectionsDueToday.ariaLabel}
          >
            <span className="stat__label">Due today</span>
            <strong className="stat__value">{formatMoney(scheduledDueToday)}</strong>
          </DashboardMetricCard>
          <DashboardMetricCard
            className={`stat stat--lg ${styles.boardCell}`}
            destinationRoute={shortcutTargets.collectionsToday.destinationRoute}
            filterParams={shortcutTargets.collectionsToday.filterParams}
            ariaLabel={shortcutTargets.collectionsToday.ariaLabel}
          >
            <span className="stat__label">Collected today</span>
            <strong className={`stat__value ${collectionsToday > 0 ? styles.textGreen : ''}`}>{formatMoney(collectionsToday)}</strong>
          </DashboardMetricCard>
        </div>
        <dl className={`kv ${styles.boardKv}`}>
          <dt>
            <DashboardMetricCard
              className={styles.kvLink}
              destinationRoute={shortcutTargets.unpaidDues.destinationRoute}
              filterParams={shortcutTargets.unpaidDues.filterParams}
              ariaLabel={shortcutTargets.unpaidDues.ariaLabel}
              as="div"
            >
              Unpaid dues
            </DashboardMetricCard>
          </dt>
          <dd className={scheduledDueStillUnpaid > 0 ? styles.textAmber : styles.textGreen}>{formatMoney(scheduledDueStillUnpaid)}</dd>
          <dt>
            <DashboardMetricCard
              className={styles.kvLink}
              destinationRoute={shortcutTargets.repayments.destinationRoute}
              filterParams={shortcutTargets.repayments.filterParams}
              ariaLabel={shortcutTargets.repayments.ariaLabel}
              as="div"
            >
              Repayments posted
            </DashboardMetricCard>
          </dt>
          <dd>{formatCount(repaidLoanCount)}</dd>
        </dl>
      </section>

      <section className={`${styles.boardPanel} ${styles.areaPar}`} aria-labelledby="dash-par-title">
        <div className={styles.boardHead}>
          <h2 id="dash-par-title">PAR Breakdown <small>Cumulative</small></h2>
        </div>
        <div className={styles.bucketRow}>
          {buckets.map((bucket) => (
            <DashboardMetricCard
              key={bucket.key}
              className={`stat stat--md ${styles.bucketCell}`}
              destinationRoute={bucket.shortcut.destinationRoute}
              filterParams={bucket.shortcut.filterParams}
              ariaLabel={bucket.shortcut.ariaLabel}
            >
              <span className="stat__label">{bucket.name}</span>
              <strong className={`stat__value ${parTone(bucket.ratio)}`}>{pct(bucket.ratio)}</strong>
              <span className="stat__caption" title={formatMoney(bucket.balance)}>{formatMoneyCompact(bucket.balance)}</span>
            </DashboardMetricCard>
          ))}
        </div>
        <div className={styles.bucketTotals}>
          <DashboardMetricCard
            className={`stat stat--md ${styles.totalCell}`}
            destinationRoute={shortcutTargets.totalArrears.destinationRoute}
            filterParams={shortcutTargets.totalArrears.filterParams}
            ariaLabel={shortcutTargets.totalArrears.ariaLabel}
          >
            <span className="stat__label">Total arrears</span>
            <strong className={`stat__value ${totalArrears > 0 ? parTone(portfolioAtRiskRatio) : styles.textGreen}`}>{formatMoney(totalArrears)}</strong>
          </DashboardMetricCard>
          <DashboardMetricCard
            className={`stat stat--md ${styles.totalCell}`}
            destinationRoute={shortcutTargets.overdueInstallments.destinationRoute}
            filterParams={shortcutTargets.overdueInstallments.filterParams}
            ariaLabel={shortcutTargets.overdueInstallments.ariaLabel}
          >
            <span className="stat__label">Overdue instalments</span>
            <strong className="stat__value">{formatCount(overdueInstallments)}</strong>
          </DashboardMetricCard>
          <DashboardMetricCard
            className={`stat stat--md ${styles.totalCell}`}
            destinationRoute={shortcutTargets.nplLoans.destinationRoute}
            filterParams={shortcutTargets.nplLoans.filterParams}
            ariaLabel={shortcutTargets.nplLoans.ariaLabel}
          >
            <span className="stat__label">NPL loans</span>
            <strong className={`stat__value ${nplLoanCount > 0 ? styles.textRed : ''}`}>{formatCount(nplLoanCount)}</strong>
          </DashboardMetricCard>
          <DashboardMetricCard
            className={`stat stat--md ${styles.totalCell}`}
            destinationRoute={shortcutTargets.nplAndWrittenOff.destinationRoute}
            filterParams={shortcutTargets.nplAndWrittenOff.filterParams}
            ariaLabel={shortcutTargets.nplAndWrittenOff.ariaLabel}
          >
            <span className="stat__label">NPL + written off</span>
            <strong className={`stat__value ${writeOffOrNplTotal > 0 ? styles.textRed : ''}`}>{formatMoney(writeOffOrNplTotal)}</strong>
          </DashboardMetricCard>
        </div>
        {ageingNote ? <p className={styles.boardNote}>{ageingNote}</p> : null}
      </section>
    </>
  )
}
