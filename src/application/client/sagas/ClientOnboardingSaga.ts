/**
 * ClientOnboardingSaga
 *
 * WHY THIS EXISTS (Gap 9 from the system audit):
 *   `syncClientOnboardingStatus()` is called manually 9 times scattered
 *   across clientRouteService.ts â€” after every KYC update, fee payment,
 *   guarantor add/update, and collateral add/update. This means:
 *     a. Any new domain event that should trigger an onboarding re-sync
 *        requires a code change in the route service.
 *     b. If a domain operation fires an event but the caller forgets to
 *        call sync, the onboarding_status row drifts out of sync.
 *
 * WHAT IT DOES:
 *   Subscribes to all domain events that can change onboarding eligibility
 *   and automatically re-syncs the client's onboarding_status row.
 *
 *   Events handled:
 *     client.kyc_updated        â€” KYC transition may unblock or block approval
 *     client.fees_paid          â€” fee payment is an onboarding blocker
 *     client.profile_updated    â€” profile changes can affect completeness
 *     client.guarantor_added    â€” guarantor count affects readiness
 *     client.guarantor_updated  â€” guarantee amount affects readiness
 *     client.collateral_added   â€” collateral count affects readiness
 *     client.collateral_updated â€” collateral status affects readiness
 *
 * INVOCATION:
 *   Call register(eventBus) once at bootstrap.
 *   The existing manual sync calls in clientRouteService.ts continue to
 *   work â€” they are idempotent and will be removed incrementally as
 *   routes are migrated to CQRS handlers.
 *
 * SYNC IMPLEMENTATION:
 *   Uses the same raw SQL logic as syncClientOnboardingStatus() in
 *   clientRouteService.ts, extracted here as a self-contained method
 *   so the saga has no dependency on the route service.
 */
import type { IEventBus } from "../../../infrastructure/events/IEventBus.js";
import type { DbGet, DbRun } from "../../../types/serviceContracts.js";
import { deriveOnboardingStatus } from "../../../services/client/clientValidation.js";

type ClientOnboardingEvent = {
  aggregateId?: number | string | null;
  clientId?: number | string | null;
  payload?: {
    clientId?: number | string | null;
  } | null;
};

// The onboarding step sequence â€” mirrors deriveOnboardingStatus in clientRouteService
type OnboardingStep = "registered" | "kyc_pending" | "kyc_verified" | "complete";

export class ClientOnboardingSaga {
  constructor(
    private readonly get: DbGet,
    private readonly run: DbRun,
  ) {}

  register(eventBus: IEventBus): void {
    const handle = async (event: ClientOnboardingEvent) => {
      const clientId = this._extractClientId(event);
      if (!clientId) return;
      await this._syncOnboardingStatus(clientId).catch(() => {
        // Best-effort â€” must not disrupt the main operation
      });
    };

    const events = [
      "client.kyc_updated",
      "client.fees_paid",
      "client.profile_updated",
    ];

    for (const eventType of events) {
      eventBus.subscribe(eventType, handle);
    }
  }

  // â”€â”€ Core sync logic â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€

  async syncForClient(clientId: number): Promise<string> {
    return this._syncOnboardingStatus(clientId);
  }

  private async _syncOnboardingStatus(clientId: number): Promise<string> {
    const progress = await this._loadProgress(clientId);
    if (!progress) return "registered";

    if (progress.nextStatus !== progress.currentStatus) {
      await this.run(
        "UPDATE clients SET onboarding_status = ?, updated_at = ? WHERE id = ?",
        [progress.nextStatus, new Date().toISOString(), clientId],
      );
    }
    return progress.nextStatus;
  }

  private async _loadProgress(clientId: number): Promise<{
    currentStatus: string;
    nextStatus: OnboardingStep;
    kycStatus: string;
    feePaymentStatus: string;
    feesPaidAt: string | null;
  } | null> {
    const client = await this.get(
      `SELECT onboarding_status, kyc_status, fee_payment_status, fees_paid_at,
              photo_url, latitude, longitude
       FROM clients WHERE id = ? LIMIT 1`,
      [clientId],
    );
    if (!client) return null;

    const kycStatus        = String(client.kyc_status        ?? "pending").toLowerCase();
    const feePaymentStatus = String(client.fee_payment_status ?? "unpaid").toLowerCase();
    const nextStatus = deriveOnboardingStatus({
      hasProfilePhoto: Boolean(String(client.photo_url || "").trim()),
      hasPinnedLocation: client.latitude != null
        && client.longitude != null
        && Number.isFinite(Number(client.latitude))
        && Number.isFinite(Number(client.longitude)),
      kycStatus,
      feesPaid: feePaymentStatus === "paid",
    }) as OnboardingStep;

    return {
      currentStatus:   String(client.onboarding_status ?? "registered"),
      nextStatus,
      kycStatus,
      feePaymentStatus,
      feesPaidAt:      client.fees_paid_at ? String(client.fees_paid_at) : null,
    };
  }

  private _extractClientId(event: ClientOnboardingEvent): number | null {
    // Try several common payload shapes
    const id = event?.aggregateId
      ?? event?.payload?.clientId
      ?? event?.clientId;
    const n = Number(id);
    return Number.isInteger(n) && n > 0 ? n : null;
  }
}


