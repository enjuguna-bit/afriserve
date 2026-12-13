-- Migration: 202612120001_rls_guarantor_collateral
--
-- Audit finding (2026-12-12): guarantors, loan_guarantors, collateral_assets and
-- loan_collaterals carry tenant_id (app migration 20260318_0016) but were never
-- given Row-Level Security, unlike every other tenant-scoped table. These tables
-- hold borrower/guarantor PII (national IDs, phones, asset registrations), so a
-- query that forgets its tenant filter could read another tenant's records.
--
-- This migration is additive and idempotent:
--   1. ensures tenant_id exists (same definition as app migration 0016), so it is
--      safe regardless of which migration runner reaches the table first;
--   2. enables + FORCEs RLS with the same tenant_isolation policy used by the
--      core tables (202603230001).
-- No rows are modified. Rollback: see rollback.sql in this directory.

DO $$
DECLARE
  tenant_table text;
  tenant_tables text[] := ARRAY[
    'guarantors',
    'loan_guarantors',
    'collateral_assets',
    'loan_collaterals'
  ];
BEGIN
  FOREACH tenant_table IN ARRAY tenant_tables LOOP
    IF to_regclass(format('public.%I', tenant_table)) IS NULL THEN
      CONTINUE;
    END IF;

    EXECUTE format(
      'ALTER TABLE %I ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT ''default''',
      tenant_table
    );
    EXECUTE format(
      'CREATE INDEX IF NOT EXISTS %I ON %I (tenant_id)',
      'idx_' || tenant_table || '_tenant_id_rls',
      tenant_table
    );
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
