-- Migration: 202612120002_tenant_scoped_accounting_batches
--
-- Audit finding (2026-12-12): gl_batch_runs, gl_period_locks,
-- gl_trial_balance_snapshots, gl_balance_snapshots and gl_accounting_batches had
-- no tenant_id and were unique per (type, date) across all tenants. The first
-- tenant's EOD for a date made every other tenant's EOD a no-op (skipping their
-- interest accrual) and one tenant's period close locked every tenant's ledger.
--
-- Additive: no rows deleted, no amounts changed. Existing period locks are copied
-- to every other tenant so that no closed period reopens. RLS is applied with the
-- same tenant_isolation policy used by the other tenant-scoped tables.
-- Rollback: rollback.sql in this directory.

DO $$
DECLARE
  tenant_table text;
BEGIN
  FOREACH tenant_table IN ARRAY ARRAY[
    'gl_batch_runs', 'gl_period_locks', 'gl_trial_balance_snapshots',
    'gl_balance_snapshots', 'gl_accounting_batches'
  ] LOOP
    IF to_regclass(format('public.%I', tenant_table)) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT ''default''', tenant_table);
  END LOOP;
END $$;

DROP INDEX IF EXISTS "gl_batch_runs_batch_type_effective_date_key";
DROP INDEX IF EXISTS "idx_gl_batch_runs_type_date";
DROP INDEX IF EXISTS "gl_period_locks_lock_type_lock_date_key";
DROP INDEX IF EXISTS "idx_gl_period_locks_type_date";
DROP INDEX IF EXISTS "gl_balance_snapshots_snapshot_date_account_id_branch_id_currency_key";
-- Postgres truncates identifiers to 63 chars; this is the name Prisma actually created.
DROP INDEX IF EXISTS "gl_balance_snapshots_snapshot_date_account_id_branch_id_cur_key";
DROP INDEX IF EXISTS "idx_gl_balance_snapshot_unique";
DROP INDEX IF EXISTS "uniq_gl_accounting_batches_type_effective_date";

-- Preserve closed periods for every tenant (runs before RLS is enabled below).
DO $$
BEGIN
  IF to_regclass('public.gl_period_locks') IS NOT NULL AND to_regclass('public.tenants') IS NOT NULL THEN
    INSERT INTO gl_period_locks (
      tenant_id, batch_run_id, lock_type, lock_date, status, note, locked_by_user_id, locked_at, created_at
    )
    SELECT t.id, NULL, l.lock_type, l.lock_date, l.status,
           COALESCE(l.note, 'Copied from pre-tenant global lock (migration 202612120002)'),
           l.locked_by_user_id, l.locked_at, l.created_at
    FROM gl_period_locks l
    CROSS JOIN tenants t
    WHERE l.tenant_id = 'default'
      AND t.id <> 'default'
      AND NOT EXISTS (
        SELECT 1 FROM gl_period_locks existing
        WHERE existing.tenant_id = t.id
          AND existing.lock_type = l.lock_type
          AND existing.lock_date = l.lock_date
      );
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS "uniq_gl_batch_runs_tenant_type_date" ON "gl_batch_runs"("tenant_id", "batch_type", "effective_date");
CREATE INDEX IF NOT EXISTS "idx_gl_batch_runs_tenant_id" ON "gl_batch_runs"("tenant_id");
CREATE UNIQUE INDEX IF NOT EXISTS "uniq_gl_period_locks_tenant_type_date" ON "gl_period_locks"("tenant_id", "lock_type", "lock_date");
CREATE INDEX IF NOT EXISTS "idx_gl_period_locks_tenant_id" ON "gl_period_locks"("tenant_id");
CREATE UNIQUE INDEX IF NOT EXISTS "uniq_gl_balance_snapshots_tenant_date_account" ON "gl_balance_snapshots"("tenant_id", "snapshot_date", "account_id", "branch_id", "currency");
CREATE INDEX IF NOT EXISTS "idx_gl_trial_balance_snapshots_tenant_date" ON "gl_trial_balance_snapshots"("tenant_id", "snapshot_date");
CREATE UNIQUE INDEX IF NOT EXISTS "uniq_gl_accounting_batches_tenant_type_date" ON "gl_accounting_batches"("tenant_id", "batch_type", "effective_date");

DO $$
DECLARE
  tenant_table text;
BEGIN
  FOREACH tenant_table IN ARRAY ARRAY[
    'gl_batch_runs', 'gl_period_locks', 'gl_trial_balance_snapshots',
    'gl_balance_snapshots', 'gl_accounting_batches'
  ] LOOP
    IF to_regclass(format('public.%I', tenant_table)) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', tenant_table);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I '
      || 'USING (tenant_id = current_setting(''app.tenant_id'', true)) '
      || 'WITH CHECK (tenant_id = current_setting(''app.tenant_id'', true))',
      tenant_table
    );
  END LOOP;
END $$;
