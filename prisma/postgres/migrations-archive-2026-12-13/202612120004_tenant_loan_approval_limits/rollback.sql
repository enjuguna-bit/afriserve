-- Rollback for 202612120004_tenant_loan_approval_limits.
-- Refuses (raises) instead of deleting configured limits. RLS is disabled first so
-- the emptiness check counts every tenant; the RAISE rolls that change back.
-- Permission grants are kept. Run manually, then delete this migration's row from
-- _prisma_migrations if Prisma should re-apply it.
DO $$
BEGIN
  IF to_regclass('public.tenant_loan_approval_limits') IS NULL THEN
    RETURN;
  END IF;
  ALTER TABLE "tenant_loan_approval_limits" NO FORCE ROW LEVEL SECURITY;
  ALTER TABLE "tenant_loan_approval_limits" DISABLE ROW LEVEL SECURITY;
  IF EXISTS (SELECT 1 FROM "tenant_loan_approval_limits") THEN
    RAISE EXCEPTION 'Refusing to roll back: tenant_loan_approval_limits holds configured limits';
  END IF;
  DROP TABLE "tenant_loan_approval_limits";
END $$;
