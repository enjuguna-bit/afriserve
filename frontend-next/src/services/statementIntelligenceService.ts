import { apiClient } from './apiClient'
import { formatDisplayDate, formatDisplayDateTime } from '../utils/dateFormatting'
import type {
  StatementCategory,
  StatementCategorySummary,
  StatementIntelligenceAnalysis,
  StatementIntelligenceExportPayload,
  StatementIntelligenceExportSection,
  StatementIntelligenceFilters,
  StatementIntelligenceTransaction,
  StatementLenderSummary,
} from '../types/statementIntelligence'

export const STATEMENT_CATEGORY_ORDER: StatementCategory[] = [
  'loan',
  'healthcare',
  'education',
  'government',
  'utilities',
  'other',
]

export const STATEMENT_CATEGORY_LABELS: Record<StatementCategory, string> = {
  loan: 'Loans',
  healthcare: 'Healthcare',
  education: 'Education',
  government: 'Government Services',
  utilities: 'Utilities',
  other: 'Other',
}

export const STATEMENT_CATEGORY_PARTY_LABELS: Record<StatementCategory, string> = {
  loan: 'Lender',
  healthcare: 'Provider',
  education: 'Institution',
  government: 'Agency/Service',
  utilities: 'Merchant',
  other: 'Merchant',
}

type DownloadedStatementIntelligenceExport = {
  blob: Blob
  filename: string | null
  contentType: string | null
}

type AnalyzeStatementIntelligenceInput = {
  mpesaFile: File
  accessCode: string
  cemesFile?: File | null
}

type StatementIntelligenceExportFormat = 'pdf' | 'xlsx'

function extractFilename(contentDisposition: unknown): string | null {
  const rawValue = String(contentDisposition || '').trim()
  if (!rawValue) {
    return null
  }

  const utf8Match = rawValue.match(/filename\*=UTF-8''([^;]+)/i)
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1])
    } catch {
      return utf8Match[1]
    }
  }

  const simpleMatch = rawValue.match(/filename="?([^";]+)"?/i)
  return simpleMatch?.[1] ? simpleMatch[1] : null
}

function normalizeText(value: unknown): string {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
}

function normalizeSearchKey(value: unknown): string {
  return normalizeText(value).toUpperCase()
}

function parseMoney(value: unknown): number {
  if (typeof value === 'number' && Number.isFinite(value)) {
    return value
  }

  const cleaned = String(value || '')
    .replace(/[, ]+/g, '')
    .replace(/[^\d.+-]/g, '')

  const parsed = Number(cleaned)
  return Number.isFinite(parsed) ? parsed : 0
}

function parseDateInput(value: string | null | undefined): number | null {
  const normalized = String(value || '').trim()
  if (!normalized) {
    return null
  }

  const parsed = new Date(`${normalized}T00:00:00.000Z`)
  return Number.isNaN(parsed.getTime()) ? null : parsed.getTime()
}

function parseTransactionTime(transaction: StatementIntelligenceTransaction): number {
  if (transaction.dateTimeIso) {
    const parsed = new Date(transaction.dateTimeIso)
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.getTime()
    }
  }

  const fallback = new Date(String(transaction.dateLabel || '').trim())
  return Number.isNaN(fallback.getTime()) ? 0 : fallback.getTime()
}

function formatConfidenceLabel(value: number): string {
  const clamped = Math.max(0, Math.min(100, Number(value || 0)))
  return `${clamped.toFixed(1).replace(/\.0$/, '')}%`
}

function formatBooleanLabel(value: boolean): string {
  return value ? 'Yes' : 'No'
}

function formatTransactionDate(transaction: StatementIntelligenceTransaction): string {
  return formatDisplayDate(transaction.dateTimeIso || transaction.dateLabel, transaction.dateLabel)
}

function formatTransactionDateTime(transaction: StatementIntelligenceTransaction): string {
  return formatDisplayDateTime(transaction.dateTimeIso || transaction.dateLabel, transaction.dateLabel)
}

function formatAmountLabel(value: number): string {
  return `KSh ${Number(value || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`
}

function roundCurrency(value: number): number {
  return Number(Number(value || 0).toFixed(2))
}

function sortTransactionsDescending(transactions: StatementIntelligenceTransaction[]): StatementIntelligenceTransaction[] {
  return [...transactions].sort((left, right) => {
    const rightTime = parseTransactionTime(right)
    const leftTime = parseTransactionTime(left)
    if (rightTime !== leftTime) {
      return rightTime - leftTime
    }
    if (right.amount !== left.amount) {
      return right.amount - left.amount
    }
    return String(right.id).localeCompare(String(left.id))
  })
}

function buildSearchTarget(transaction: StatementIntelligenceTransaction): string {
  return normalizeSearchKey([
    transaction.partyName,
    transaction.normalizedPartyName,
    transaction.description,
    transaction.reference,
    transaction.receiptNumber,
    transaction.rawText,
    transaction.cemesLoanRef,
    transaction.evidence.join(' '),
  ].filter(Boolean).join(' '))
}

export async function analyzeStatementIntelligence({
  mpesaFile,
  accessCode,
  cemesFile = null,
}: AnalyzeStatementIntelligenceInput): Promise<StatementIntelligenceAnalysis> {
  const form = new FormData()
  form.append('mpesaFile', mpesaFile)
  form.append('accessCode', accessCode)

  if (cemesFile) {
    form.append('cemesFile', cemesFile)
  }

  const { data } = await apiClient.post<StatementIntelligenceAnalysis>('/statement-intelligence/analyze', form, {
    headers: {
      'Content-Type': 'multipart/form-data',
    },
  })

  return data
}

export async function exportStatementIntelligence(
  payload: StatementIntelligenceExportPayload,
  format: StatementIntelligenceExportFormat,
): Promise<DownloadedStatementIntelligenceExport> {
  const response = await apiClient.post('/statement-intelligence/export', {
    format,
    payload,
  }, {
    responseType: 'blob',
  })

  return {
    blob: response.data as Blob,
    filename: extractFilename(response.headers?.['content-disposition']),
    contentType: String(response.headers?.['content-type'] || '') || null,
  }
}

export function filterStatementIntelligenceTransactions(
  transactions: StatementIntelligenceTransaction[],
  filters: StatementIntelligenceFilters,
): StatementIntelligenceTransaction[] {
  const categoryValues = filters.category === 'all'
    ? (filters.selectedCategories.length > 0 ? filters.selectedCategories : STATEMENT_CATEGORY_ORDER)
    : [filters.category]

  const merchantQuery = normalizeSearchKey(filters.merchant)
  const keywordQuery = normalizeSearchKey(filters.keyword)
  const minimumAmount = parseMoney(filters.minimumAmount)
  const maximumAmount = parseMoney(filters.maximumAmount)
  const minimumConfidence = parseMoney(filters.minimumConfidence)
  const fromTime = parseDateInput(filters.dateFrom)
  const toTime = parseDateInput(filters.dateTo)
  const selectedCategorySet = new Set<StatementCategory>(categoryValues)

  return sortTransactionsDescending(transactions.filter((transaction) => {
    if (!selectedCategorySet.has(transaction.category)) {
      return false
    }

    if (filters.arrearsOnly && !transaction.isDuringArrears) {
      return false
    }

    const transactionTime = parseTransactionTime(transaction)
    if (fromTime !== null && transactionTime && transactionTime < fromTime) {
      return false
    }
    if (toTime !== null && transactionTime && transactionTime > toTime + 86_399_999) {
      return false
    }

    const searchTarget = buildSearchTarget(transaction)
    if (merchantQuery && !searchTarget.includes(merchantQuery)) {
      return false
    }
    if (keywordQuery && !searchTarget.includes(keywordQuery)) {
      return false
    }

    if (minimumAmount > 0 && transaction.amount < minimumAmount) {
      return false
    }
    if (maximumAmount > 0 && transaction.amount > maximumAmount) {
      return false
    }
    if (minimumConfidence > 0 && transaction.confidence < minimumConfidence) {
      return false
    }

    return true
  }))
}

export function buildCategorySummaries(transactions: StatementIntelligenceTransaction[]): StatementCategorySummary[] {
  const buckets = new Map<StatementCategory, {
    totalAmount: number
    transactionCount: number
    confidenceTotal: number
    uniqueParties: Set<string>
  }>()

  for (const category of STATEMENT_CATEGORY_ORDER) {
    buckets.set(category, {
      totalAmount: 0,
      transactionCount: 0,
      confidenceTotal: 0,
      uniqueParties: new Set<string>(),
    })
  }

  for (const transaction of transactions) {
    if (transaction.direction !== 'outflow') {
      continue
    }

    const bucket = buckets.get(transaction.category)
    if (!bucket) {
      continue
    }

    bucket.totalAmount += transaction.amount
    bucket.transactionCount += 1
    bucket.confidenceTotal += transaction.confidence
    if (transaction.partyName) {
      bucket.uniqueParties.add(transaction.partyName)
    }
  }

  return STATEMENT_CATEGORY_ORDER.map((category) => {
    const bucket = buckets.get(category)!
    return {
      category,
      label: STATEMENT_CATEGORY_LABELS[category],
      transactionCount: bucket.transactionCount,
      totalAmount: roundCurrency(bucket.totalAmount),
      averageConfidence: bucket.transactionCount > 0
        ? Number((bucket.confidenceTotal / bucket.transactionCount).toFixed(1))
        : 0,
      uniqueParties: bucket.uniqueParties.size,
    }
  })
}

export function buildLenderSummaries(transactions: StatementIntelligenceTransaction[]): StatementLenderSummary[] {
  const buckets = new Map<string, {
    lender: string
    normalizedLender: string
    transactionCount: number
    totalAmount: number
    confidenceTotal: number
  }>()

  for (const transaction of transactions) {
    if (transaction.category !== 'loan' || transaction.direction !== 'outflow' || transaction.kind === 'disbursement') {
      continue
    }

    const normalizedLender = normalizeSearchKey(transaction.partyName || transaction.normalizedPartyName || 'Unknown lender')
    const lender = normalizeText(transaction.partyName || transaction.normalizedPartyName || 'Unknown lender')
    const bucket = buckets.get(normalizedLender) || {
      lender,
      normalizedLender,
      transactionCount: 0,
      totalAmount: 0,
      confidenceTotal: 0,
    }

    bucket.transactionCount += 1
    bucket.totalAmount += transaction.amount
    bucket.confidenceTotal += transaction.confidence
    buckets.set(normalizedLender, bucket)
  }

  return Array.from(buckets.values())
    .map((bucket) => ({
      lender: bucket.lender,
      normalizedLender: bucket.normalizedLender,
      transactionCount: bucket.transactionCount,
      totalAmount: roundCurrency(bucket.totalAmount),
      averageConfidence: bucket.transactionCount > 0
        ? Number((bucket.confidenceTotal / bucket.transactionCount).toFixed(1))
        : 0,
    }))
    .sort((left, right) => right.totalAmount - left.totalAmount || right.transactionCount - left.transactionCount || left.lender.localeCompare(right.lender))
}

export function groupTransactionsByCategory(
  transactions: StatementIntelligenceTransaction[],
): Record<StatementCategory, StatementIntelligenceTransaction[]> {
  const grouped: Record<StatementCategory, StatementIntelligenceTransaction[]> = {
    loan: [],
    healthcare: [],
    education: [],
    government: [],
    utilities: [],
    other: [],
  }

  for (const transaction of transactions) {
    grouped[transaction.category].push(transaction)
  }

  for (const category of STATEMENT_CATEGORY_ORDER) {
    grouped[category] = sortTransactionsDescending(grouped[category])
  }

  return grouped
}

export function buildStatementIntelligenceFiltersSummary(filters: StatementIntelligenceFilters): Record<string, unknown> {
  return {
    'Date from': filters.dateFrom || 'Any',
    'Date to': filters.dateTo || 'Any',
    'Category': filters.category === 'all'
      ? 'All categories'
      : STATEMENT_CATEGORY_LABELS[filters.category],
    'Merchant / lender': filters.merchant || 'Any',
    'Keyword': filters.keyword || 'Any',
    'Minimum amount': filters.minimumAmount ? formatAmountLabel(parseMoney(filters.minimumAmount)) : 'Any',
    'Maximum amount': filters.maximumAmount ? formatAmountLabel(parseMoney(filters.maximumAmount)) : 'Any',
    'Minimum confidence': filters.minimumConfidence ? formatConfidenceLabel(parseMoney(filters.minimumConfidence)) : 'Any',
    'Arrears only': formatBooleanLabel(filters.arrearsOnly),
  }
}

function buildAllTransactionRows(transactions: StatementIntelligenceTransaction[]): Array<Record<string, unknown>> {
  return transactions.map((transaction) => ({
    Date: formatTransactionDateTime(transaction),
    Category: STATEMENT_CATEGORY_LABELS[transaction.category],
    Direction: transaction.direction,
    Party: transaction.partyName || transaction.normalizedPartyName || '-',
    Amount: transaction.amount,
    Reference: transaction.reference || transaction.receiptNumber || '',
    Description: transaction.description,
    Confidence: formatConfidenceLabel(transaction.confidence),
    'During arrears': formatBooleanLabel(transaction.isDuringArrears),
    Source: transaction.statementSource,
  }))
}

function buildCategoryRows(
  transactions: StatementIntelligenceTransaction[],
  category: StatementCategory,
): Array<Record<string, unknown>> {
  return transactions
    .filter((transaction) => transaction.category === category)
    .map((transaction) => {
      const row: Record<string, unknown> = {
        Date: formatTransactionDate(transaction),
        [STATEMENT_CATEGORY_PARTY_LABELS[category]]: transaction.partyName || transaction.normalizedPartyName || '-',
        Amount: transaction.amount,
        Reference: transaction.reference || transaction.receiptNumber || '',
        Description: transaction.description,
        Confidence: formatConfidenceLabel(transaction.confidence),
      }

      if (category === 'loan') {
        row['During arrears'] = formatBooleanLabel(transaction.isDuringArrears)
      }

      return row
    })
}

function buildLoanArrearsRows(transactions: StatementIntelligenceTransaction[]): Array<Record<string, unknown>> {
  return transactions
    .filter((transaction) => transaction.category === 'loan' && transaction.direction === 'outflow' && transaction.isDuringArrears)
    .map((transaction) => ({
      Date: formatTransactionDate(transaction),
      Lender: transaction.partyName || transaction.normalizedPartyName || '-',
      Amount: transaction.amount,
      Reference: transaction.reference || transaction.receiptNumber || '',
      Description: transaction.description,
      Confidence: formatConfidenceLabel(transaction.confidence),
      'CEMES loan ref': transaction.cemesLoanRef || '',
    }))
}

export function buildStatementIntelligenceExportPayload({
  analysis,
  filters,
  transactions,
  paymentTransactions,
}: {
  analysis: StatementIntelligenceAnalysis
  filters: StatementIntelligenceFilters
  transactions: StatementIntelligenceTransaction[]
  paymentTransactions: StatementIntelligenceTransaction[]
}): StatementIntelligenceExportPayload {
  const categorySummaries = buildCategorySummaries(paymentTransactions)
  const lenderSummaries = buildLenderSummaries(paymentTransactions)
  const allTransactionRows = buildAllTransactionRows(transactions)
  const paymentRows = buildAllTransactionRows(paymentTransactions)
  const sections: StatementIntelligenceExportSection[] = [
    {
      sheetName: 'Overview',
      title: 'Overview',
      headers: ['Metric', 'Value'],
      rows: [
        { Metric: 'Generated at', Value: analysis.generatedAt },
        { Metric: 'Customer name', Value: analysis.source.mpesa.customerName || '' },
        { Metric: 'Mobile number', Value: analysis.source.mpesa.mobileNumber || '' },
        { Metric: 'M-Pesa file', Value: analysis.source.mpesa.fileName || '' },
        { Metric: 'CEMES file', Value: analysis.source.cemes?.fileName || 'None uploaded' },
        { Metric: 'Statement period from', Value: analysis.source.mpesa.statementPeriod.from || '' },
        { Metric: 'Statement period to', Value: analysis.source.mpesa.statementPeriod.to || '' },
        { Metric: 'Total outgoing', Value: analysis.totals.totalOutgoing },
        { Metric: 'Total incoming', Value: analysis.totals.totalIncoming },
        { Metric: 'Classified amount', Value: analysis.totals.classifiedAmount },
        { Metric: 'Average confidence', Value: formatConfidenceLabel(analysis.totals.averageConfidence) },
        { Metric: 'Payments exported', Value: paymentTransactions.length },
        { Metric: 'All transactions exported', Value: transactions.length },
        { Metric: 'Loan payments during arrears', Value: analysis.arrears?.transactionCount || 0 },
        { Metric: 'Arrears total during CEMES windows', Value: analysis.arrears?.grandTotal || 0 },
      ],
    },
    {
      sheetName: 'Category Summary',
      title: 'Category Summary',
      headers: ['Category', 'Transactions', 'Total Amount', 'Average Confidence', 'Unique Parties'],
      rows: categorySummaries.map((summary) => ({
        Category: summary.label,
        Transactions: summary.transactionCount,
        'Total Amount': summary.totalAmount,
        'Average Confidence': formatConfidenceLabel(summary.averageConfidence),
        'Unique Parties': summary.uniqueParties,
      })),
    },
    {
      sheetName: 'Lender Summary',
      title: 'Lender Summary',
      headers: ['Lender', 'Transactions', 'Total Amount', 'Average Confidence'],
      rows: lenderSummaries.map((summary) => ({
        Lender: summary.lender,
        Transactions: summary.transactionCount,
        'Total Amount': summary.totalAmount,
        'Average Confidence': formatConfidenceLabel(summary.averageConfidence),
      })),
    },
    {
      sheetName: 'All Transactions',
      title: 'All Transactions',
      headers: ['Date', 'Category', 'Direction', 'Party', 'Amount', 'Reference', 'Description', 'Confidence', 'During arrears', 'Source'],
      rows: allTransactionRows,
    },
    {
      sheetName: 'Payments',
      title: 'Payments',
      headers: ['Date', 'Category', 'Party', 'Amount', 'Reference', 'Description', 'Confidence', 'During arrears'],
      rows: paymentRows.map((row) => ({
        Date: row.Date,
        Category: row.Category,
        Party: row.Party,
        Amount: row.Amount,
        Reference: row.Reference,
        Description: row.Description,
        Confidence: row.Confidence,
        'During arrears': row['During arrears'],
      })),
    },
  ]

  for (const category of STATEMENT_CATEGORY_ORDER) {
    sections.push({
      sheetName: STATEMENT_CATEGORY_LABELS[category],
      title: `${STATEMENT_CATEGORY_LABELS[category]} Payments`,
      headers: category === 'loan'
        ? ['Date', 'Lender', 'Amount', 'Reference', 'Description', 'Confidence', 'During arrears']
        : ['Date', STATEMENT_CATEGORY_PARTY_LABELS[category], 'Amount', 'Reference', 'Description', 'Confidence'],
      rows: buildCategoryRows(paymentTransactions, category),
    })
  }

  if (analysis.arrears) {
    sections.push({
      sheetName: 'Arrears',
      title: 'CEMES Arrears Cross-Analysis',
      headers: ['Date', 'Lender', 'Amount', 'Reference', 'Description', 'Confidence', 'CEMES loan ref'],
      rows: buildLoanArrearsRows(paymentTransactions),
    })
    sections.push({
      sheetName: 'Arrears windows',
      title: 'CEMES Arrears Windows',
      headers: ['Loan ref', 'Loan ID', 'Product', 'Borrow date', 'Clear date', 'Principal', 'Interest', 'Installment amount', 'Loan balance', 'Arrears', 'Status'],
      rows: analysis.arrears.windows.map((window) => ({
        'Loan ref': window.loanRef || '',
        'Loan ID': window.loanId || '',
        Product: window.product || '',
        'Borrow date': window.borrowDateIso ? formatDisplayDate(window.borrowDateIso) : '',
        'Clear date': window.clearDateIso ? formatDisplayDate(window.clearDateIso) : '',
        Principal: window.principal,
        Interest: window.interest,
        'Installment amount': window.installmentAmount,
        'Loan balance': window.loanBalance,
        Arrears: window.arrears,
        Status: window.status || '',
      })),
    })
  }

  sections.push({
    sheetName: 'Filters',
    title: 'Filters',
    headers: ['Filter', 'Value'],
    rows: Object.entries(buildStatementIntelligenceFiltersSummary(filters)).map(([key, value]) => ({
      Filter: key,
      Value: value,
    })),
  })

  const customerName = normalizeText(analysis.source.mpesa.customerName || '')
  const statementLabel = customerName ? `${customerName} - Transaction Intelligence` : 'M-Pesa Transaction Intelligence'

  return {
    title: statementLabel,
    generatedAt: analysis.generatedAt,
    filters: buildStatementIntelligenceFiltersSummary(filters),
    sections,
  }
}

export type {
  DownloadedStatementIntelligenceExport,
  AnalyzeStatementIntelligenceInput,
  StatementIntelligenceExportFormat,
}
