/** HQ / franchise ownership labels (2026-12-13). */
export function ownershipLabel(type: string | null | undefined): string {
  if (type === 'hq') return 'HQ Branch'
  if (type === 'franchise') return 'Franchise Branch'
  return 'Unclassified'
}

export function ownershipShortLabel(type: string | null | undefined): string {
  if (type === 'hq') return 'HQ'
  if (type === 'franchise') return 'Franchise'
  return 'Unclassified'
}

/** Plain-text branch label with its ownership, for <option> elements that cannot hold badges. */
export function branchOptionLabel(entry: {
  name: string
  code?: string | null
  scopeType?: string | null
  ownershipType?: string | null
  organizationName?: string | null
}, { withCode = false }: { withCode?: boolean } = {}): string {
  const base = withCode && entry.code ? `${entry.code} - ${entry.name}` : entry.name
  if (String(entry.scopeType || '').toLowerCase() !== 'branch' || !entry.ownershipType) return base
  if (entry.ownershipType === 'franchise') {
    return `${base} · Franchise${entry.organizationName ? ` (${entry.organizationName})` : ''}`
  }
  return `${base} · ${ownershipShortLabel(entry.ownershipType)}`
}
