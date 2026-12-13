-- Migration: 202612130001_branch_ownership_organizations
--
-- Requirement (user, 2026-12-13): every branch belongs to Head Office (HQ) or to one
-- investor's franchise organization; ownership drives scoping, dashboards and the
-- Monitor Tool. Ownership is a property of the branch, not of a user role.
--
-- Additive and idempotent. Nothing is deleted or rewritten:
--  - organizations (one 'hq' per tenant via a partial unique index, any number of
--    'franchise'), with forced RLS;
--  - branches.organization_id / ownership_source / created_by_user_id;
--  - users.organization_id (investor and partner accounts);
--  - branch_ownership_events (history of assignments and transfers), with forced RLS;
--  - permissions monitor.view, organization.manage, branch.ownership.manage and
--    organization.branch.create with default grants.
-- Existing branches are NOT classified (no reliable source); they stay NULL and are
-- listed for administrator review. Rollback: rollback.sql in this directory.

CREATE TABLE IF NOT EXISTS "organizations" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "org_type" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "investor_name" TEXT,
    "contact_phone" TEXT,
    "contact_email" TEXT,
    "is_active" INTEGER NOT NULL DEFAULT 1,
    "created_by_user_id" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "organizations_org_type_check" CHECK ("org_type" IN ('hq', 'franchise'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "organizations_tenant_code_key" ON "organizations"("tenant_id", "code");
CREATE UNIQUE INDEX IF NOT EXISTS "organizations_one_hq_per_tenant" ON "organizations"("tenant_id") WHERE "org_type" = 'hq';
CREATE INDEX IF NOT EXISTS "idx_organizations_tenant_type" ON "organizations"("tenant_id", "org_type");

ALTER TABLE "branches" ADD COLUMN IF NOT EXISTS "organization_id" INTEGER;
ALTER TABLE "branches" ADD COLUMN IF NOT EXISTS "ownership_source" TEXT;
ALTER TABLE "branches" ADD COLUMN IF NOT EXISTS "created_by_user_id" INTEGER;
CREATE INDEX IF NOT EXISTS "idx_branches_organization_id" ON "branches"("organization_id");
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "organization_id" INTEGER;
CREATE INDEX IF NOT EXISTS "idx_users_organization_id" ON "users"("organization_id");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'branches_organization_id_fkey') THEN
    ALTER TABLE "branches" ADD CONSTRAINT "branches_organization_id_fkey"
      FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_organization_id_fkey') THEN
    ALTER TABLE "users" ADD CONSTRAINT "users_organization_id_fkey"
      FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "branch_ownership_events" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "branch_id" INTEGER NOT NULL,
    "from_organization_id" INTEGER,
    "to_organization_id" INTEGER NOT NULL,
    "source" TEXT NOT NULL,
    "reason" TEXT,
    "actor_user_id" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "branch_ownership_events_pkey" PRIMARY KEY ("id")
);
CREATE INDEX IF NOT EXISTS "idx_branch_ownership_events_branch" ON "branch_ownership_events"("tenant_id", "branch_id");
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'branch_ownership_events_branch_id_fkey') THEN
    ALTER TABLE "branch_ownership_events" ADD CONSTRAINT "branch_ownership_events_branch_id_fkey"
      FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "organizations" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "organizations" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "organizations";
CREATE POLICY tenant_isolation ON "organizations"
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

ALTER TABLE "branch_ownership_events" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "branch_ownership_events" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "branch_ownership_events";
CREATE POLICY tenant_isolation ON "branch_ownership_events"
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

-- One HQ organization per tenant. RLS is forced, so insert per tenant with the
-- tenant setting applied for that statement.
DO $$
DECLARE
  t TEXT;
BEGIN
  FOR t IN
    SELECT id FROM "tenants"
    UNION SELECT DISTINCT tenant_id FROM "branches"
    UNION SELECT 'default'
  LOOP
    PERFORM set_config('app.tenant_id', t, true);
    INSERT INTO "organizations" ("tenant_id", "org_type", "name", "code", "is_active", "created_at", "updated_at")
    VALUES (t, 'hq', 'Head Office', 'HQ', 1, NOW(), NOW())
    ON CONFLICT DO NOTHING;
  END LOOP;
END $$;

DO $$
DECLARE
  grant_row RECORD;
BEGIN
  IF to_regclass('public.permissions') IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO "permissions" ("permission_id", "description", "created_at") VALUES
    ('monitor.view', 'Open the Monitor Tool (HQ, franchise and network performance) within the user''s scope', NOW()),
    ('organization.manage', 'Create and edit franchise organizations and link users to an organization', NOW()),
    ('branch.ownership.manage', 'Assign or transfer branch ownership between HQ and franchise organizations', NOW()),
    ('organization.branch.create', 'Create a branch inside an organization the user belongs to', NOW())
  ON CONFLICT ("permission_id") DO NOTHING;

  FOR grant_row IN
    SELECT * FROM (VALUES
      ('monitor.view', 'admin'), ('monitor.view', 'ceo'), ('monitor.view', 'finance'),
      ('monitor.view', 'operations_manager'), ('monitor.view', 'area_manager'), ('monitor.view', 'partner'),
      ('organization.manage', 'admin'), ('branch.ownership.manage', 'admin'), ('organization.branch.create', 'admin')
    ) AS g(permission_id, role)
  LOOP
    IF to_regclass('public.role_permissions') IS NOT NULL THEN
      INSERT INTO "role_permissions" ("role", "permission_id", "created_at")
      VALUES (grant_row.role, grant_row.permission_id, NOW())
      ON CONFLICT ("role", "permission_id") DO NOTHING;
    END IF;
    IF to_regclass('public.tenant_role_permissions') IS NOT NULL AND to_regclass('public.tenant_roles') IS NOT NULL THEN
      INSERT INTO "tenant_role_permissions" ("tenant_id", "role", "permission_id", "created_at")
      SELECT tr.tenant_id, tr.role, grant_row.permission_id, NOW()
      FROM "tenant_roles" tr WHERE tr.role = grant_row.role
      ON CONFLICT ("tenant_id", "role", "permission_id") DO NOTHING;
    END IF;
  END LOOP;
END $$;
