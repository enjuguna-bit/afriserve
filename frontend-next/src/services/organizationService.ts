import { apiClient } from './apiClient'
import type { OrganizationRecord, OwnershipReviewRow } from '../types/branch'

/** HQ / franchise organizations and branch ownership (2026-12-13). */
export async function listOrganizations(): Promise<{ organizations: OrganizationRecord[]; unclassifiedBranchCount: number | null }> {
  const { data } = await apiClient.get('/organizations')
  return data
}

export async function createOrganization(payload: { name: string; code: string; investorName?: string; contactPhone?: string; contactEmail?: string }) {
  const { data } = await apiClient.post('/organizations', payload)
  return data as OrganizationRecord
}

export async function updateOrganization(organizationId: number, payload: Record<string, unknown>) {
  const { data } = await apiClient.patch(`/organizations/${organizationId}`, payload)
  return data as OrganizationRecord
}

export async function getOwnershipReview(): Promise<{ branches: OwnershipReviewRow[] }> {
  const { data } = await apiClient.get('/organizations/ownership-review')
  return data
}

/** Creates a branch owned by the given organization (franchise workflow). */
export async function createOrganizationBranch(organizationId: number, payload: Record<string, unknown>) {
  const { data } = await apiClient.post(`/organizations/${organizationId}/branches`, payload)
  return data
}

export async function changeBranchOwnership(branchId: number, payload: { organizationId: number; reason: string }) {
  const { data } = await apiClient.post(`/branches/${branchId}/ownership`, payload)
  return data
}

export async function linkUserOrganization(userId: number, payload: { organizationId: number | null; reason?: string }) {
  const { data } = await apiClient.put(`/users/${userId}/organization`, payload)
  return data
}
