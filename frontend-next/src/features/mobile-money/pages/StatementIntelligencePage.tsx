import { useEffect, useMemo, useRef, useState } from 'react'
import { AsyncState } from '../../../components/common/AsyncState'
import {
  analyzeStatementIntelligence,
  buildCategorySummaries,
  buildLenderSummaries,
  buildStatementIntelligenceExportPayload,
  exportStatementIntelligence,
  filterStatementIntelligenceTransactions,
  groupTransactionsByCategory,
  STATEMENT_CATEGORY_LABELS,
  STATEMENT_CATEGORY_ORDER,
  STATEMENT_CATEGORY_PARTY_LABELS,
} from '../../../services/statementIntelligenceService'
import type {
  StatementCategory,
  StatementCategorySummary,
  StatementIntelligenceAnalysis,
  StatementIntelligenceFilters,
  StatementIntelligenceTransaction,
  StatementLenderSummary,
} from '../../../types/statementIntelligence'
import { useToastStore } from '../../../store/toastStore'
import { downloadBlob } from '../../../utils/fileDownload'
import { formatDisplayDate, formatDisplayDateTime } from '../../../utils/dateFormatting'
import styles from './StatementIntelligencePage.module.css'

type ExportFormat = 'pdf' | 'xlsx'

type FilePickerProps = {
  id: string
  label: string
  helper: string
  accept: string
  file: File | null
  optional?: boolean
  onChange: (file: File | null) => void
}

const CATEGORY_DESCRIPTIONS: Record<StatementCategory, string> = {
  loan: 'Repayments and lender-linked payments are surfaced individually.',
  healthcare: 'Hospitals, clinics, pharmacies, laboratories, and medical centers.',
  education: 'School fees, universities, colleges, TVETs, academies, and exams.',
  government: 'eCitizen, passport, immigration, KRA, NTSA, and local services.',
  utilities: 'Power, water, airtime, internet, and subscription payments.',
  other: 'Merchant activity that does not fit a stronger category yet.',
}

const CATEGORY_HINTS: Record<StatementCategory, string> = {
  loan: 'Loan repayments',
  healthcare: 'Healthcare spend',
  education: 'Education spend',
  government: 'Government services',
  utilities: 'Utilities',
  other: 'Other merchants',
}

function createDefaultFilters(): StatementIntelligenceFilters {
  return {
    dateFrom: '',
    dateTo: '',
    category: 'all',
    selectedCategories: [...STATEMENT_CATEGORY_ORDER],
    merchant: '',
    keyword: '',
    minimumAmount: '',
    maximumAmount: '',
    minimumConfidence: '',
    arrearsOnly: false,
  }
}

function formatMoney(value: number): string {
  return `KSh ${Number(value || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

function formatCount(value: number): string {
  return Number(value || 0).toLocaleString(undefined)
}

function formatConfidence(value: number): string {
  const clamped = Math.max(0, Math.min(100, Number(value || 0)))
  return `${clamped.toFixed(1).replace(/\.0$/, '')}%`
}

function confidenceTone(value: number): 'high' | 'medium' | 'low' {
  if (value >= 90) {
    return 'high'
  }
  if (value >= 70) {
    return 'medium'
  }
  return 'low'
}

function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) {
    return '0 KB'
  }
  if (bytes < 1024) {
    return `${bytes} B`
  }
  if (bytes < 1024 * 1024) {
    return `${(bytes / 1024).toFixed(bytes < 10240 ? 1 : 0)} KB`
  }
  return `${(bytes / (1024 * 1024)).toFixed(bytes < 10 * 1024 * 1024 ? 1 : 0)} MB`
}

function normalizeText(value: unknown): string {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
}

function getCategorySummary(
  category: StatementCategory,
  summaries: StatementCategorySummary[],
): StatementCategorySummary {
  return summaries.find((summary) => summary.category === category) || {
    category,
    label: STATEMENT_CATEGORY_LABELS[category],
    transactionCount: 0,
    totalAmount: 0,
    averageConfidence: 0,
    uniqueParties: 0,
  }
}

function getReferenceLabel(transaction: StatementIntelligenceTransaction): string {
  return transaction.reference || transaction.receiptNumber || '-'
}

function getPartyLabel(transaction: StatementIntelligenceTransaction): string {
  return transaction.partyName || transaction.normalizedPartyName || '-'
}

function getTransactionDate(transaction: StatementIntelligenceTransaction): string {
  return formatDisplayDate(transaction.dateTimeIso || transaction.dateLabel, transaction.dateLabel)
}

function getTransactionDateTime(transaction: StatementIntelligenceTransaction): string {
  return formatDisplayDateTime(transaction.dateTimeIso || transaction.dateLabel, transaction.dateLabel)
}

function formatDateTimeLabel(value: string | null): string {
  return value ? formatDisplayDateTime(value, '-') : '-'
}

function getConfidenceClass(value: number): string {
  const tone = confidenceTone(value)
  if (tone === 'high') {
    return styles.confidence_high
  }
  if (tone === 'medium') {
    return styles.confidence_medium
  }
  return styles.confidence_low
}

function getExportFilename(analysis: StatementIntelligenceAnalysis, format: ExportFormat): string {
  const customer = normalizeText(analysis.source.mpesa.customerName || '')
    .replace(/[^a-z0-9]+/gi, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()

  const base = customer ? `${customer}-transaction-intelligence` : 'transaction-intelligence'
  return `${base}.${format}`
}

function getApiErrorMessage(error: unknown, fallback: string): string {
  const apiError = error as { response?: { data?: { message?: string } } } | null
  if (apiError?.response?.data?.message) {
    return apiError.response.data.message
  }
  if (error instanceof Error && error.message) {
    return error.message
  }
  return fallback
}

function resolveTransactionTotals(transactions: StatementIntelligenceTransaction[]) {
  const outgoing = transactions.reduce((sum, transaction) => (
    transaction.direction === 'outflow' ? sum + transaction.amount : sum
  ), 0)
  const incoming = transactions.reduce((sum, transaction) => (
    transaction.direction === 'inflow' ? sum + transaction.amount : sum
  ), 0)
  const confidenceTransactions = transactions.filter((transaction) => transaction.direction === 'outflow')
  const averageConfidence = confidenceTransactions.length > 0
    ? confidenceTransactions.reduce((sum, transaction) => sum + transaction.confidence, 0) / confidenceTransactions.length
    : 0

  return {
    totalOutgoing: Number(outgoing.toFixed(2)),
    totalIncoming: Number(incoming.toFixed(2)),
    averageConfidence: Number(averageConfidence.toFixed(1)),
    transactionCount: transactions.length,
    outgoingCount: confidenceTransactions.length,
  }
}

function FilePicker({
  id,
  label,
  helper,
  accept,
  file,
  optional = false,
  onChange,
}: FilePickerProps) {
  const inputRef = useRef<HTMLInputElement | null>(null)

  return (
    <div className={styles.fileCard}>
      <div className={styles.fileTopRow}>
        <div>
          <div className={styles.fileLabelRow}>
            <span className={styles.fileLabel}>{label}</span>
            {optional ? <span className={styles.filePill}>Optional</span> : <span className={styles.filePillAccent}>Required</span>}
          </div>
          <p className={styles.fileHelper}>{helper}</p>
        </div>
      </div>

      <div className={styles.fileSummary}>
        <div className={styles.fileName}>
          {file ? file.name : 'No file selected'}
        </div>
        <div className={styles.fileMeta}>
          {file ? `${formatFileSize(file.size)} | ${file.type || 'Unknown type'}` : 'Supported: PDF for M-Pesa, HTML/XLS/XLSX for CEMES'}
        </div>
      </div>

      <div className={styles.fileActions}>
        <button
          type="button"
          className={styles.fileButton}
          onClick={() => {
            inputRef.current?.click()
          }}
        >
          {file ? 'Replace file' : 'Choose file'}
        </button>
        {file ? (
          <button
            type="button"
            className={styles.fileButtonMuted}
            onClick={() => onChange(null)}
          >
            Remove
          </button>
        ) : null}
      </div>

      <input
        id={id}
        ref={inputRef}
        className={styles.fileInput}
        type="file"
        accept={accept}
        onChange={(event) => {
          const selectedFile = event.currentTarget.files?.[0] || null
          onChange(selectedFile)
          event.currentTarget.value = ''
        }}
      />
    </div>
  )
}

function MetricCard({
  label,
  value,
  meta,
  tone = 'neutral',
  onClick,
}: {
  label: string
  value: string
  meta: string
  tone?: 'neutral' | 'accent' | 'success' | 'warning'
  onClick?: () => void
}) {
  const className = [
    styles.metricCard,
    tone === 'accent' ? styles.metricCardAccent : '',
    tone === 'success' ? styles.metricCardSuccess : '',
    tone === 'warning' ? styles.metricCardWarning : '',
    onClick ? styles.metricCardInteractive : '',
  ].filter(Boolean).join(' ')

  return (
    <button
      type="button"
      className={className}
      onClick={onClick}
      disabled={!onClick}
    >
      <span className={styles.metricLabel}>{label}</span>
      <strong className={styles.metricValue}>{value}</strong>
      <span className={styles.metricMeta}>{meta}</span>
    </button>
  )
}

function SummaryTable({
  title,
  subtitle,
  columns,
  rows,
}: {
  title: string
  subtitle: string
  columns: string[]
  rows: Array<Array<string>>
}) {
  return (
    <div className={styles.summaryTableWrap}>
      <div className={styles.summaryTableHeader}>
        <div>
          <h3>{title}</h3>
          <p>{subtitle}</p>
        </div>
      </div>
      {rows.length > 0 ? (
        <div className={styles.tableWrap}>
          <table className={styles.table}>
            <thead>
              <tr>
                {columns.map((column) => (
                  <th key={column}>{column}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rowIndex) => (
                <tr key={`${title}-${rowIndex}`}>
                  {row.map((cell, cellIndex) => (
                    <td key={`${title}-${rowIndex}-${cellIndex}`}>{cell}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className={styles.emptyBlock}>No rows matched the current filters.</div>
      )}
    </div>
  )
}

function TransactionTable({
  category,
  transactions,
}: {
  category: StatementCategory
  transactions: StatementIntelligenceTransaction[]
}) {
  const partyLabel = STATEMENT_CATEGORY_PARTY_LABELS[category]
  const columns = category === 'loan'
    ? ['Date', partyLabel, 'Amount', 'M-Pesa Reference', 'Description', 'Confidence', 'During arrears']
    : ['Date', partyLabel, 'Amount', 'M-Pesa Reference', 'Description', 'Confidence']

  if (transactions.length === 0) {
    return <div className={styles.emptyBlock}>No transactions matched this category after filters were applied.</div>
  }

  return (
    <div className={styles.tableWrap}>
      <table className={styles.table}>
        <thead>
          <tr>
            {columns.map((column) => (
              <th key={column}>{column}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {transactions.map((transaction) => (
            <tr key={transaction.id}>
              <td>{getTransactionDate(transaction)}</td>
              <td>
                <div className={styles.cellMain}>{getPartyLabel(transaction)}</div>
                <div className={styles.cellSub}>{CATEGORY_HINTS[transaction.category]}</div>
              </td>
              <td className={styles.tableAmount}>{formatMoney(transaction.amount)}</td>
              <td className={styles.mono}>{getReferenceLabel(transaction)}</td>
              <td>
                <div className={styles.cellMain}>{transaction.description || '-'}</div>
                <div className={styles.cellSub}>{getTransactionDateTime(transaction)}</div>
              </td>
              <td>
                <span className={`${styles.confidenceBadge} ${getConfidenceClass(transaction.confidence)}`}>
                  {formatConfidence(transaction.confidence)}
                </span>
              </td>
              {category === 'loan' ? (
                <td>
                  <span className={transaction.isDuringArrears ? styles.badgeActive : styles.badgeMuted}>
                    {transaction.isDuringArrears ? 'Yes' : 'No'}
                  </span>
                </td>
              ) : null}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function CategorySection({
  category,
  summary,
  transactions,
  lenderSummaries,
  expanded,
  onToggle,
  onFocus,
}: {
  category: StatementCategory
  summary: StatementCategorySummary
  transactions: StatementIntelligenceTransaction[]
  lenderSummaries: StatementLenderSummary[]
  expanded: boolean
  onToggle: () => void
  onFocus: () => void
}) {
  const partyLabel = STATEMENT_CATEGORY_PARTY_LABELS[category]
  const lenderSummary = category === 'loan' ? lenderSummaries : []

  return (
    <section className={styles.categorySection} data-category={category}>
      <button
        type="button"
        className={styles.categorySummary}
        onClick={onToggle}
        aria-expanded={expanded}
        onFocus={onFocus}
      >
        <div className={styles.categoryHeading}>
          <span className={styles.categorySwatch} aria-hidden="true" />
          <div>
            <h3 className={styles.categoryTitle}>{summary.label}</h3>
            <p className={styles.categorySub}>{CATEGORY_DESCRIPTIONS[category]}</p>
          </div>
        </div>
        <div className={styles.categoryStats}>
          <div className={styles.categoryStat}>
            <span className={styles.categoryStatLabel}>Transactions</span>
            <strong className={styles.categoryStatValue}>{formatCount(summary.transactionCount)}</strong>
          </div>
          <div className={styles.categoryStat}>
            <span className={styles.categoryStatLabel}>Total</span>
            <strong className={styles.categoryStatValue}>{formatMoney(summary.totalAmount)}</strong>
          </div>
          <div className={styles.categoryStat}>
            <span className={styles.categoryStatLabel}>Confidence</span>
            <strong className={styles.categoryStatValue}>{formatConfidence(summary.averageConfidence)}</strong>
          </div>
        </div>
      </button>

      {expanded ? (
        <div className={styles.categoryBody}>
          {category === 'loan' ? (
            <SummaryTable
              title="Lender summary"
              subtitle="Every detected loan repayment is grouped by lender, with individual transactions still listed below."
              columns={['Lender', 'Payments', 'Total amount', 'Average confidence']}
              rows={lenderSummary.map((entry) => ([
                entry.lender,
                formatCount(entry.transactionCount),
                formatMoney(entry.totalAmount),
                formatConfidence(entry.averageConfidence),
              ]))}
            />
          ) : (
            <div className={styles.inlineNote}>
              {summary.uniqueParties > 0
                ? `Detected ${summary.uniqueParties} unique ${partyLabel.toLowerCase()}${summary.uniqueParties === 1 ? '' : 's'} in this category.`
                : `No ${partyLabel.toLowerCase()}s were detected for the current filter window.`}
            </div>
          )}

          <TransactionTable category={category} transactions={transactions} />
        </div>
      ) : null}
    </section>
  )
}

export function StatementIntelligencePage() {
  const pushToast = useToastStore((state) => state.pushToast)
  const resultsRef = useRef<HTMLDivElement | null>(null)
  const categoryRefs = useRef<Partial<Record<StatementCategory, HTMLDivElement | null>>>({})

  const [mpesaFile, setMpesaFile] = useState<File | null>(null)
  const [cemesFile, setCemesFile] = useState<File | null>(null)
  const [accessCode, setAccessCode] = useState('675795')
  const [analysis, setAnalysis] = useState<StatementIntelligenceAnalysis | null>(null)
  const [filters, setFilters] = useState<StatementIntelligenceFilters>(createDefaultFilters)
  const [runError, setRunError] = useState<string | null>(null)
  const [isAnalyzing, setIsAnalyzing] = useState(false)
  const [isExporting, setIsExporting] = useState<ExportFormat | null>(null)
  const [expandedCategories, setExpandedCategories] = useState<Record<StatementCategory, boolean>>(
    () => Object.fromEntries(STATEMENT_CATEGORY_ORDER.map((category) => [category, true])) as Record<StatementCategory, boolean>,
  )

  useEffect(() => {
    if (!analysis) {
      return
    }
    resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [analysis])

  const visibleTransactions = useMemo(() => {
    if (!analysis) {
      return []
    }
    return filterStatementIntelligenceTransactions(analysis.transactions, filters)
  }, [analysis, filters])

  const visiblePaymentTransactions = useMemo(() => (
    visibleTransactions.filter((transaction) => transaction.direction === 'outflow')
  ), [visibleTransactions])

  const visibleArrearsTransactions = useMemo(() => {
    if (!analysis?.arrears) {
      return []
    }
    return filterStatementIntelligenceTransactions(analysis.arrears.transactions, filters)
  }, [analysis, filters])

  const visibleCategorySummaries = useMemo(() => buildCategorySummaries(visibleTransactions), [visibleTransactions])
  const visibleLenderSummaries = useMemo(() => buildLenderSummaries(visiblePaymentTransactions), [visiblePaymentTransactions])
  const visibleArrearsLenderSummaries = useMemo(() => buildLenderSummaries(visibleArrearsTransactions), [visibleArrearsTransactions])
  const groupedTransactions = useMemo(() => groupTransactionsByCategory(visibleTransactions), [visibleTransactions])

  const visibleTotals = useMemo(() => resolveTransactionTotals(visibleTransactions), [visibleTransactions])

  const categorySummaryMap = useMemo(() => {
    const map = new Map<StatementCategory, StatementCategorySummary>()
    for (const summary of visibleCategorySummaries) {
      map.set(summary.category, summary)
    }
    return map
  }, [visibleCategorySummaries])

  const categoryCardRows = STATEMENT_CATEGORY_ORDER.map((category) => getCategorySummary(category, visibleCategorySummaries))

  const arrearsTotals = useMemo(() => {
    if (!analysis?.arrears) {
      return null
    }

    return {
      grandTotal: Number(analysis.arrears.grandTotal.toFixed(2)),
      transactionCount: visibleArrearsTransactions.length,
      lenderCount: visibleArrearsLenderSummaries.length,
      windowCount: analysis.arrears.windows.length,
    }
  }, [analysis, visibleArrearsTransactions.length, visibleArrearsLenderSummaries.length])

  const topLender = visibleLenderSummaries[0] || null
  const topCategory = categoryCardRows.reduce<StatementCategorySummary | null>((current, summary) => {
    if (!current || summary.totalAmount > current.totalAmount) {
      return summary
    }
    return current
  }, null)

  async function handleAnalyze() {
    if (!mpesaFile) {
      setRunError('Please choose an M-Pesa PDF statement before running analysis.')
      pushToast({ type: 'error', message: 'Choose a valid M-Pesa PDF statement first.' })
      return
    }

    setRunError(null)
    setIsAnalyzing(true)

    try {
      const result = await analyzeStatementIntelligence({
        mpesaFile,
        accessCode,
        cemesFile,
      })

      setAnalysis(result)
      setFilters(createDefaultFilters())
      setExpandedCategories(Object.fromEntries(STATEMENT_CATEGORY_ORDER.map((category) => [category, true])) as Record<StatementCategory, boolean>)
      pushToast({
        type: 'success',
        message: result.arrears
          ? 'Statement intelligence completed with CEMES cross-analysis.'
          : 'Standalone M-Pesa intelligence completed.',
      })
    } catch (error: unknown) {
      const message = getApiErrorMessage(error, 'Unable to analyze the uploaded statement.')
      setRunError(message)
      pushToast({ type: 'error', message })
    } finally {
      setIsAnalyzing(false)
    }
  }

  async function handleExport(format: ExportFormat) {
    if (!analysis) {
      pushToast({ type: 'error', message: 'Run an analysis before exporting.' })
      return
    }

    setIsExporting(format)
    try {
      const payload = buildStatementIntelligenceExportPayload({
        analysis,
        filters,
        transactions: visibleTransactions,
        paymentTransactions: visiblePaymentTransactions,
      })
      const { blob, filename } = await exportStatementIntelligence(payload, format)
      downloadBlob(blob, filename || getExportFilename(analysis, format))
      pushToast({ type: 'success', message: `Exported statement intelligence as ${format.toUpperCase()}.` })
    } catch (error: unknown) {
      const message = getApiErrorMessage(error, 'Unable to export the current intelligence view.')
      pushToast({ type: 'error', message })
    } finally {
      setIsExporting(null)
    }
  }

  function resetAll() {
    setMpesaFile(null)
    setCemesFile(null)
    setAnalysis(null)
    setRunError(null)
    setFilters(createDefaultFilters())
    setExpandedCategories(Object.fromEntries(STATEMENT_CATEGORY_ORDER.map((category) => [category, true])) as Record<StatementCategory, boolean>)
  }

  function toggleCategory(category: StatementCategory) {
    setFilters((current) => {
      const selected = current.selectedCategories
      const isSelected = selected.includes(category)
      const nextSelected = isSelected
        ? selected.length > 1
          ? selected.filter((entry) => entry !== category)
          : selected
        : [...selected, category]

      return {
        ...current,
        selectedCategories: nextSelected,
      }
    })
  }

  function showCategory(category: StatementCategory) {
    setExpandedCategories((current) => ({ ...current, [category]: true }))
    const node = categoryRefs.current[category]
    node?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  const activeCategoryCount = filters.selectedCategories.length
  const analysisStatusLabel = analysis
    ? analysis.arrears
      ? 'Cross-analysis active'
      : 'Standalone M-Pesa analysis'
    : 'Ready to analyze'

  const analysisStatusMeta = analysis
    ? `${visibleTotals.transactionCount} visible transaction${visibleTotals.transactionCount === 1 ? '' : 's'}`
    : 'M-Pesa PDF required, CEMES optional'

  return (
    <div className={styles.page}>
      <section className={styles.hero}>
        <div className={styles.heroCopy}>
          <div className={styles.heroTitleRow}>
            <h1>Transaction Intelligence</h1>
            <div className={styles.heroStatusRow}>
              <span className={analysis ? styles.statusChipActive : styles.statusChipMuted}>{analysisStatusLabel}</span>
              <span className={styles.statusChip}>{analysisStatusMeta}</span>
            </div>
          </div>
          <p className={styles.heroSubtitle}>
            Upload a M-Pesa PDF statement on its own or pair it with a CEMES repayment statement.
            The engine classifies every detected loan repayment, healthcare payment, education payment,
            government service payment, utility payment, and unmatched merchant into a structured view.
          </p>
          <div className={styles.heroMetaRow}>
            <span className={styles.metaChip}>Loans</span>
            <span className={styles.metaChip}>Healthcare</span>
            <span className={styles.metaChip}>Education</span>
            <span className={styles.metaChip}>Government services</span>
            <span className={styles.metaChip}>Utilities</span>
            <span className={styles.metaChip}>Standalone or cross-analysis</span>
          </div>
        </div>

        <div className={styles.heroActions}>
          <button
            type="button"
            className={styles.primaryAction}
            disabled={isAnalyzing}
            onClick={() => {
              void handleAnalyze()
            }}
          >
            {isAnalyzing ? 'Analyzing...' : 'Run intelligence'}
          </button>
          <div className={styles.secondaryActions}>
            <button
              type="button"
              className={styles.secondaryAction}
              disabled={!analysis || isExporting !== null}
              onClick={() => {
                void handleExport('xlsx')
              }}
            >
              {isExporting === 'xlsx' ? 'Exporting...' : 'Export XLSX'}
            </button>
            <button
              type="button"
              className={styles.secondaryAction}
              disabled={!analysis || isExporting !== null}
              onClick={() => {
                void handleExport('pdf')
              }}
            >
              {isExporting === 'pdf' ? 'Exporting...' : 'Export PDF'}
            </button>
          </div>
          <button type="button" className={styles.tertiaryAction} onClick={resetAll}>
            Reset files and filters
          </button>
        </div>
      </section>

      <section className={styles.uploadPanel}>
        <div className={styles.uploadGrid}>
          <FilePicker
            id="mpesa-file"
            label="M-Pesa statement"
            helper="Required. Upload the encrypted PDF statement and enter the access code below."
            accept=".pdf,application/pdf"
            file={mpesaFile}
            onChange={setMpesaFile}
          />

          <FilePicker
            id="cemes-file"
            label="CEMES repayment statement"
            helper="Optional. Adds arrears-window matching and external-loan cross-analysis."
            accept=".xls,.xlsx,.html,.htm,text/html,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
            file={cemesFile}
            optional
            onChange={setCemesFile}
          />

          <label className={styles.accessCard} htmlFor="access-code">
            <span className={styles.accessLabel}>Access code</span>
            <input
              id="access-code"
              type="password"
              value={accessCode}
              onChange={(event) => setAccessCode(event.target.value)}
              placeholder="Statement access code"
              autoComplete="off"
            />
            <p className={styles.accessHelper}>The M-Pesa statement access code is used to decrypt the PDF locally during analysis.</p>
          </label>
        </div>

        <div className={styles.uploadFooter}>
          <div className={styles.uploadStatus}>
            <span className={styles.uploadStatusLabel}>Current setup</span>
            <span className={styles.uploadStatusValue}>
              {mpesaFile ? `M-Pesa ready: ${mpesaFile.name}` : 'Select the M-Pesa PDF to begin'}
              {cemesFile ? ` · CEMES ready: ${cemesFile.name}` : ' · CEMES optional'}
            </span>
          </div>
          <div className={styles.uploadActions}>
            <button
              type="button"
              className={styles.primaryAction}
              disabled={isAnalyzing}
              onClick={() => {
                void handleAnalyze()
              }}
            >
              {isAnalyzing ? 'Analyzing...' : 'Analyze statement'}
            </button>
            <button type="button" className={styles.secondaryAction} onClick={resetAll}>
              Clear state
            </button>
          </div>
        </div>

        {runError ? <div className={styles.errorBanner}>{runError}</div> : null}
      </section>

      {isAnalyzing ? (
        <AsyncState
          loading
          skeletonLines={6}
          loadingText="Decrypting and classifying transactions..."
        />
      ) : null}

      {!isAnalyzing && !analysis ? (
        <section className={styles.introPanel}>
          <div className={styles.introHeader}>
            <div>
              <p className={styles.panelLabel}>How it works</p>
              <h2>One statement, multiple intelligence layers</h2>
              <p className={styles.panelCopy}>
                The analysis engine resolves business names, matches keywords, recognizes merchant patterns,
                and uses online metadata lookup for unknown merchants. Add the CEMES file only when you need
                arrears-window matching and lender-by-lender external loan detection.
              </p>
            </div>
          </div>

          <div className={styles.stepGrid}>
            <article className={styles.stepCard}>
              <span className={styles.stepNumber}>01</span>
              <strong>Upload the M-Pesa PDF</strong>
              <p>The parser decrypts the statement with the supplied access code and reads every transaction line.</p>
            </article>
            <article className={styles.stepCard}>
              <span className={styles.stepNumber}>02</span>
              <strong>Add CEMES for arrears matching</strong>
              <p>Optional, but useful when you want loan payments flagged inside a repayment arrears window.</p>
            </article>
            <article className={styles.stepCard}>
              <span className={styles.stepNumber}>03</span>
              <strong>Review the intelligence dashboard</strong>
              <p>Expand each category to inspect individual payments, references, and detection confidence.</p>
            </article>
          </div>
        </section>
      ) : null}

      {analysis ? (
        <div ref={resultsRef} className={styles.resultsStack}>
          <section className={styles.metricsPanel}>
            <div className={styles.panelHeading}>
              <div>
                <p className={styles.panelLabel}>Analysis snapshot</p>
                <h2>Current filtered view</h2>
                <p className={styles.panelCopy}>
                  Filters update the dashboard live without changing the underlying statement analysis.
                </p>
              </div>
              <div className={styles.panelTools}>
                <span className={styles.summaryChip}>{activeCategoryCount} categories selected</span>
                <span className={styles.summaryChip}>{formatCount(visibleTransactions.length)} visible transactions</span>
              </div>
            </div>

            <div className={styles.metricGrid}>
              <MetricCard
                label="Visible transactions"
                value={formatCount(visibleTotals.transactionCount)}
                meta={`${formatCount(visibleTotals.outgoingCount)} outflows and ${formatCount(visibleTotals.transactionCount - visibleTotals.outgoingCount)} other entries`}
              />
              <MetricCard
                label="Visible outgoing total"
                value={formatMoney(visibleTotals.totalOutgoing)}
                meta="Filtered by the current date, merchant, amount, and confidence window."
                tone="accent"
              />
              <MetricCard
                label="Unique lenders / merchants"
                value={formatCount(new Set(visibleTransactions.map((transaction) => getPartyLabel(transaction))).size)}
                meta="Business names are normalized before counting."
                tone="success"
              />
              <MetricCard
                label="Average confidence"
                value={formatConfidence(visibleTotals.averageConfidence)}
                meta="Higher scores usually indicate stronger keyword or merchant matches."
                tone="warning"
              />
              <MetricCard
                label="Top category"
                value={topCategory ? topCategory.label : 'None'}
                meta={topCategory ? `${formatMoney(topCategory.totalAmount)} total` : 'No category matches the current filters.'}
              />
              {analysis.arrears ? (
                <MetricCard
                  label="Arrears total"
                  value={formatMoney(arrearsTotals?.grandTotal || 0)}
                  meta={`${formatCount(arrearsTotals?.transactionCount || 0)} loan payments matched to CEMES windows`}
                  tone="accent"
                />
              ) : topLender ? (
                <MetricCard
                  label="Top lender"
                  value={topLender.lender}
                  meta={`${formatMoney(topLender.totalAmount)} across ${formatCount(topLender.transactionCount)} payments`}
                  tone="accent"
                />
              ) : (
                <MetricCard
                  label="Mode"
                  value="Standalone"
                  meta="CEMES is optional. The page still classifies loans, healthcare, education, government, and utilities."
                />
              )}
            </div>
          </section>

          <section className={styles.overviewPanel}>
            <div className={styles.panelHeading}>
              <div>
                <p className={styles.panelLabel}>Category dashboard</p>
                <h2>Expandable category totals</h2>
                <p className={styles.panelCopy}>
                  Click a category card to jump into the detailed rows. Totals reflect the current filter set.
                </p>
              </div>
            </div>

            <div className={styles.categoryGrid}>
              {categoryCardRows.map((summary) => (
                <button
                  key={summary.category}
                  type="button"
                  className={styles.categoryCard}
                  data-category={summary.category}
                  onClick={() => showCategory(summary.category)}
                >
                  <span className={styles.categoryCardLabel}>{summary.label}</span>
                  <strong className={styles.categoryCardValue}>{formatMoney(summary.totalAmount)}</strong>
                  <span className={styles.categoryCardMeta}>
                    {formatCount(summary.transactionCount)} payment{summary.transactionCount === 1 ? '' : 's'} · {formatConfidence(summary.averageConfidence)}
                  </span>
                </button>
              ))}
            </div>
          </section>

          <section className={styles.filterPanel}>
            <div className={styles.panelHeading}>
              <div>
                <p className={styles.panelLabel}>Filters</p>
                <h2>Refine the current view</h2>
                <p className={styles.panelCopy}>
                  Narrow by date, category, merchant, amount band, keyword, or minimum confidence.
                </p>
              </div>
              <div className={styles.panelTools}>
                <button
                  type="button"
                  className={styles.secondaryAction}
                  onClick={() => setFilters(createDefaultFilters())}
                >
                  Reset filters
                </button>
              </div>
            </div>

            <div className={styles.filterGrid}>
              <label className={styles.filterField}>
                <span>Date from</span>
                <input
                  type="date"
                  value={filters.dateFrom}
                  onChange={(event) => setFilters((current) => ({ ...current, dateFrom: event.target.value }))}
                />
              </label>
              <label className={styles.filterField}>
                <span>Date to</span>
                <input
                  type="date"
                  value={filters.dateTo}
                  onChange={(event) => setFilters((current) => ({ ...current, dateTo: event.target.value }))}
                />
              </label>
              <label className={styles.filterField}>
                <span>Merchant / lender</span>
                <input
                  type="text"
                  value={filters.merchant}
                  placeholder="Branch, Tala, hospital, school..."
                  onChange={(event) => setFilters((current) => ({ ...current, merchant: event.target.value }))}
                />
              </label>
              <label className={styles.filterField}>
                <span>Keyword</span>
                <input
                  type="text"
                  value={filters.keyword}
                  placeholder="eCitizen, pharmacy, pay bill..."
                  onChange={(event) => setFilters((current) => ({ ...current, keyword: event.target.value }))}
                />
              </label>
              <label className={styles.filterField}>
                <span>Minimum amount</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={filters.minimumAmount}
                  placeholder="0.00"
                  onChange={(event) => setFilters((current) => ({ ...current, minimumAmount: event.target.value }))}
                />
              </label>
              <label className={styles.filterField}>
                <span>Maximum amount</span>
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={filters.maximumAmount}
                  placeholder="0.00"
                  onChange={(event) => setFilters((current) => ({ ...current, maximumAmount: event.target.value }))}
                />
              </label>
              <label className={styles.filterField}>
                <span>Minimum confidence</span>
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="1"
                  value={filters.minimumConfidence}
                  placeholder="0"
                  onChange={(event) => setFilters((current) => ({ ...current, minimumConfidence: event.target.value }))}
                />
              </label>
              <label className={styles.filterToggle}>
                <input
                  type="checkbox"
                  checked={filters.arrearsOnly}
                  onChange={(event) => setFilters((current) => ({ ...current, arrearsOnly: event.target.checked }))}
                />
                <span>Arrears only</span>
              </label>
            </div>

            <div className={styles.categoryPills}>
              {STATEMENT_CATEGORY_ORDER.map((category) => {
                const summary = getCategorySummary(category, analysis.categorySummaries)
                const selected = filters.selectedCategories.includes(category)
                return (
                  <button
                    key={category}
                    type="button"
                    className={`${styles.categoryPill} ${selected ? styles.categoryPillActive : ''}`}
                    data-category={category}
                    onClick={() => toggleCategory(category)}
                  >
                    {summary.label}
                    <span>{formatCount(summary.transactionCount)}</span>
                  </button>
                )
              })}
              <button
                type="button"
                className={styles.categoryPillSecondary}
                onClick={() => setFilters((current) => ({ ...current, selectedCategories: [...STATEMENT_CATEGORY_ORDER] }))}
              >
                Select all categories
              </button>
            </div>
          </section>

          {analysis.arrears ? (
            <section className={styles.arrearsPanel}>
              <div className={styles.panelHeading}>
                <div>
                  <p className={styles.panelLabel}>CEMES cross-analysis</p>
                  <h2>Loan repayments during arrears windows</h2>
                  <p className={styles.panelCopy}>
                    Every loan repayment is listed individually with lender, reference, amount, and confidence.
                  </p>
                </div>
                <div className={styles.panelTools}>
                  <span className={styles.summaryChip}>{formatCount(analysis.arrears.windows.length)} arrears window{analysis.arrears.windows.length === 1 ? '' : 's'}</span>
                  <span className={styles.summaryChip}>{formatCount(visibleArrearsTransactions.length)} payments matched</span>
                </div>
              </div>

              <div className={styles.metricGrid}>
                <MetricCard
                  label="Grand total paid"
                  value={formatMoney(analysis.arrears.grandTotal)}
                  meta="All loan payments detected inside the matched arrears windows."
                  tone="accent"
                />
                <MetricCard
                  label="Loan payments"
                  value={formatCount(visibleArrearsTransactions.length)}
                  meta="Individual rows are preserved instead of being summarized."
                />
                <MetricCard
                  label="Lenders matched"
                  value={formatCount(visibleArrearsLenderSummaries.length)}
                  meta="Totals are also grouped lender by lender."
                  tone="success"
                />
                <MetricCard
                  label="Arrears windows"
                  value={formatCount(analysis.arrears.windows.length)}
                  meta="Windows come from the loaded CEMES repayment statement."
                  tone="warning"
                />
              </div>

              <SummaryTable
                title="Arrears lender summary"
                subtitle="Amounts and payment counts for every external lender paid during the CEMES arrears window."
                columns={['Lender', 'Payments', 'Total amount', 'Average confidence']}
                rows={visibleArrearsLenderSummaries.map((entry) => ([
                  entry.lender,
                  formatCount(entry.transactionCount),
                  formatMoney(entry.totalAmount),
                  formatConfidence(entry.averageConfidence),
                ]))}
              />

              <SummaryTable
                title="Arrears windows"
                subtitle="Matched CEMES windows that were used to flag external loan activity."
                columns={['Loan ref', 'Start', 'End', 'Principal', 'Arrears', 'Status']}
                rows={analysis.arrears.windows.map((window) => ([
                  window.loanRef || '-',
                  formatDateTimeLabel(window.startDateIso),
                  formatDateTimeLabel(window.clearDateIso),
                  formatMoney(window.principal),
                  formatMoney(window.arrears),
                  window.status || '-',
                ]))}
              />
            </section>
          ) : (
            <section className={styles.standalonePanel}>
              <div className={styles.panelHeading}>
                <div>
                  <p className={styles.panelLabel}>Standalone mode</p>
                  <h2>M-Pesa analysis without CEMES is fully supported</h2>
                  <p className={styles.panelCopy}>
                    Healthcare, education, government services, utilities, and loan repayments are available
                    from the M-Pesa statement alone.
                  </p>
                </div>
              </div>
            </section>
          )}

          <section className={styles.sectionList}>
            {STATEMENT_CATEGORY_ORDER.map((category) => {
              const summary = categorySummaryMap.get(category) || getCategorySummary(category, visibleCategorySummaries)
              const transactions = groupedTransactions[category]
              const lenderSummaries = category === 'loan' ? visibleLenderSummaries : []
              return (
                <div
                  key={category}
                  ref={(node) => {
                    categoryRefs.current[category] = node
                  }}
                >
                  <CategorySection
                    category={category}
                    summary={summary}
                    transactions={transactions}
                    lenderSummaries={lenderSummaries}
                    expanded={expandedCategories[category]}
                    onToggle={() => setExpandedCategories((current) => ({ ...current, [category]: !current[category] }))}
                    onFocus={() => {
                      setExpandedCategories((current) => ({ ...current, [category]: true }))
                    }}
                  />
                </div>
              )
            })}
          </section>

          <section className={styles.footerCallout}>
            <div>
              <p className={styles.panelLabel}>Export coverage</p>
              <h2>Excel and PDF include the filtered dashboard, category summaries, lender summaries, and M-Pesa references.</h2>
              <p className={styles.panelCopy}>
                Current filter state is preserved in the export payload so the report mirrors what you see on screen.
              </p>
            </div>
            <div className={styles.footerActions}>
              <button
                type="button"
                className={styles.primaryAction}
                disabled={!analysis || isExporting !== null}
                onClick={() => {
                  void handleExport('xlsx')
                }}
              >
                {isExporting === 'xlsx' ? 'Exporting...' : 'Export XLSX'}
              </button>
              <button
                type="button"
                className={styles.secondaryAction}
                disabled={!analysis || isExporting !== null}
                onClick={() => {
                  void handleExport('pdf')
                }}
              >
                {isExporting === 'pdf' ? 'Exporting...' : 'Export PDF'}
              </button>
            </div>
          </section>
        </div>
      ) : null}
    </div>
  )
}
