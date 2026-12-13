export type RegionRecord = {
  id: number
  name: string
  code?: string | null
  is_active?: number
}

export type BranchRecord = {
  id: number
  name: string
  code: string | null
  location_address: string
  county: string
  town: string
  contact_phone: string | null
  contact_email: string | null
  region_id: number
  region_name?: string | null
  region_code?: string | null
  is_active: number
  created_at?: string
  updated_at?: string
  /** HQ / franchise ownership (2026-12-13). */
  organization_id?: number | null
  organization_name?: string | null
  organization_code?: string | null
  ownership_type?: OwnershipType
  ownership_source?: string | null
}

export type OwnershipType = 'hq' | 'franchise' | 'unclassified'

export type OrganizationRecord = {
  id: number
  org_type: 'hq' | 'franchise'
  name: string
  code: string
  investor_name?: string | null
  contact_phone?: string | null
  contact_email?: string | null
  is_active: number
  branch_count?: number
  active_branch_count?: number
  linked_user_count?: number
}

export type OwnershipReviewRow = {
  branch_id: number
  branch_name: string
  branch_code: string | null
  is_active: number
  region_name: string | null
  loan_count: number
  client_count: number
  assigned_investor_count: number
  assigned_partner_count: number
  investor_capital_count: number
}

export type BranchesPagedResponse = {
  data: BranchRecord[]
  paging: {
    total: number
    limit: number
    offset: number
  }
  sort: {
    sortBy: string
    sortOrder: string
  }
}

export type HierarchyTreeResponse = {
  headquarters: Record<string, unknown> | null
  regions: Array<RegionRecord & { branch_count?: number; branches: BranchRecord[] }>
}

export type BranchPerformanceRow = {
  branch_id: number
  branch_name: string
  branch_code: string | null
  region_id: number
  region_name: string
  total_clients: number
  total_loans: number
  active_loans: number
  repaid_total: number
  outstanding_balance: number
}

export type HierarchyPerformanceResponse = {
  scope: Record<string, unknown>
  summary: {
    total_loans: number
    total_clients: number
    active_loans: number
    repaid_total: number
    outstanding_balance: number
  }
  branchPerformance: BranchPerformanceRow[]
  roPerformance: Array<Record<string, unknown>>
}
