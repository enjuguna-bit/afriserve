-- Rollback for 202612120003_repayment_reversals_and_approval_roles.
-- Refuses (raises) instead of deleting when repayment_reversals holds financial
-- records. Permission grants are kept: removing them could also remove grants a
-- tenant administrator made by hand. Run manually, then delete this migration's
-- row from _prisma_migrations if Prisma should re-apply it.
DO $$
BEGIN
  IF to_regclass('public.repayment_reversals') IS NULL THEN
    RETURN;
  END IF;
  -- With FORCE ROW LEVEL SECURITY the emptiness check would only see the current
  -- tenant's rows; disable RLS first so every tenant is counted. If rows exist the
  -- RAISE aborts this block and the RLS change is rolled back with it.
  ALTER TABLE "repayment_reversals" NO FORCE ROW LEVEL SECURITY;
  ALTER TABLE "repayment_reversals" DISABLE ROW LEVEL SECURITY;
  IF EXISTS (SELECT 1 FROM "repayment_reversals") THEN
    RAISE EXCEPTION 'Refusing to roll back: repayment_reversals holds financial records';
  END IF;
  DROP TABLE "repayment_reversals";
END $$;
