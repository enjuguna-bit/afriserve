-- Migration: 202612120003_repayment_reversals_and_approval_roles
--
-- Business decisions (user, 2026-12-12):
--   * Repayment reversals are made by the finance role with maker-checker, only
--     while the repayment's posting date is in an open period; a reversal that
--     leaves a closed loan owing money reopens it.
--   * Loans are approved by branch managers (operations_manager), admins and investors.
--
-- Additive and idempotent. No existing row is changed or deleted.
--   1. repayment_reversals (compensating records; the original repayment stays intact)
--      with forced Row-Level Security like every other tenant table;
--   2. permission 'repayment.reverse' for finance; investors gain loan.view,
--      loan.approve and loan.reject in every tenant that has the investor role.
-- The SQLite-only approval_requests type trigger has no Postgres equivalent, so
-- nothing is needed for the new 'repayment_reversal' request type here.
-- Rollback: rollback.sql in this directory.

CREATE TABLE IF NOT EXISTS "repayment_reversals" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "repayment_id" INTEGER NOT NULL,
    "loan_id" INTEGER NOT NULL,
    "approval_request_id" INTEGER,
    "amount" DECIMAL(18,4) NOT NULL,
    "applied_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "penalty_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "interest_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "principal_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "overpayment_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "reason" TEXT NOT NULL,
    "requested_by_user_id" INTEGER NOT NULL,
    "approved_by_user_id" INTEGER NOT NULL,
    "journal_id" INTEGER,
    "loan_status_before" TEXT NOT NULL,
    "loan_status_after" TEXT NOT NULL,
    "reversed_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    CONSTRAINT "repayment_reversals_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "repayment_reversals_repayment_id_key" ON "repayment_reversals"("repayment_id");
CREATE INDEX IF NOT EXISTS "idx_repayment_reversals_tenant_id" ON "repayment_reversals"("tenant_id");
CREATE INDEX IF NOT EXISTS "idx_repayment_reversals_loan_id" ON "repayment_reversals"("loan_id");
CREATE INDEX IF NOT EXISTS "idx_repayment_reversals_tenant_reversed_at" ON "repayment_reversals"("tenant_id", "reversed_at");

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'repayment_reversals_repayment_id_fkey') THEN
    ALTER TABLE "repayment_reversals" ADD CONSTRAINT "repayment_reversals_repayment_id_fkey"
      FOREIGN KEY ("repayment_id") REFERENCES "repayments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'repayment_reversals_loan_id_fkey') THEN
    ALTER TABLE "repayment_reversals" ADD CONSTRAINT "repayment_reversals_loan_id_fkey"
      FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$;

ALTER TABLE "repayment_reversals" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "repayment_reversals" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_isolation ON "repayment_reversals";
CREATE POLICY tenant_isolation ON "repayment_reversals"
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

DO $$
BEGIN
  IF to_regclass('public.permissions') IS NULL THEN
    RETURN;
  END IF;

  INSERT INTO "permissions" ("permission_id", "description", "created_at")
  VALUES ('repayment.reverse', 'Request and approve repayment reversals (finance maker-checker)', NOW())
  ON CONFLICT ("permission_id") DO NOTHING;

  IF to_regclass('public.role_permissions') IS NOT NULL THEN
    INSERT INTO "role_permissions" ("role", "permission_id", "created_at")
    SELECT g.role, g.permission_id, NOW()
    FROM (VALUES ('finance', 'repayment.reverse'), ('investor', 'loan.view'),
                 ('investor', 'loan.approve'), ('investor', 'loan.reject')) AS g(role, permission_id)
    WHERE EXISTS (SELECT 1 FROM "permissions" p WHERE p.permission_id = g.permission_id)
    ON CONFLICT ("role", "permission_id") DO NOTHING;
  END IF;

  IF to_regclass('public.tenant_role_permissions') IS NOT NULL AND to_regclass('public.tenant_roles') IS NOT NULL THEN
    INSERT INTO "tenant_role_permissions" ("tenant_id", "role", "permission_id", "created_at")
    SELECT tr.tenant_id, tr.role, g.permission_id, NOW()
    FROM "tenant_roles" tr
    JOIN (VALUES ('finance', 'repayment.reverse'), ('investor', 'loan.view'),
                 ('investor', 'loan.approve'), ('investor', 'loan.reject')) AS g(role, permission_id)
      ON g.role = tr.role
    WHERE EXISTS (SELECT 1 FROM "permissions" p WHERE p.permission_id = g.permission_id)
    ON CONFLICT ("tenant_id", "role", "permission_id") DO NOTHING;
  END IF;
END $$;
