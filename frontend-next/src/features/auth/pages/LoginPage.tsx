import { zodResolver } from '@hookform/resolvers/zod'
import { useMutation } from '@tanstack/react-query'
import axios from 'axios'
import { useForm } from 'react-hook-form'
import { z } from 'zod'
import { useLocation, useNavigate } from 'react-router-dom'
import { AfriserveLogo } from '../../../components/common/AfriserveLogo'
import { useAuthStore } from '../../../store/authStore'
import { login } from '../../../services/authService'
import { useToastStore } from '../../../store/toastStore'
import styles from './LoginPage.module.css'

const loginSchema = z.object({
  email: z.email('Enter a valid email'),
  password: z.string().min(8, 'Password must be at least 8 characters'),
  tenantId: z.string().regex(/^[a-zA-Z0-9_-]{0,64}$/, 'Organization ID can contain letters, numbers, _ and -'),
})

type LoginInput = z.infer<typeof loginSchema>

export function LoginPage() {
  const navigate    = useNavigate()
  const location    = useLocation()
  const setSession  = useAuthStore((state) => state.setSession)
  const pushToast   = useToastStore((state) => state.pushToast)
  const fromPath    = (location.state as { from?: { pathname?: string } } | null)
    ?.from?.pathname || '/dashboard'
  const initialTenantId = new URLSearchParams(location.search).get('tenantId')
    || new URLSearchParams(location.search).get('tenant')
    || ''

  const loginMutation = useMutation({
    mutationFn: login,
    onSuccess: (response) => {
      setSession(response.token, response.user, response.refreshToken)
      pushToast({ type: 'success', message: 'Signed in successfully.' })
      navigate(fromPath, { replace: true })
    },
    onError: () => {
      pushToast({ type: 'error', message: 'Invalid credentials. Try again.' })
    },
  })

  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<LoginInput>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '', tenantId: initialTenantId },
  })

  const onSubmit = (data: LoginInput) => loginMutation.mutate(data)

  const apiErrorMessage =
    loginMutation.error instanceof axios.AxiosError
      ? (loginMutation.error.response?.data as { message?: string } | undefined)
          ?.message || 'Login failed. Please try again.'
      : loginMutation.error
        ? 'Login failed. Please try again.'
        : null

  return (
    <div className={styles.wrap}>

      {/* ── Left: Brand hero ───────────────────────────────────────────── */}
      <section className={styles.hero} aria-hidden="true">
        <div className={styles.logoPanel}>
          <AfriserveLogo className={styles.heroLogo} caption="Staff portal" />
        </div>

        <div className={styles.heroBody}>
          <p className={styles.heroTagline}>Microfinance operations</p>
          <h1>Your loan book, clear at a glance.</h1>
          <p className={styles.heroSub}>
            Borrowers, approvals, collections and reports for every branch, with the same
            records your loan officers and customers see in the Afriserve apps.
          </p>
        </div>

        <ul className={styles.heroStats}>
          {['Live portfolio and arrears reporting', 'Maker-checker loan approvals', 'Collections and repayments by branch'].map((text) => (
            <li key={text} className={styles.statChip}>
              <svg className={styles.statIcon} viewBox="0 0 20 20" aria-hidden="true">
                <circle cx="10" cy="10" r="9" fill="none" stroke="currentColor" strokeWidth="1.5" />
                <path d="M6 10.4l2.6 2.6L14.2 7.4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span className={styles.statText}>{text}</span>
            </li>
          ))}
        </ul>

        <p className={styles.heroFoot}>Encrypted connection · Access is recorded in the audit log</p>
      </section>

      {/* ── Right: Sign-in form ─────────────────────────────────────────── */}
      <form className={styles.form} onSubmit={handleSubmit(onSubmit)} aria-label="Sign in">
        <p className={styles.formEyebrow}>Staff portal</p>
        <h2>Sign in</h2>
        <p className={styles.formSub}>Use your Afriserve work email.</p>

        <label>
          Email
          <input
            className={styles.input}
            type="email"
            autoComplete="email"
            placeholder="you@afriserve.com"
            {...register('email')}
          />
        </label>
        {errors.email && <span className={styles.error}>{errors.email.message}</span>}

        <label>
          Password
          <input
            className={styles.input}
            type="password"
            autoComplete="current-password"
            placeholder="••••••••"
            {...register('password')}
          />
        </label>
        {errors.password && <span className={styles.error}>{errors.password.message}</span>}

        <label>
          <span className={styles.labelRow}>Organization ID <em>(optional)</em></span>
          <input
            className={styles.input}
            type="text"
            autoComplete="organization"
            placeholder="If your email is used by multiple organizations"
            {...register('tenantId')}
          />
        </label>
        {errors.tenantId && <span className={styles.error}>{errors.tenantId.message}</span>}
        {apiErrorMessage && <span className={styles.error}>{apiErrorMessage}</span>}

        <button type="submit" disabled={loginMutation.isPending}>
          {loginMutation.isPending ? 'Signing in…' : 'Sign in'}
        </button>
      </form>

    </div>
  )
}
