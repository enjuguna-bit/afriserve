-- Migration: 202612120005_client_identity_change_requests
--
-- Business decisions (user, 2026-12-12): loan officers, branch managers and admins
-- request corrections of a client's National ID, phone (M-Pesa "AccountNo") or KRA
-- PIN; only an admin who did not make the request approves. KYC status is unchanged.
--
-- Additive and idempotent: client_identity_change_requests with forced RLS, and the
-- permission 'client.identity_change.request' for admin, operations_manager and
-- loan_officer. Approval uses the existing admin permission 'client.pii.override'.
-- Rollback: rollback.sql in this directory.

CREATE TABLE IF NOT EXISTS "client_identity_change_requests" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "client_id" INTEGER NOT NULL,
    "branch_id" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "changes_json" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "evidence_url" TEXT,
    "requested_by_user_id" INTEGER NOT NULL,
    "reviewed_by_user_id" INTEGER,
    "review_note" TEXT,
    "requested_at" TIMESTAMPTZ(3) NOT NULL,
    "reviewed_at" TIMESTAMPTZ(3),
    "applied_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "client_identity_change_requests_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "idx_client_identity_change_requests_tenant_id" ON "client_identity_change_requests"("tenant_id");
CREATE INDEX IF NOT EXISTS "idx_client_identity_change_requests_client_id" ON "client_identity_change_requests"("client_id");
CREATE INDEX IF NOT EXISTS "idx_client_identity_change_requests_tenant_status" ON "client_identity_change_requests"("tenant_id", "status");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'client_identity_change_requests_client_id_fkey') THEN
    ALTER TABLE "client_identity_change_requests" ADD CONSTRAINT "client_identity_change_requests_client_id_fkey"
      FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "client_identity_change_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "client_identity_change_requests" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "client_identity_change_requests";
CREATE POLICY tenant_isolation ON "client_identity_change_requests"
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

DO $$
BEGIN
  IF to_regclass('public.permissions') IS NULL THEN
    RETURN;
  END IF;
  INSERT INTO "permissions" ("permission_id", "description", "created_at")
  VALUES ('client.identity_change.request', 'Request a correction of a client''s National ID, phone or KRA PIN (an admin approves)', NOW())
  ON CONFLICT ("permission_id") DO NOTHING;

  IF to_regclass('public.role_permissions') IS NOT NULL THEN
    INSERT INTO "role_permissions" ("role", "permission_id", "created_at")
    SELECT r, 'client.identity_change.request', NOW() FROM unnest(ARRAY['admin','operations_manager','loan_officer']) AS r
    ON CONFLICT ("role", "permission_id") DO NOTHING;
  END IF;

  IF to_regclass('public.tenant_role_permissions') IS NOT NULL AND to_regclass('public.tenant_roles') IS NOT NULL THEN
    INSERT INTO "tenant_role_permissions" ("tenant_id", "role", "permission_id", "created_at")
    SELECT tr.tenant_id, tr.role, 'client.identity_change.request', NOW()
    FROM "tenant_roles" tr
    WHERE tr.role IN ('admin', 'operations_manager', 'loan_officer')
    ON CONFLICT ("tenant_id", "role", "permission_id") DO NOTHING;
  END IF;
END $$;
