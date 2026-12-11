/**
 * systemJobs.ts — wires all background jobs and the queue orchestrator.
 *
 * ── Tenant context for background jobs ──────────────────────────────────────
 * Tenant-scoped jobs enumerate active tenants and run once per tenant.
 * This ensures that:
 *   1. The AsyncLocalStorage tenant context is set before any DB query fires.
 *   2. The Prisma $use hook (prismaClient.ts) can call getCurrentTenantId() and
 *      SET app.tenant_id on the Postgres connection for RLS enforcement.
 *   3. In single-tenant deployments, the registry contains only the default
 *      tenant, so jobs continue to run once.
 *   4. When RLS is active (docs/sql/postgres-tenant-rls.sql applied), a job
 *      that runs without tenant context would see 0 rows and silently do
 *      nothing — this wrap prevents that failure mode.
 */
import { createAccountingPeriodCloseJob } from "../jobs/accountingPeriodClose.js";
import { createBackupJob } from "../jobs/backup.js";
import { createB2CCoreDisbursementJob } from "../jobs/b2cCoreDisbursement.js";
import { createDomainEventDispatchJob } from "../jobs/domainEventDispatch.js";
import { createMaintenanceCleanupJob } from "../jobs/maintenanceCleanup.js";
import { createOverdueSyncJob } from "../jobs/overdueSync.js";
import { createQueueOrchestrator } from "../jobs/queueOrchestrator.js";
import { createReportDeliveryJob } from "../jobs/reportDelivery.js";
import { runWithTenant, DEFAULT_TENANT } from "../utils/tenantStore.js";

type SystemJobsOptions = {
  config: Record<string, any>;
  db: Record<string, any>;
  services: Record<string, any>;
  queueRoleOverrides?: {
    schedulerEnabled?: boolean;
    workerEnabled?: boolean;
  };
};

type ActiveTenantDatabase = {
  all: (sql: string, params?: unknown[]) => Promise<Array<Record<string, unknown>>>;
};

type JobLogger = {
  error?: (message: string, context: Record<string, unknown>) => void;
} | null;

/**
 * Wraps a no-arg async function so it always executes inside a tenant context.
 * Uses the configured default tenant ID (falls back to the module constant).
 */
function withTenantContext(
  tenantId: string,
  fn: () => Promise<unknown>,
): () => Promise<unknown> {
  return () => runWithTenant(tenantId, fn);
}

function withActiveTenantContext(
  db: ActiveTenantDatabase,
  jobName: string,
  fn: () => Promise<unknown>,
  logger: JobLogger,
  fallbackTenantId: string = DEFAULT_TENANT,
): () => Promise<unknown> {
  return async () => {
    const tenantRows = await db.all(
      "SELECT id FROM tenants WHERE status = 'active' ORDER BY id ASC",
      [],
    );
    const tenantIds = [...new Set(tenantRows
      .map((row) => String(row.id || "").trim())
      .filter(Boolean))];
    if (tenantIds.length === 0) {
      tenantIds.push(fallbackTenantId);
    }

    const results: unknown[] = [];
    const failures: Error[] = [];
    for (const tenantId of tenantIds) {
      try {
        results.push(await runWithTenant(tenantId, fn));
      } catch (error) {
        const failure = error instanceof Error ? error : new Error(String(error));
        failures.push(failure);
        logger?.error?.("background.system_job.tenant_failed", {
          jobName,
          tenantId,
          error: failure.message,
        });
      }
    }

    if (failures.length > 0) {
      throw new AggregateError(failures, `${jobName} failed for ${failures.length} active tenant(s)`);
    }
    return results;
  };
}

function createSystemJobs(options: SystemJobsOptions) {
  const {
    config,
    db,
    services,
    queueRoleOverrides = {},
  } = options;

  const {
    logger,
    metrics,
    scheduledReportService,
    domainEventService,
    serviceRegistry,
    mobileMoneyService,
  } = services;

  const resolvedMobileMoneyService = mobileMoneyService
    || serviceRegistry?.loan?.mobileMoneyService
    || null;

  const schedulerEnabled = typeof queueRoleOverrides.schedulerEnabled === "boolean"
    ? queueRoleOverrides.schedulerEnabled
    : Boolean(config.jobQueueSchedulerEnabled);

  const workerEnabled = typeof queueRoleOverrides.workerEnabled === "boolean"
    ? queueRoleOverrides.workerEnabled
    : Boolean(config.jobQueueWorkerEnabled);

  // Fallback used only if the tenant registry contains no active rows.
  const jobTenantId: string = String(config.defaultTenantId || DEFAULT_TENANT).trim() || DEFAULT_TENANT;

  // Gap 12: inject loanRepository + eventBus so overdueSync promotes loans
  // through the Loan aggregate and emits LoanMarkedOverdue domain events.
  const loanRepository = serviceRegistry?.loan?.loanRepository ?? null;
  const eventBus       = serviceRegistry?.loan?.eventBus ?? null;

  const overdueSyncJob = createOverdueSyncJob({
    run: db.run,
    get: db.get,
    all: db.all,
    executeTransaction: db.executeTransaction,
    logger,
    metrics,
    intervalMs: config.overdueSyncIntervalMs,
    loanRepository,
    eventBus,
  });

  const backupJob = createBackupJob({
    backupDatabase: db.backupDatabase,
    logger,
    metrics,
    enabled: config.backupsEnabled,
    intervalMs: config.backupIntervalMs,
    retentionCount: config.backupRetentionCount,
    backupDirectory: config.backupDirectory,
  });

  const reportDeliveryJob = createReportDeliveryJob({
    scheduledReportService,
    logger,
    metrics,
    enabled: config.reportDeliveryEnabled,
    requested: config.reportDeliveryRequested,
    intervalMs: config.reportDeliveryIntervalMs,
    recipientEmail: config.reportDeliveryRecipientEmail,
    webhookUrl: config.reportDeliveryWebhookUrl,
    webhookTimeoutMs: config.reportDeliveryWebhookTimeoutMs,
  });

  const maintenanceCleanupJob = createMaintenanceCleanupJob({
    run: db.run,
    get: db.get,
    all: db.all,
    logger,
    metrics,
    enabled: true,
    intervalMs: config.maintenanceCleanupIntervalMs,
    archiveClosedLoansOlderThanYears: config.archiveClosedLoansAfterYears,
    purgeSoftDeletedClientsOlderThanDays: config.purgeSoftDeletedClientsAfterDays,
  });

  const accountingPeriodCloseJob = createAccountingPeriodCloseJob({
    run: db.run,
    get: db.get,
    all: db.all,
    executeTransaction: db.executeTransaction,
    logger,
    metrics,
    enabled: config.accountingBatchEnabled,
    intervalMs: config.accountingBatchIntervalMs,
    systemUserId: null,
  });

  const domainEventDispatchJob = createDomainEventDispatchJob({
    domainEventService,
    logger,
    metrics,
    enabled: Boolean(config.domainEventDispatchEnabled),
    intervalMs: config.domainEventDispatchIntervalMs,
    batchSize: config.domainEventDispatchBatchSize,
  });

  const b2cCoreDisbursementJob = createB2CCoreDisbursementJob({
    mobileMoneyService: resolvedMobileMoneyService,
    logger,
    metrics,
    enabled: Boolean(config.mobileMoneyB2CCoreRetryEnabled) && Boolean(config.mobileMoneyB2CEnabled),
    intervalMs: config.mobileMoneyB2CCoreRetryIntervalMs,
    batchSize: config.mobileMoneyB2CCoreRetryBatchSize,
    minAgeMs: config.mobileMoneyB2CCoreRetryMinAgeMs,
  });

  // ── Tenant-aware runOnce wrappers ────────────────────────────────────────
  // These are what the queue orchestrator (and any direct callers) should use.
  // Tenant-scoped jobs enumerate the active registry and run sequentially in
  // each tenant context for correct SQLite filtering and Postgres RLS.
  //
  // The original job objects are returned below as-is so their start()/stop()
  // methods work for standalone (non-queue) timer-based deployments. Their
  // runOnce() methods are also wrapped here and shadowed on the returned
  // objects so standalone invocations are also tenant-aware.
  const tenantJobDatabase = db as ActiveTenantDatabase;
  const tenantAwareRunOnce = {
    overdueSyncJob:           withActiveTenantContext(tenantJobDatabase, "overdue-sync", () => overdueSyncJob.runOnce(), logger, jobTenantId),
    backupJob:                withTenantContext(jobTenantId, () => backupJob.runOnce()),
    reportDeliveryJob:        withActiveTenantContext(tenantJobDatabase, "report-delivery", () => reportDeliveryJob.runOnce(), logger, jobTenantId),
    maintenanceCleanupJob:    withActiveTenantContext(tenantJobDatabase, "maintenance-cleanup", () => maintenanceCleanupJob.runOnce(), logger, jobTenantId),
    accountingPeriodCloseJob: withActiveTenantContext(tenantJobDatabase, "accounting-period-close", () => accountingPeriodCloseJob.runOnce(), logger, jobTenantId),
    domainEventDispatchJob:   withActiveTenantContext(tenantJobDatabase, "domain-event-dispatch", () => domainEventDispatchJob.runOnce(), logger, jobTenantId),
    b2cCoreDisbursementJob:   withActiveTenantContext(tenantJobDatabase, "b2c-core-disbursement", () => b2cCoreDisbursementJob.runOnce(), logger, jobTenantId),
  };

  const queueOrchestrator = createQueueOrchestrator({
    enabled: config.jobQueueEnabled,
    schedulerEnabled,
    workerEnabled,
    redisUrl: config.jobQueueRedisUrl,
    queueName: config.jobQueueName,
    deadLetterQueueName: config.jobQueueDeadLetterQueueName,
    concurrency: config.jobQueueConcurrency,
    attempts: config.jobQueueAttempts,
    deadLetterInspectIntervalMs: config.jobQueueDlqInspectIntervalMs,
    deadLetterAlertThreshold: config.jobQueueDlqAlertThreshold,
    deadLetterAutoRetryBatchSize: config.jobQueueDlqRetryBatchSize,
    logger,
    metrics,
    jobs: [
      {
        name: "overdue-sync",
        intervalMs: config.overdueSyncIntervalMs,
        enabled: true,
        runOnce: tenantAwareRunOnce.overdueSyncJob,
      },
      {
        name: "database-backup",
        intervalMs: config.backupIntervalMs,
        enabled: config.backupsEnabled,
        runOnce: tenantAwareRunOnce.backupJob,
      },
      {
        name: "report-delivery",
        intervalMs: config.reportDeliveryIntervalMs,
        enabled: config.reportDeliveryEnabled,
        runOnce: tenantAwareRunOnce.reportDeliveryJob,
      },
      {
        name: "domain-event-dispatch",
        intervalMs: config.domainEventDispatchIntervalMs,
        enabled: config.domainEventDispatchEnabled,
        runOnce: tenantAwareRunOnce.domainEventDispatchJob,
      },
      {
        name: "maintenance-cleanup",
        intervalMs: config.maintenanceCleanupIntervalMs,
        enabled: true,
        runOnce: tenantAwareRunOnce.maintenanceCleanupJob,
      },
      {
        name: "accounting-period-close",
        intervalMs: config.accountingBatchIntervalMs,
        enabled: config.accountingBatchEnabled,
        runOnce: tenantAwareRunOnce.accountingPeriodCloseJob,
      },
      {
        name: "b2c-core-disbursement",
        intervalMs: config.mobileMoneyB2CCoreRetryIntervalMs,
        enabled: config.mobileMoneyB2CCoreRetryEnabled && config.mobileMoneyB2CEnabled,
        runOnce: tenantAwareRunOnce.b2cCoreDisbursementJob,
      },
    ],
  });

  // Return jobs with runOnce shadowed to the tenant-aware version so that
  // callers using start()/stop() for standalone timer-based scheduling also
  // get the tenant context on every tick.
  return {
    overdueSyncJob:           { ...overdueSyncJob,           runOnce: tenantAwareRunOnce.overdueSyncJob },
    backupJob:                { ...backupJob,                runOnce: tenantAwareRunOnce.backupJob },
    reportDeliveryJob:        { ...reportDeliveryJob,        runOnce: tenantAwareRunOnce.reportDeliveryJob },
    maintenanceCleanupJob:    { ...maintenanceCleanupJob,    runOnce: tenantAwareRunOnce.maintenanceCleanupJob },
    accountingPeriodCloseJob: { ...accountingPeriodCloseJob, runOnce: tenantAwareRunOnce.accountingPeriodCloseJob },
    domainEventDispatchJob:   { ...domainEventDispatchJob,   runOnce: tenantAwareRunOnce.domainEventDispatchJob },
    b2cCoreDisbursementJob:   { ...b2cCoreDisbursementJob,   runOnce: tenantAwareRunOnce.b2cCoreDisbursementJob },
    queueOrchestrator,
  };
}

export {
  createSystemJobs,
  withActiveTenantContext,
};
