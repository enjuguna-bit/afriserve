import { apiClient } from './apiClient'
import type {
  CollectionAction,
  CollectionOverdueRow,
  CollectionsSummary,
  RecoveryOfficer,
  AssignRecoveryOfficerPayload,
  CreateCollectionActionPayload,
  PagedResponse,
} from '../types/collection'

export async function getCollectionsSummary(params: Record<string, unknown> = {}): Promise<CollectionsSummary> {
  const { data } = await apiClient.get<CollectionsSummary>('/reports/collections-summary', { params })
  return data
}

export async function listOverdueCollections(params: Record<string, unknown> = {}): Promise<PagedResponse<CollectionOverdueRow>> {
  const normalizedParams = { limit: 50, offset: 0, ...params }
  const { data } = await apiClient.get<PagedResponse<CollectionOverdueRow>>('/collections/overdue', { params: normalizedParams })
  return data
}

export async function listCollectionActions(params: Record<string, unknown> = {}): Promise<PagedResponse<CollectionAction>> {
  const normalizedParams = { limit: 50, offset: 0, ...params }
  const { data } = await apiClient.get<PagedResponse<CollectionAction>>('/collections/actions', { params: normalizedParams })
  return data
}

export async function createCollectionAction(payload: CreateCollectionActionPayload): Promise<CollectionAction> {
  const { data } = await apiClient.post<CollectionAction>('/collections/actions', payload)
  return data
}

export async function listRecoveryOfficers(): Promise<RecoveryOfficer[]> {
  const { data } = await apiClient.get<{ data: RecoveryOfficer[] }>('/collections/recovery-officers')
  return data.data
}

export async function assignRecoveryOfficer(loanId: number, payload: AssignRecoveryOfficerPayload): Promise<void> {
  await apiClient.patch(`/collections/loans/${loanId}/recovery-officer`, payload)
}

