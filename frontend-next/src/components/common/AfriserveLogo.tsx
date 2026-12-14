import styles from './AfriserveLogo.module.css'

type AfriserveLogoProps = {
  alt?: string
  className?: string
  /** Text colour of the wordmark: light on navy panels, dark on white. */
  tone?: 'light' | 'dark'
  /** Small line under the wordmark, e.g. "Staff portal". */
  caption?: string
}

/** The Afriserve monogram tile (same mark as the Android apps) with the wordmark. */
export function AfriserveLogo({ alt = 'Afriserve', className, tone = 'light', caption }: AfriserveLogoProps) {
  return (
    <span className={`${styles.logo} ${tone === 'dark' ? styles.dark : ''} ${className || ''}`.trim()} role="img" aria-label={alt}>
      <img src="/afriserve-app-mark.svg" alt="" className={styles.mark} />
      <span className={styles.words}>
        <span className={styles.wordmark}>Afriserve</span>
        {caption ? <span className={styles.caption}>{caption}</span> : null}
      </span>
    </span>
  )
}
