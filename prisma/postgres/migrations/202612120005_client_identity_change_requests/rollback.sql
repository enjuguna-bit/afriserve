-- Rollback for 202612120005_client_identity_change_requests.
-- Refuses (raises) instead of deleting identity-change audit records. RLS is disabled
-- first so the emptiness check counts every tenant; the RAISE rolls that change back.
-- Permission grants are kept. Run manually, then delete this migration's row from
-- _prisma_migrations if Prisma should re-apply it.
DO $$
BEGIN
  IF to_regclass('public.client_identity_change_requests') IS NULL THEN
    RETURN;
  END IF;
  ALTER TABLE "client_identity_change_requests" NO FORCE ROW LEVEL SECURITY;
  ALTER TABLE "client_identity_change_requests" DISABLE ROW LEVEL SECURITY;
  IF EXISTS (SELECT 1 FROM "client_identity_change_requests") THEN
    RAISE EXCEPTION 'Refusing to roll back: client_identity_change_requests holds audit records';
  END IF;
  DROP TABLE "client_identity_change_requests";
END $$;
