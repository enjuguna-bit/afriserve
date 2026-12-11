import type { ReactNode } from 'react'
import { useLocation } from 'react-router-dom'
import { useAuthStore } from '../../../store/authStore'
import { getMenuPermissionRequirements } from '../../../app/navigation'

function AccessDenied() {
  return (
    <section role="alert" style={{ padding: '32px', color: 'var(--text-muted)', textAlign: 'center' }}>
      <h2 style={{ color: 'var(--text)', marginTop: 0 }}>Access restricted</h2>
      <p>You do not have permission to open this page.</p>
    </section>
  )
}

export function RequirePermission({ children }: { children: ReactNode }) {
  const location = useLocation()
  const user = useAuthStore((state) => state.user)
  const required = getMenuPermissionRequirements(location.pathname)

  if (required && Array.isArray(user?.permissions)) {
    const permissionSet = new Set(user.permissions.map((permission) => String(permission || '').trim()))
    if (!required.some((permission) => permissionSet.has(permission))) return <AccessDenied />
  }

  return <>{children}</>
}
