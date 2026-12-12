import { useEffect, useState } from 'react'
import { zodResolver } from '@hookform/resolvers/zod'
import { useForm, useWatch } from 'react-hook-form'
import { Link, useNavigate } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import type { ClientDuplicateCandidate, CreateClientPayload } from '../../../types/client'
import { getPotentialDuplicates } from '../../../services/clientService'
import { useToastStore } from '../../../store/toastStore'
import { useClientDraftStore } from '../../../store/clientDraftStore'
import { getApiErrorMessage } from '../../../utils/apiErrors'
import { useCreateClient } from '../hooks/useClients'
import { clientFormSchema, type ClientFormValues } from './shared/clientFormSchema'
import styles from '../../shared/styles/WizardPage.module.css'

function normalize(value?: string) {
  const trimmed = (value || '').trim()
  return trimmed.length > 0 ? trimmed : undefined
}

function phoneDigits(value: unknown) {
  return String(value || '').replace(/\D+/g, '').slice(-9)
}

function idKey(value: unknown) {
  return String(value || '').trim().toLowerCase().replace(/[\s-]+/g, '')
}

/** Waits until typing stops before a value is used for a lookup. */
function useDebounced(value: string, delayMs = 500) {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs)
    return () => window.clearTimeout(timer)
  }, [value, delayMs])
  return debounced
}

/**
 * Exact matches only: the duplicate search also returns partial and name matches,
 * which would be noise here. The API refuses a duplicate National ID outright;
 * a shared phone number is allowed but worth a warning.
 */
function useExactDuplicate(field: 'phone' | 'nationalId', rawValue: string) {
  const value = useDebounced(rawValue.trim())
  const key = field === 'phone' ? phoneDigits(value) : idKey(value)
  const enabled = field === 'phone' ? key.length === 9 : key.length >= 4
  const query = useQuery({
    queryKey: ['create-client-duplicate', field, key],
    queryFn: () => getPotentialDuplicates({ [field]: value, limit: 10 }),
    enabled,
    staleTime: 30_000,
    retry: false,
  })
  if (!enabled) return null
  const match = (query.data?.duplicates || []).find((candidate: ClientDuplicateCandidate) => (
    field === 'phone' ? phoneDigits(candidate.phone) === key : idKey(candidate.national_id) === key
  ))
  return match || null
}

function DuplicateNote({ match, blocking, label }: { match: ClientDuplicateCandidate; blocking: boolean; label: string }) {
  const name = match.full_name || `Client #${match.id}`
  return (
    <span className={styles.fieldHint} role={blocking ? 'alert' : 'status'} style={{ color: blocking ? 'var(--danger-text)' : 'var(--warning-text)' }}>
      {blocking ? `This ${label} already belongs to ` : `This ${label} is already used by `}
      {match.id ? <Link to={`/clients/${match.id}`}>{name}</Link> : name}
      {blocking ? '. Open that client instead of creating a new one.' : '. Check you are not registering the same person twice.'}
    </span>
  )
}

export function CreateClientPage() {
  const navigate = useNavigate()
  const createMutation = useCreateClient()
  const pushToast = useToastStore((state) => state.pushToast)
  const draftValues = useClientDraftStore((state) => state.values)
  const draftUpdatedAt = useClientDraftStore((state) => state.updatedAt)
  const patchDraftValues = useClientDraftStore((state) => state.patchValues)
  const resetDraft = useClientDraftStore((state) => state.reset)

  const {
    control,
    register,
    handleSubmit,
    reset,
    formState: { errors },
  } = useForm<ClientFormValues>({
    resolver: zodResolver(clientFormSchema),
    defaultValues: draftValues,
    mode: 'onBlur',
  })
  const watchedValues = useWatch({ control })

  useEffect(() => {
    patchDraftValues((watchedValues || {}) as Partial<ClientFormValues>)
  }, [patchDraftValues, watchedValues])

  const phoneMatch = useExactDuplicate('phone', watchedValues.phone || '')
  const idMatch = useExactDuplicate('nationalId', watchedValues.nationalId || '')

  const hasOptionalDetails = Boolean(
    draftValues.kraPin || draftValues.nextOfKinName || draftValues.nextOfKinPhone || draftValues.businessType
    || draftValues.businessLocation || draftValues.residentialAddress,
  )

  const submitClient = (payload: ClientFormValues) => {
    if (idMatch) {
      pushToast({ type: 'error', message: 'This National ID is already registered. Open the existing client instead.' })
      return
    }
    const createPayload: CreateClientPayload = {
      fullName: payload.fullName.trim(),
      phone: normalize(payload.phone),
      nationalId: normalize(payload.nationalId),
      kraPin: normalize(payload.kraPin)?.toUpperCase(),
      nextOfKinName: normalize(payload.nextOfKinName),
      nextOfKinPhone: normalize(payload.nextOfKinPhone),
      nextOfKinRelation: normalize(payload.nextOfKinRelation),
      businessType: normalize(payload.businessType),
      businessYears: payload.businessYears,
      businessLocation: normalize(payload.businessLocation),
      residentialAddress: normalize(payload.residentialAddress),
    }

    createMutation.mutate(createPayload, {
      onSuccess: (createdClient) => {
        resetDraft()
        // The client page shows a 'created' banner and the checklist, so no toast here.
        navigate(`/clients/${createdClient.id}`, { state: { justCreated: true } })
      },
      onError: (error) => {
        pushToast({ type: 'error', message: getApiErrorMessage(error, 'The client was not created.') })
      },
    })
  }

  return (
    <div className={styles.page}>
      <section className={styles.hero}>
        <div className={styles.heroTop}>
          <div>
            <p className={styles.eyebrow}>New borrower</p>
            <h1>Register a client</h1>
            <p className={styles.subtitle}>
              Name, phone and ID are enough to start. Everything else can be added now or later.
            </p>
          </div>
          <div className={styles.heroActions}>
            <Link className={styles.ghostLink} to="/clients">Back to clients</Link>
            <button
              type="button"
              className={styles.secondaryButton}
              onClick={() => {
                resetDraft()
                reset(useClientDraftStore.getState().values)
              }}
            >
              Clear form
            </button>
          </div>
        </div>
        <div className={styles.progressRail}>
          <div className={styles.progressMeta}>
            <span>{draftUpdatedAt ? 'Your typing is saved on this device until you register the client.' : 'Your typing is saved on this device.'}</span>
          </div>
        </div>
      </section>

      <div className={styles.workspace}>
        <form className={styles.panel} onSubmit={handleSubmit(submitClient)} noValidate>
          <div className={styles.fieldGrid}>
            <label className={styles.fieldWide}>
              <span className={styles.fieldLabel}>Full name (as on the ID) *</span>
              <input {...register('fullName')} placeholder="e.g. Grace Wanjiku Kamau" autoComplete="off" autoFocus />
              {errors.fullName ? <span className={styles.error}>{errors.fullName.message}</span> : null}
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>Phone (M-Pesa number)</span>
              <input {...register('phone')} placeholder="07XX XXX XXX" inputMode="tel" autoComplete="off" />
              {errors.phone ? <span className={styles.error}>Enter a valid phone number</span> : null}
              {phoneMatch ? <DuplicateNote match={phoneMatch} blocking={false} label="phone number" /> : (
                <span className={styles.fieldHint}>Repayments sent from this number are matched to the client.</span>
              )}
            </label>
            <label className={styles.field}>
              <span className={styles.fieldLabel}>National ID number</span>
              <input {...register('nationalId')} placeholder="e.g. 12345678" inputMode="numeric" autoComplete="off" />
              {errors.nationalId ? <span className={styles.error}>Enter at least 4 characters</span> : null}
              {idMatch ? <DuplicateNote match={idMatch} blocking label="National ID" /> : (
                <span className={styles.fieldHint}>Needed for the ID check. It can't be changed later without admin approval.</span>
              )}
            </label>
          </div>

          <details className={styles.moreDetails} open={hasOptionalDetails}>
            <summary>Add more details now (optional)</summary>
            <div className={styles.fieldGrid}>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>KRA PIN</span>
                <input {...register('kraPin')} placeholder="A123456789B" autoComplete="off" />
              </label>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>Business type</span>
                <input {...register('businessType')} placeholder="Retail, transport, farming…" />
              </label>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>Years in business</span>
                <input
                  type="number"
                  min={0}
                  inputMode="numeric"
                  {...register('businessYears', {
                    setValueAs: (value) => {
                      if (value === '' || value == null) return undefined
                      const parsed = Number(value)
                      return Number.isFinite(parsed) ? parsed : undefined
                    },
                  })}
                />
              </label>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>Business location</span>
                <input {...register('businessLocation')} placeholder="Market, street or trading centre" />
              </label>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>Next of kin name</span>
                <input {...register('nextOfKinName')} />
              </label>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>Next of kin phone</span>
                <input {...register('nextOfKinPhone')} inputMode="tel" />
              </label>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>Relationship</span>
                <input {...register('nextOfKinRelation')} placeholder="Spouse, parent, sibling…" />
              </label>
              <label className={styles.field}>
                <span className={styles.fieldLabel}>Home address or landmark</span>
                <input {...register('residentialAddress')} />
              </label>
            </div>
          </details>

          {createMutation.isError ? (
            <div className={styles.error} role="alert">{getApiErrorMessage(createMutation.error, 'The client was not created.')}</div>
          ) : null}

          <div className={styles.wizardActions}>
            <div className={styles.actionGroup} />
            <div className={styles.actionGroup}>
              <button type="submit" className={styles.primaryButton} disabled={createMutation.isPending || Boolean(idMatch)}>
                {createMutation.isPending ? 'Registering…' : 'Register client'}
              </button>
            </div>
          </div>
        </form>

        <aside className={styles.summaryPanel}>
          <div>
            <h2>What happens next</h2>
            <p>After registering, the client page shows a short checklist. When it is done you can start the loan.</p>
          </div>
          <ol className={styles.nextSteps}>
            <li>Take the customer's photo</li>
            <li>Pin their home or business location</li>
            <li>Capture the ID and mark KYC verified</li>
            <li>Record the registration fee</li>
          </ol>
          <p>Guarantors and collateral are added only if the loan product asks for them.</p>
        </aside>
      </div>
    </div>
  )
}
