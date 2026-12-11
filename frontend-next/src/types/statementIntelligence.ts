export type StatementCategory = 'loan' | 'healthcare' | 'education' | 'government' | 'utilities' | 'other'
export type StatementDirection = 'inflow' | 'outflow' | 'neutral'
export type StatementKind = 'repayment' | 'disbursement' | 'payment' | 'fee' | 'charge' | 'transfer' | 'deposit' | 'refund' | 'other'

export type StatementIntelligenceTransaction = {
  id: string
  pageNumber: number
  dateTimeIso: string | null
  dateLabel: string
  receiptNumber: string | null
  reference: string | null
  rawText: string
  description: string
  partyName: string
  normalizedPartyName: string
  category: StatementCategory
  kind: StatementKind
  direction: StatementDirection
  amount: number
  confidence: number
  evidence: string[]
  statementSource: 'mpesa' | 'cemes'
  isDuringArrears: boolean
  cemesLoanRef: string | null
}

export type StatementCategorySummary = {
  category: StatementCategory
  label: string
  transactionCount: number
  totalAmount: number
  averageConfidence: number
  uniqueParties: number
}

export type StatementLenderSummary = {
  lender: string
  normalizedLender: string
  transactionCount: number
  totalAmount: number
  averageConfidence: number
}

export type StatementArrearsWindow = {
  id: string
  loanRef: string | null
  loanId: string | null
  product: string | null
  startDateIso: string | null
  endDateIso: string | null
  borrowDateIso: string | null
  clearDateIso: string | null
  principal: number
  interest: number
  installmentAmount: number
  loanBalance: number
  arrears: number
  status: string | null
}

export type StatementMpesaSource = {
  fileName: string | null
  customerName: string | null
  mobileNumber: string | null
  emailAddress: string | null
  statementPeriod: {
    from: string | null
    to: string | null
  }
  requestDate: string | null
  totalLines: number
}

export type StatementCemesLoanSummary = {
  loanRef: string | null
  product: string | null
  borrowDateIso: string | null
  clearDateIso: string | null
  principal: number
  interest: number
  installmentAmount: number
  loanBalance: number
  arrears: number
  status: string | null
}

export type StatementCemesSource = {
  fileName: string | null
  customerName: string | null
  accountNumber: string | null
  currentLoan: StatementCemesLoanSummary | null
  loanSummaries: StatementCemesLoanSummary[]
  statementRows: number
}

export type StatementIntelligenceAnalysis = {
  generatedAt: string
  source: {
    mpesa: StatementMpesaSource
    cemes: StatementCemesSource | null
  }
  transactions: StatementIntelligenceTransaction[]
  categorySummaries: StatementCategorySummary[]
  lenderSummaries: StatementLenderSummary[]
  arrears: {
    available: boolean
    grandTotal: number
    transactionCount: number
    windows: StatementArrearsWindow[]
    transactions: StatementIntelligenceTransaction[]
    lenderSummaries: StatementLenderSummary[]
  } | null
  totals: {
    totalIncoming: number
    totalOutgoing: number
    classifiedAmount: number
    averageConfidence: number
  }
}

export type StatementIntelligenceExportSection = {
  sheetName: string
  title: string
  headers: string[]
  rows: Array<Record<string, unknown>>
}

export type StatementIntelligenceExportPayload = {
  title: string
  generatedAt: string
  filters: Record<string, unknown>
  sections: StatementIntelligenceExportSection[]
}

export type StatementIntelligenceFilters = {
  dateFrom: string
  dateTo: string
  category: StatementCategory | 'all'
  selectedCategories: StatementCategory[]
  merchant: string
  keyword: string
  minimumAmount: string
  maximumAmount: string
  minimumConfidence: string
  arrearsOnly: boolean
}

