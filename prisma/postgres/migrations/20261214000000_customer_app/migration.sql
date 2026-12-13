-- Migration: 20261214000000_customer_app
--
-- Business decisions (user, 2026-12-14): customers sign in to the customer app with
-- a one-time staff-issued activation code and then a PIN (hashes only). Customers
-- request repeat loans; the officer in charge recommends or declines, and the branch
-- manager approves and disburses the resulting loan.
--
-- Additive: client_app_accounts, customer_loan_requests, both with forced RLS.
-- Rollback: rollback.sql in this directory.

-- CreateTable
CREATE TABLE "client_app_accounts" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "client_id" INTEGER NOT NULL,
    "phone" TEXT NOT NULL,
    "pin_hash" TEXT,
    "status" TEXT NOT NULL DEFAULT 'invited',
    "activation_code_hash" TEXT,
    "activation_expires_at" TIMESTAMPTZ(3),
    "failed_attempts" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(3),
    "token_version" INTEGER NOT NULL DEFAULT 0,
    "invited_by_user_id" INTEGER NOT NULL,
    "activated_at" TIMESTAMPTZ(3),
    "last_login_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "client_app_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_loan_requests" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "client_id" INTEGER NOT NULL,
    "branch_id" INTEGER,
    "officer_id" INTEGER,
    "product_id" INTEGER,
    "requested_principal" DECIMAL(18,4) NOT NULL,
    "requested_term_weeks" INTEGER NOT NULL,
    "max_eligible_principal" DECIMAL(18,4) NOT NULL,
    "purpose" TEXT,
    "status" TEXT NOT NULL DEFAULT 'submitted',
    "reviewed_by_user_id" INTEGER,
    "review_note" TEXT,
    "reviewed_at" TIMESTAMPTZ(3),
    "loan_id" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "customer_loan_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "uq_client_app_accounts_tenant_client" ON "client_app_accounts"("tenant_id", "client_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_client_app_accounts_tenant_phone" ON "client_app_accounts"("tenant_id", "phone");

-- CreateIndex
CREATE INDEX "idx_customer_loan_requests_tenant_status" ON "customer_loan_requests"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "idx_customer_loan_requests_client_id" ON "customer_loan_requests"("client_id");

-- CreateIndex
CREATE INDEX "idx_customer_loan_requests_tenant_officer" ON "customer_loan_requests"("tenant_id", "officer_id");

-- AddForeignKey
ALTER TABLE "client_app_accounts" ADD CONSTRAINT "client_app_accounts_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customer_loan_requests" ADD CONSTRAINT "customer_loan_requests_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Tenant isolation, same policy as every other tenant table.
ALTER TABLE "client_app_accounts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "client_app_accounts" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "client_app_accounts"
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));

ALTER TABLE "customer_loan_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "customer_loan_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "customer_loan_requests"
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true));
