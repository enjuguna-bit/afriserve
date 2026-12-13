import styles from './OwnershipBadge.module.css'
import { ownershipLabel, ownershipShortLabel } from '../../utils/ownership'

/** HQ / Franchise / Unclassified marker shown wherever a branch appears (2026-12-13). */

export function OwnershipBadge({
  type,
  organizationName,
  short = false,
}: {
  type: string | null | undefined
  organizationName?: string | null
  short?: boolean
}) {
  const variant = type === 'hq' ? styles.hq : type === 'franchise' ? styles.franchise : styles.unclassified
  const label = short ? ownershipShortLabel(type) : ownershipLabel(type)
  const title = type === 'franchise' && organizationName
    ? `${ownershipLabel(type)} · ${organizationName}`
    : type === 'unclassified' || !type
      ? 'Ownership not yet confirmed by an administrator'
      : ownershipLabel(type)
  return (
    <span className={`${styles.badge} ${variant}`} title={title}>
      {label}
      {!short && type === 'franchise' && organizationName ? <span className={styles.org}>{organizationName}</span> : null}
    </span>
  )
}

