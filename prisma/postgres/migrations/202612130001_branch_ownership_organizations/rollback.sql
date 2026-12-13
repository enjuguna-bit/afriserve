-- Rollback for 202612130001_branch_ownership_organizations.
-- Refuses (raises) once any branch or user has been linked to an organization or any
-- ownership event exists: ownership decisions are business records. RLS is disabled
-- first so the checks see every tenant; the RAISE rolls that change back.
-- Permission grants are kept. Run manually, then delete this migration's row from
-- _prisma_migrations if Prisma should re-apply it.
DO $$
BEGIN
  IF to_regclass('public.organizations') IS NULL THEN
    RETURN;
  END IF;
  ALTER TABLE "branch_ownership_events" NO FORCE ROW LEVEL SECURITY;
  ALTER TABLE "branch_ownership_events" DISABLE ROW LEVEL SECURITY;
  IF EXISTS (SELECT 1 FROM "branches" WHERE "organization_id" IS NOT NULL)
     OR EXISTS (SELECT 1 FROM "users" WHERE "organization_id" IS NOT NULL)
     OR EXISTS (SELECT 1 FROM "branch_ownership_events") THEN
    RAISE EXCEPTION 'Refusing to roll back: branch ownership has been assigned';
  END IF;
  DROP TABLE "branch_ownership_events";
  ALTER TABLE "branches" DROP CONSTRAINT IF EXISTS "branches_organization_id_fkey";
  ALTER TABLE "users" DROP CONSTRAINT IF EXISTS "users_organization_id_fkey";
  ALTER TABLE "branches" DROP COLUMN IF EXISTS "organization_id";
  ALTER TABLE "branches" DROP COLUMN IF EXISTS "ownership_source";
  ALTER TABLE "branches" DROP COLUMN IF EXISTS "created_by_user_id";
  ALTER TABLE "users" DROP COLUMN IF EXISTS "organization_id";
  DROP TABLE "organizations";
END $$;
