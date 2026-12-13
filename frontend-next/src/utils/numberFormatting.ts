/**
 * One number format for the whole app (2026-12-13 redesign): amounts always
 * carry two decimals and thousands separators, money is prefixed "Ksh",
 * percentages carry one or two decimals and a % sign. Formatting only:
 * values are never rounded before they are stored or calculated.
 */
const amountFormatter = new Intl.NumberFormat('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const countFormatter = new Intl.NumberFormat('en-KE', { maximumFractionDigits: 0 })

function toFinite(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = typeof value === 'number' ? value : Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

/** 1,234.56 — no currency prefix (table cells under a "Ksh" header). */
export function formatAmount(value: unknown, fallback = '—'): string {
  const parsed = toFinite(value)
  return parsed === null ? fallback : amountFormatter.format(parsed)
}

/** Ksh 1,234.56 */
export function formatMoney(value: unknown, fallback = '—'): string {
  const parsed = toFinite(value)
  return parsed === null ? fallback : `Ksh ${amountFormatter.format(parsed)}`
}

/** Ksh 16.3k / Ksh 1.2M for tight tiles; exact figure belongs in a tooltip. */
export function formatMoneyCompact(value: unknown, fallback = '—'): string {
  const parsed = toFinite(value)
  if (parsed === null) return fallback
  const abs = Math.abs(parsed)
  if (abs >= 1_000_000) return `Ksh ${(parsed / 1_000_000).toFixed(abs >= 10_000_000 ? 1 : 2)}M`
  if (abs >= 10_000) return `Ksh ${(parsed / 1_000).toFixed(1)}k`
  return `Ksh ${amountFormatter.format(parsed)}`
}

/** 56.54% — value already in percent units. */
export function formatPercent(value: unknown, digits = 2, fallback = '—'): string {
  const parsed = toFinite(value)
  return parsed === null ? fallback : `${parsed.toFixed(digits)}%`
}

/** 1,204 */
export function formatCount(value: unknown, fallback = '—'): string {
  const parsed = toFinite(value)
  return parsed === null ? fallback : countFormatter.format(parsed)
}
