import type { QueryClient } from '@tanstack/react-query'
import { getClientById, getClientOnboardingStatus, listClients } from './clientService'
import { getLoanSchedule, getLoanStatement, listLoans } from './loanService'
import { queryKeys } from './queryKeys'
import { queryPolicies } from './queryPolicies'
import { listLoanProducts } from './riskService'

export function prefetchClientWorkspace(queryClient: QueryClient, clientId: number) {
  if (!Number.isInteger(clientId) || clientId <= 0) {
    return Promise.resolve()
  }

  return Promise.all([
    queryClient.prefetchQuery({
      queryKey: queryKeys.clients.detail(clientId),
      queryFn: () => getClientById(clientId),
      staleTime: queryPolicies.detail.staleTime,
    }),
    queryClient.prefetchQuery({
      queryKey: queryKeys.clients.onboardingStatus(clientId),
      queryFn: () => getClientOnboardingStatus(clientId),
      staleTime: queryPolicies.detail.staleTime,
    }),
  ]).then(() => undefined)
}

export function prefetchLoanWorkspace(queryClient: QueryClient, loanId: number) {
  if (!Number.isInteger(loanId) || loanId <= 0) {
    return Promise.resolve()
  }

  return Promise.all([
    queryClient.prefetchQuery({
      queryKey: queryKeys.loans.statement(loanId),
      queryFn: () => getLoanStatement(loanId),
      staleTime: queryPolicies.detail.staleTime,
    }),
    queryClient.prefetchQuery({
      queryKey: queryKeys.loans.schedule(loanId),
      queryFn: () => getLoanSchedule(loanId),
      staleTime: queryPolicies.detail.staleTime,
    }),
  ]).then(() => undefined)
}

export function prefetchWorkspaceWarmup(queryClient: QueryClient, assignedRoles: readonly string[] = []) {
  const normalizedRoles = new Set(
    assignedRoles.map((role) => String(role || '').trim().toLowerCase()).filter(Boolean),
  )
  const canReadLoanProducts = ['admin', 'operations_manager', 'branch_manager', 'area_manager', 'loan_officer']
    .some((role) => normalizedRoles.has(role))
  const canReadClients = ['admin', 'ceo', 'finance', 'operations_manager', 'branch_manager', 'it', 'area_manager', 'loan_officer']
    .some((role) => normalizedRoles.has(role))
  const canReadLoans = ['admin', 'ceo', 'finance', 'operations_manager', 'branch_manager', 'it', 'area_manager', 'loan_officer', 'cashier']
    .some((role) => normalizedRoles.has(role))
  const initialClientListQuery = {
    limit: 50,
    offset: 0,
    sortBy: 'id' as const,
    sortOrder: 'desc' as const,
  }
  const initialLoanListQuery = {
    limit: 50,
    offset: 0,
    sortBy: 'id',
    sortOrder: 'desc',
  }

  const warmupQueries: Promise<unknown>[] = []

  if (canReadLoanProducts) {
    warmupQueries.push(queryClient.prefetchQuery({
      queryKey: ['loan-origination', 'loan-products'],
      queryFn: () => listLoanProducts(),
      staleTime: queryPolicies.list.staleTime,
    }))
  }

  if (canReadClients) {
    warmupQueries.push(queryClient.prefetchQuery({
      queryKey: queryKeys.clients.list(initialClientListQuery),
      queryFn: () => listClients(initialClientListQuery),
      staleTime: queryPolicies.list.staleTime,
    }))
  }

  if (canReadLoans) {
    warmupQueries.push(queryClient.prefetchQuery({
      queryKey: queryKeys.loans.list(initialLoanListQuery),
      queryFn: () => listLoans(initialLoanListQuery),
      staleTime: queryPolicies.list.staleTime,
    }))
  }

  return Promise.all(warmupQueries).then(() => undefined)
}
