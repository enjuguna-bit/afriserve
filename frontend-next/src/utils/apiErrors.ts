import axios from 'axios'

type ApiErrorPayload = {
  message?: unknown
  error?: unknown
  requestId?: unknown
  issues?: Array<{ path?: unknown[]; message?: unknown }>
}

const FIELD_LABELS: Record<string, string> = {
  amount: 'Amount',
  principal: 'Principal',
  termWeeks: 'Term',
  clientId: 'Borrower',
  phone: 'Phone number',
  email: 'Email',
  reason: 'Reason',
}

function humaniseField(path: string): string {
  const last = path.split('.').pop() || path
  if (FIELD_LABELS[last]) {
    return FIELD_LABELS[last]
  }
  return last
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/_/g, ' ')
    .replace(/^./, (char) => char.toUpperCase())
}

/**
 * Returns the API error id (request id) for support, if the server sent one.
 */
export function getApiErrorReference(error: unknown): string | null {
  if (!axios.isAxiosError(error)) {
    return null
  }
  const requestId = String((error.response?.data as ApiErrorPayload | undefined)?.requestId || '').trim()
  return requestId || null
}

/**
 * One plain-language message for any API failure.
 *
 * - Uses the server's own message (for example "This accounting period is closed") when present.
 * - Lists validation problems by field name, without internal paths.
 * - Explains permission, conflict, offline and server errors in words a branch user understands.
 * - Never shows stack causes; a support reference is appended only for unexpected server errors.
 */
export function getApiErrorMessage(error: unknown, fallback: string): string {
  if (!axios.isAxiosError(error)) {
    if (error instanceof Error && error.message && !/^Request failed/i.test(error.message)) {
      return error.message
    }
    return fallback
  }

  if (!error.response) {
    return 'Could not reach the server. Check your connection and try again; nothing was saved.'
  }

  const status = error.response.status
  const payload = (error.response.data || {}) as ApiErrorPayload
  const serverMessage = String(payload.message || payload.error || '').trim()
  const issues = Array.isArray(payload.issues)
    ? payload.issues
      .map((issue) => {
        const path = Array.isArray(issue?.path) ? issue.path.map(String).join('.') : ''
        const issueMessage = String(issue?.message || '').trim()
        if (!issueMessage) return ''
        return path ? `${humaniseField(path)}: ${issueMessage}` : issueMessage
      })
      .filter(Boolean)
    : []

  if (issues.length > 0) {
    return `${serverMessage && !/validation/i.test(serverMessage) ? `${serverMessage}. ` : ''}Please check: ${issues.join('; ')}`
  }

  if (status >= 500) {
    const reference = getApiErrorReference(error)
    return `${fallback} Something went wrong on our side; please try again.${reference ? ` If it keeps happening, quote reference ${reference.slice(0, 8)}.` : ''}`
  }

  if (serverMessage) {
    return serverMessage
  }

  if (status === 403) {
    return "You don't have permission to do this. Ask your administrator if you need access."
  }
  if (status === 404) {
    return 'That record could not be found. It may have been removed or belong to another branch.'
  }
  if (status === 409) {
    return 'This record changed while you were working. Refresh and try again.'
  }

  return fallback
}
