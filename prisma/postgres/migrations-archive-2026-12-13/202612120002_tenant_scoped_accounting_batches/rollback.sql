-- Rollback for 202612120002_tenant_scoped_accounting_batches.
-- Restores global (type, date) uniqueness and removes RLS. Because the forward
-- migration copied locks per tenant and tenants may since have run their own
-- batches, the global unique indexes can only be restored after keeping ONE row
-- per (type, date); this script does NOT delete rows. It aborts with a clear
-- error if duplicates exist so an operator can decide which rows to archive.
DO $$
DECLARE
  tenant_table text;
BEGIN
  FOREACH tenant_table IN ARRAY ARRAY['gl_batch_runs','gl_period_locks','gl_trial_balance_snapshots','gl_balance_snapshots','gl_accounting_batches'] LOOP
    IF to_regclass(format('public.%I', tenant_table)) IS NULL THEN CONTINUE; END IF;
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', tenant_table);
    EXECUTE format('ALTER TABLE %I NO FORCE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('ALTER TABLE %I DISABLE ROW LEVEL SECURITY', tenant_table);
  END LOOP;
END $$;

DROP INDEX IF EXISTS "uniq_gl_batch_runs_tenant_type_date";
DROP INDEX IF EXISTS "uniq_gl_period_locks_tenant_type_date";
DROP INDEX IF EXISTS "uniq_gl_balance_snapshots_tenant_date_account";
DROP INDEX IF EXISTS "uniq_gl_accounting_batches_tenant_type_date";
DROP INDEX IF EXISTS "idx_gl_batch_runs_tenant_id";
DROP INDEX IF EXISTS "idx_gl_period_locks_tenant_id";
DROP INDEX IF EXISTS "idx_gl_trial_balance_snapshots_tenant_date";

-- These fail (and the operator must resolve duplicates first) if per-tenant rows collide.
CREATE UNIQUE INDEX "gl_batch_runs_batch_type_effective_date_key" ON "gl_batch_runs"("batch_type", "effective_date");
CREATE UNIQUE INDEX "gl_period_locks_lock_type_lock_date_key" ON "gl_period_locks"("lock_type", "lock_date");
CREATE UNIQUE INDEX "gl_balance_snapshots_snapshot_date_account_id_branch_id_currency_key" ON "gl_balance_snapshots"("snapshot_date", "account_id", "branch_id", "currency");
CREATE UNIQUE INDEX "uniq_gl_accounting_batches_type_effective_date" ON "gl_accounting_batches"("batch_type", "effective_date");
-- tenant_id columns are left in place (ignored by older code).
