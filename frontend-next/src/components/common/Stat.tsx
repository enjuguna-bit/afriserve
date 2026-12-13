import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'

export type StatTone = 'good' | 'warn' | 'bad' | 'info'
export type StatSize = 'hero' | 'xl' | 'lg' | 'md' | 'sm'

type StatProps = {
  label: ReactNode
  value: ReactNode
  caption?: ReactNode
  tone?: StatTone | null
  size?: StatSize
  /** Render as a bordered tile (KPI card). */
  tile?: boolean
  /** Make the whole tile a link to the detail view. */
  to?: string
  title?: string
  className?: string
}

/**
 * A figure with its label: the value is the visual anchor, the label and
 * caption are small and muted (see the .stat classes in index.css).
 */
export function Stat({ label, value, caption, tone, size = 'lg', tile = false, to, title, className }: StatProps) {
  const classes = ['stat', `stat--${size}`, tone ? `stat--${tone}` : '', tile ? 'stat-tile' : '', className || '']
    .filter(Boolean)
    .join(' ')
  const body = (
    <>
      <span className="stat__label">{label}</span>
      <strong className="stat__value">{value}</strong>
      {caption ? <span className="stat__caption">{caption}</span> : null}
    </>
  )
  if (to) {
    return (
      <Link to={to} className={`${classes} stat--link`} title={title}>
        {body}
      </Link>
    )
  }
  return (
    <div className={classes} title={title}>
      {body}
    </div>
  )
}
