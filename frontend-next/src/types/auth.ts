export type AuthUser = {
  id: number
  full_name: string
  email: string
  role: string
  roles?: string[]
  authorization_roles?: string[]
  permissions?: string[]
  branch_id: number | null
  primary_region_id: number | null
  scope?: {
    branchId: number | null
    primaryRegionId: number | null
  }
  is_active?: number
  branch_name?: string | null
  region_name?: string | null
  role_description?: string | null
  role_label?: string | null
  assigned_branch_ids?: number[]
  created_at?: string
}

export type LoginRequest = {
  email: string
  password: string
  tenantId?: string
}

export type LoginResponse = {
  token: string
  refreshToken?: string
  tenantId?: string
  user: AuthUser
}
