import { useEffect } from 'react'
import { useToastStore } from '../../store/toastStore'
import styles from './ToastViewport.module.css'

// Success and info messages fade after a few seconds. Errors stay until the user closes
// them, so a refusal such as "this period is closed" can actually be read and acted on.
const AUTO_DISMISS_MS: Record<string, number | null> = {
  success: 4000,
  info: 6000,
  error: null,
}

export function ToastViewport() {
  const toasts = useToastStore((state) => state.toasts)
  const removeToast = useToastStore((state) => state.removeToast)

  useEffect(() => {
    if (toasts.length === 0) {
      return
    }

    const timers = toasts
      .map((toast) => {
        const delay = AUTO_DISMISS_MS[toast.type] ?? null
        return delay == null ? null : window.setTimeout(() => removeToast(toast.id), delay)
      })
      .filter((timer): timer is number => timer != null)


    return () => {
      timers.forEach((timer) => window.clearTimeout(timer))
    }
  }, [toasts, removeToast])

  if (toasts.length === 0) {
    return null
  }

  return (
    <div className={styles.viewport} aria-live="polite" aria-relevant="additions">
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={`${styles.toast} ${styles[toast.type]}`}
          role={toast.type === 'error' ? 'alert' : 'status'}
        >
          <span>{toast.message}</span>
          <button
            className={styles.close}
            type="button"
            aria-label="Dismiss message"
            onClick={() => removeToast(toast.id)}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  )
}
