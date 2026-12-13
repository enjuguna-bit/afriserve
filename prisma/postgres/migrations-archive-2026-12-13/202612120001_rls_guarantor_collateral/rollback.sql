-- Rollback for 202612120001_rls_guarantor_collateral.
-- Removes the RLS policies added by the migration. The tenant_id column and its
-- index are intentionally kept: app migration 20260318_0016 owns the column and
-- application queries filter on it. Run manually, then delete the row for this
-- migration from _prisma_migrations if you need Prisma to re-apply it.
DO $$
DECLARE
  tenant_table text;
BEGIN
  FOREACH tenant_table IN ARRAY ARRAY['guarantors','loan_guarantors','collateral_assets','loan_collaterals'] LOOP
    IF to_regclass(format('public.%I', tenant_table)) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', tenant_table);
    EXECUTE format('ALTER TABLE %I NO FORCE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('ALTER TABLE %I DISABLE ROW LEVEL SECURITY', tenant_table);
  END LOOP;
END $$;
