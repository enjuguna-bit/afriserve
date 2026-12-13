-- Migration: 202612120004_tenant_loan_approval_limits
--
-- Business decisions (user, 2026-12-12): investors approve loans of any amount;
-- admins, area managers and investors can set one tenant-wide maximum principal
-- that branch managers may approve. Admins stay unlimited.
--
-- Additive and idempotent: tenant_loan_approval_limits with forced RLS, and the
-- permission 'loan.approval_limit.manage' for admin, area_manager and investor.
-- Rollback: rollback.sql in this directory.

CREATE TABLE IF NOT EXISTS "tenant_loan_approval_limits" (
    "tenant_id" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "max_principal" DECIMAL(18,4) NOT NULL,
    "updated_by_user_id" INTEGER,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "tenant_loan_approval_limits_pkey" PRIMARY KEY ("tenant_id","role")
);

ALTER TABLE "tenant_loan_approval_limits" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_loan_approval_limits" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "tenant_loan_approval_limits";
CREATE POLICY tenant_isolation ON "tenant_loan_approval_limits"
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

DO $$
BEGIN
  IF to_regclass('public.permissions') IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO "permissions" ("permission_id", "description", "created_at")
  VALUES ('loan.approval_limit.manage', 'Set the tenant-wide maximum loan amount branch managers may approve', NOW())
  ON CONFLICT ("permission_id") DO NOTHING;

  IF to_regclass('public.role_permissions') IS NOT NULL THEN
    INSERT INTO "role_permissions" ("role", "permission_id", "created_at")
    SELECT r, 'loan.approval_limit.manage', NOW() FROM unnest(ARRAY['admin','area_manager','investor']) AS r
    ON CONFLICT ("role", "permission_id") DO NOTHING;
  END IF;

  IF to_regclass('public.tenant_role_permissions') IS NOT NULL AND to_regclass('public.tenant_roles') IS NOT NULL THEN
    INSERT INTO "tenant_role_permissions" ("tenant_id", "role", "permission_id", "created_at")
    SELECT tr.tenant_id, tr.role, 'loan.approval_limit.manage', NOW()
    FROM "tenant_roles" tr
    WHERE tr.role IN ('admin', 'area_manager', 'investor')
    ON CONFLICT ("tenant_id", "role", "permission_id") DO NOTHING;
  END IF;
END $$;
