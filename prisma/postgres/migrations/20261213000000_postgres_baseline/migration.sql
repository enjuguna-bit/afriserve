-- Postgres baseline (2026-12-13)
--
-- Replaces the earlier Postgres migration history, which mixed in SQLite SQL
-- (SQLite auto-increment keys, SQLite date functions, table rebuilds) and could not be applied to
-- a fresh Postgres database. The old files are archived, unchanged, in
-- prisma/postgres/migrations-archive-2026-12-13/.
--
-- Part 1 is the schema generated from prisma/postgres/schema.prisma.
-- Part 2 replays, in their original order, every statement from the archived
-- migrations that Postgres accepts on top of Part 1: row-level security,
-- check constraints, triggers and seed rows (permissions, role permissions,
-- GL accounts, default tenant and organization, approval roles). Seed INSERTs
-- from SQLite-style files were translated (SQLite 'now' timestamps -> NOW()).
-- Left out: SQLite-only abort triggers, SQLite table rebuilds, and
-- data backfills that only apply to databases with existing rows.
--
-- Apply only to an empty database. Rollback: there is no down migration for a
-- baseline; drop the database (or restore its backup) and redeploy the
-- previous commit (git tag pre-postgres-rebaseline-2026-12-13).

-- ════ Part 1: schema from prisma/postgres/schema.prisma ════
-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "users" (
    "id" SERIAL NOT NULL,
    "full_name" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "password_hash" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "is_active" INTEGER NOT NULL DEFAULT 1,
    "deactivated_at" TIMESTAMPTZ(3),
    "failed_login_attempts" INTEGER NOT NULL DEFAULT 0,
    "locked_until" TIMESTAMPTZ(3),
    "token_version" INTEGER NOT NULL DEFAULT 0,
    "branch_id" INTEGER,
    "primary_region_id" INTEGER,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "organization_id" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "user_roles" (
    "user_id" INTEGER NOT NULL,
    "role" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "user_roles_pkey" PRIMARY KEY ("user_id","role")
);

-- CreateTable
CREATE TABLE "permissions" (
    "permission_id" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "permissions_pkey" PRIMARY KEY ("permission_id")
);

-- CreateTable
CREATE TABLE "role_permissions" (
    "role" TEXT NOT NULL,
    "permission_id" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "role_permissions_pkey" PRIMARY KEY ("role","permission_id")
);

-- CreateTable
CREATE TABLE "user_custom_permissions" (
    "user_id" INTEGER NOT NULL,
    "permission_id" TEXT NOT NULL,
    "granted_at" TIMESTAMPTZ(3) NOT NULL,
    "granted_by_user_id" INTEGER,

    CONSTRAINT "user_custom_permissions_pkey" PRIMARY KEY ("user_id","permission_id")
);

-- CreateTable
CREATE TABLE "tenant_roles" (
    "tenant_id" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "description" TEXT NOT NULL DEFAULT '',
    "base_role" TEXT NOT NULL,
    "branch_assignment" TEXT NOT NULL DEFAULT 'prohibited',
    "scope_priority" INTEGER NOT NULL DEFAULT 3,
    "is_system" INTEGER NOT NULL DEFAULT 0,
    "is_protected" INTEGER NOT NULL DEFAULT 0,
    "is_active" INTEGER NOT NULL DEFAULT 1,
    "created_by_user_id" INTEGER,
    "updated_by_user_id" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tenant_roles_pkey" PRIMARY KEY ("tenant_id","role")
);

-- CreateTable
CREATE TABLE "tenant_role_permissions" (
    "tenant_id" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "permission_id" TEXT NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_by_user_id" INTEGER,

    CONSTRAINT "tenant_role_permissions_pkey" PRIMARY KEY ("tenant_id","role","permission_id")
);

-- CreateTable
CREATE TABLE "tenants" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tenants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "domain_events" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "event_type" TEXT NOT NULL,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" INTEGER,
    "payload_json" TEXT NOT NULL,
    "metadata_json" TEXT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "attempt_count" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "published_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "domain_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "schema_migrations" (
    "id" TEXT NOT NULL,
    "applied_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "schema_migrations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "headquarters" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "location" TEXT,
    "contact_phone" TEXT,
    "contact_email" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "headquarters_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "regions" (
    "id" SERIAL NOT NULL,
    "hq_id" INTEGER NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "is_active" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "regions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "branches" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "location_address" TEXT NOT NULL,
    "county" TEXT NOT NULL,
    "town" TEXT NOT NULL,
    "contact_phone" TEXT,
    "contact_email" TEXT,
    "region_id" INTEGER NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "is_active" INTEGER NOT NULL DEFAULT 1,
    "organization_id" INTEGER,
    "ownership_source" TEXT,
    "created_by_user_id" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "branches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "area_manager_branch_assignments" (
    "user_id" INTEGER NOT NULL,
    "branch_id" INTEGER NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "area_manager_branch_assignments_pkey" PRIMARY KEY ("user_id","branch_id")
);

-- CreateTable
CREATE TABLE "hierarchy_events" (
    "id" SERIAL NOT NULL,
    "event_type" TEXT NOT NULL,
    "scope_level" TEXT NOT NULL,
    "region_id" INTEGER,
    "branch_id" INTEGER,
    "actor_user_id" INTEGER,
    "details" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "hierarchy_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clients" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "full_name" TEXT NOT NULL,
    "phone" TEXT,
    "national_id" TEXT,
    "is_active" INTEGER NOT NULL DEFAULT 1,
    "deleted_at" TIMESTAMPTZ(3),
    "branch_id" INTEGER,
    "created_by_user_id" INTEGER,
    "kra_pin" TEXT,
    "photo_url" TEXT,
    "photo_metadata_json" TEXT,
    "id_document_url" TEXT,
    "kyc_status" TEXT NOT NULL DEFAULT 'pending',
    "onboarding_status" TEXT NOT NULL DEFAULT 'registered',
    "fee_payment_status" TEXT NOT NULL DEFAULT 'unpaid',
    "fees_paid_at" TIMESTAMPTZ(3),
    "next_of_kin_name" TEXT,
    "next_of_kin_phone" TEXT,
    "next_of_kin_relation" TEXT,
    "business_type" TEXT,
    "business_years" INTEGER,
    "business_location" TEXT,
    "residential_address" TEXT,
    "latitude" DOUBLE PRECISION,
    "longitude" DOUBLE PRECISION,
    "location_accuracy_meters" DOUBLE PRECISION,
    "location_captured_at" TIMESTAMPTZ(3),
    "officer_id" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3),

    CONSTRAINT "clients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loan_products" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "name" TEXT NOT NULL,
    "interest_rate" DECIMAL(18,4) NOT NULL,
    "interest_accrual_method" TEXT NOT NULL DEFAULT 'upfront',
    "registration_fee" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "processing_fee" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "penalty_rate_daily" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "penalty_flat_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "penalty_grace_days" INTEGER NOT NULL DEFAULT 0,
    "penalty_cap_amount" DECIMAL(18,4),
    "penalty_compounding_method" TEXT NOT NULL DEFAULT 'simple',
    "penalty_base_amount" TEXT NOT NULL DEFAULT 'installment_outstanding',
    "penalty_cap_percent_of_outstanding" DECIMAL(18,4),
    "pricing_strategy" TEXT NOT NULL DEFAULT 'flat_rate',
    "pricing_config" TEXT,
    "min_principal" DECIMAL(18,4) NOT NULL DEFAULT 1,
    "max_principal" DECIMAL(18,4) NOT NULL DEFAULT 1000000,
    "min_term_weeks" INTEGER NOT NULL,
    "max_term_weeks" INTEGER NOT NULL,
    "minimum_guarantors" INTEGER NOT NULL DEFAULT 1,
    "minimum_collaterals" INTEGER NOT NULL DEFAULT 2,
    "max_graduated_principal" DECIMAL(18,4),
    "is_active" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3),

    CONSTRAINT "loan_products_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loans" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "client_id" INTEGER NOT NULL,
    "product_id" INTEGER,
    "branch_id" INTEGER,
    "created_by_user_id" INTEGER,
    "principal" DECIMAL(18,4) NOT NULL,
    "interest_rate" DECIMAL(18,4) NOT NULL,
    "term_months" INTEGER NOT NULL,
    "term_weeks" INTEGER,
    "registration_fee" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "processing_fee" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3),
    "disbursed_at" TIMESTAMPTZ(3),
    "status" TEXT NOT NULL DEFAULT 'pending_approval',
    "officer_id" INTEGER,
    "recovery_officer_id" INTEGER,
    "disbursed_by_user_id" INTEGER,
    "disbursement_note" TEXT,
    "approved_by_user_id" INTEGER,
    "approved_at" TIMESTAMPTZ(3),
    "rejected_by_user_id" INTEGER,
    "rejected_at" TIMESTAMPTZ(3),
    "rejection_reason" TEXT,
    "archived_at" TIMESTAMPTZ(3),
    "written_off_at" TIMESTAMPTZ(3),
    "expected_total" DECIMAL(18,4) NOT NULL,
    "repaid_total" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "balance" DECIMAL(18,4) NOT NULL,
    "external_reference" TEXT,
    "purpose" TEXT,
    "required_guarantors_snapshot" INTEGER NOT NULL DEFAULT 1,
    "required_collaterals_snapshot" INTEGER NOT NULL DEFAULT 2,

    CONSTRAINT "loans_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "repayments" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "loan_id" INTEGER NOT NULL,
    "recorded_by_user_id" INTEGER,
    "amount" DECIMAL(18,4) NOT NULL,
    "applied_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "penalty_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "interest_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "principal_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "overpayment_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "paid_at" TIMESTAMPTZ(3) NOT NULL,
    "note" TEXT,
    "payment_channel" TEXT NOT NULL DEFAULT 'manual',
    "payment_provider" TEXT,
    "external_receipt" TEXT,
    "external_reference" TEXT,
    "payer_phone" TEXT,

    CONSTRAINT "repayments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "repayment_reversals" (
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

-- CreateTable
CREATE TABLE "client_identity_change_requests" (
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

-- CreateTable
CREATE TABLE "tenant_loan_approval_limits" (
    "tenant_id" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "max_principal" DECIMAL(18,4) NOT NULL,
    "updated_by_user_id" INTEGER,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "tenant_loan_approval_limits_pkey" PRIMARY KEY ("tenant_id","role")
);

-- CreateTable
CREATE TABLE "mobile_money_c2b_events" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "provider" TEXT NOT NULL,
    "external_receipt" TEXT NOT NULL,
    "account_reference" TEXT NOT NULL,
    "payer_phone" TEXT,
    "amount" DECIMAL(18,4) NOT NULL,
    "paid_at" TIMESTAMPTZ(3) NOT NULL,
    "payload_json" TEXT,
    "status" TEXT NOT NULL DEFAULT 'received',
    "loan_id" INTEGER,
    "repayment_id" INTEGER,
    "reconciliation_note" TEXT,
    "reconciled_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "mobile_money_c2b_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mobile_money_b2c_disbursements" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "request_id" TEXT NOT NULL,
    "loan_id" INTEGER NOT NULL,
    "provider" TEXT NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "phone_number" TEXT NOT NULL,
    "account_reference" TEXT NOT NULL,
    "narration" TEXT,
    "initiated_by_user_id" INTEGER,
    "provider_request_id" TEXT,
    "provider_response_json" TEXT,
    "status" TEXT NOT NULL,
    "failure_reason" TEXT,
    "reversal_attempts" INTEGER NOT NULL DEFAULT 0,
    "reversal_last_requested_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mobile_money_b2c_disbursements_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loan_disbursement_tranches" (
    "id" SERIAL NOT NULL,
    "loan_id" INTEGER NOT NULL,
    "tranche_number" INTEGER NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "disbursed_at" TIMESTAMPTZ(3) NOT NULL,
    "disbursed_by_user_id" INTEGER,
    "note" TEXT,
    "is_final" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "loan_disbursement_tranches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loan_interest_profiles" (
    "loan_id" INTEGER NOT NULL,
    "accrual_method" TEXT NOT NULL DEFAULT 'upfront',
    "accrual_basis" TEXT NOT NULL DEFAULT 'flat',
    "accrual_start_at" TIMESTAMPTZ(3),
    "maturity_at" TIMESTAMPTZ(3),
    "total_contractual_interest" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "accrued_interest" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "last_accrual_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "loan_interest_profiles_pkey" PRIMARY KEY ("loan_id")
);

-- CreateTable
CREATE TABLE "loan_interest_accrual_events" (
    "id" SERIAL NOT NULL,
    "loan_id" INTEGER NOT NULL,
    "accrual_date" TIMESTAMPTZ(3) NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "days_accrued" INTEGER NOT NULL DEFAULT 0,
    "balance_snapshot" DECIMAL(18,4),
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "loan_interest_accrual_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loan_contract_versions" (
    "id" SERIAL NOT NULL,
    "loan_id" INTEGER NOT NULL,
    "version_number" INTEGER NOT NULL,
    "event_type" TEXT NOT NULL,
    "principal" DECIMAL(18,4) NOT NULL,
    "interest_rate" DECIMAL(18,4) NOT NULL,
    "term_weeks" INTEGER NOT NULL,
    "expected_total" DECIMAL(18,4) NOT NULL,
    "repaid_total" DECIMAL(18,4) NOT NULL,
    "balance" DECIMAL(18,4) NOT NULL,
    "snapshot_json" TEXT,
    "note" TEXT,
    "created_by_user_id" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "loan_contract_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loan_underwriting_assessments" (
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "loan_id" INTEGER NOT NULL,
    "client_id" INTEGER NOT NULL,
    "branch_id" INTEGER,
    "principal" DECIMAL(18,4) NOT NULL,
    "expected_total" DECIMAL(18,4) NOT NULL,
    "balance" DECIMAL(18,4) NOT NULL,
    "term_weeks" INTEGER NOT NULL,
    "guarantor_count" INTEGER NOT NULL DEFAULT 0,
    "collateral_count" INTEGER NOT NULL DEFAULT 0,
    "support_income_total" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "estimated_weekly_installment" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "estimated_monthly_installment" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "repayment_to_support_income_ratio" DECIMAL(18,4),
    "collateral_value_total" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "collateral_coverage_ratio" DECIMAL(18,4),
    "guarantee_amount_total" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "guarantee_coverage_ratio" DECIMAL(18,4),
    "business_years" INTEGER,
    "kyc_status" TEXT NOT NULL DEFAULT 'pending',
    "risk_band" TEXT NOT NULL DEFAULT 'medium',
    "policy_decision" TEXT NOT NULL DEFAULT 'manual_review',
    "flags_json" TEXT,
    "assessment_json" TEXT,
    "override_decision" TEXT,
    "override_reason" TEXT,
    "assessed_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "loan_underwriting_assessments_pkey" PRIMARY KEY ("loan_id")
);

-- CreateTable
CREATE TABLE "loan_installments" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "loan_id" INTEGER NOT NULL,
    "installment_number" INTEGER NOT NULL,
    "due_date" TIMESTAMPTZ(3) NOT NULL,
    "amount_due" DECIMAL(18,4) NOT NULL,
    "amount_paid" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "penalty_amount_accrued" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "penalty_last_applied_at" TIMESTAMPTZ(3),
    "penalty_rate_daily" DECIMAL(18,4),
    "penalty_flat_amount" DECIMAL(18,4),
    "penalty_grace_days" INTEGER,
    "penalty_cap_amount" DECIMAL(18,4),
    "penalty_compounding_method" TEXT,
    "penalty_base_amount" TEXT,
    "penalty_cap_percent_of_outstanding" DECIMAL(18,4),
    "status" TEXT NOT NULL DEFAULT 'pending',
    "paid_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "loan_installments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "collection_actions" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "loan_id" INTEGER NOT NULL,
    "branch_id" INTEGER,
    "installment_id" INTEGER,
    "action_type" TEXT NOT NULL,
    "action_note" TEXT,
    "promise_date" TIMESTAMPTZ(3),
    "promise_amount" DECIMAL(18,4),
    "next_follow_up_date" TIMESTAMPTZ(3),
    "action_status" TEXT NOT NULL DEFAULT 'open',
    "created_by_user_id" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "collection_actions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "transactions" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "loan_id" INTEGER,
    "client_id" INTEGER,
    "branch_id" INTEGER,
    "tx_type" TEXT NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL,
    "note" TEXT,

    CONSTRAINT "transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "approval_requests" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "request_type" TEXT NOT NULL,
    "target_type" TEXT NOT NULL DEFAULT 'loan',
    "target_id" INTEGER NOT NULL,
    "loan_id" INTEGER NOT NULL,
    "branch_id" INTEGER,
    "requested_by_user_id" INTEGER NOT NULL,
    "checker_user_id" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "request_payload" TEXT NOT NULL,
    "request_note" TEXT,
    "review_note" TEXT,
    "requested_at" TIMESTAMPTZ(3) NOT NULL,
    "reviewed_at" TIMESTAMPTZ(3),
    "approved_at" TIMESTAMPTZ(3),
    "rejected_at" TIMESTAMPTZ(3),
    "executed_at" TIMESTAMPTZ(3),
    "expires_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "approval_requests_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "capital_transactions" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "transaction_type" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "amount" DECIMAL(18,4) NOT NULL,
    "currency" TEXT NOT NULL DEFAULT 'KES',
    "submitted_by_user_id" INTEGER NOT NULL,
    "submitted_by_role" TEXT NOT NULL,
    "branch_id" INTEGER,
    "approved_by_user_id" INTEGER,
    "approved_at" TIMESTAMPTZ(3),
    "rejected_by_user_id" INTEGER,
    "rejected_at" TIMESTAMPTZ(3),
    "rejection_reason" TEXT,
    "cashflow_net_at_submission" DECIMAL(18,4),
    "cashflow_override_note" TEXT,
    "gl_journal_id" INTEGER,
    "reference" TEXT,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "capital_transactions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gl_accounts" (
    "id" SERIAL NOT NULL,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "account_type" TEXT NOT NULL,
    "is_contra" INTEGER NOT NULL DEFAULT 0,
    "is_active" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "gl_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gl_journals" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "reference_type" TEXT NOT NULL,
    "reference_id" INTEGER,
    "loan_id" INTEGER,
    "client_id" INTEGER,
    "branch_id" INTEGER,
    "base_currency" TEXT NOT NULL DEFAULT 'KES',
    "transaction_currency" TEXT NOT NULL DEFAULT 'KES',
    "exchange_rate" DECIMAL(18,4) NOT NULL DEFAULT 1,
    "fx_rate_source" TEXT,
    "fx_rate_timestamp" TIMESTAMPTZ(3),
    "description" TEXT NOT NULL,
    "note" TEXT,
    "posted_by_user_id" INTEGER,
    "total_debit" DECIMAL(18,4) NOT NULL,
    "total_credit" DECIMAL(18,4) NOT NULL,
    "posted_at" TIMESTAMPTZ(3) NOT NULL,
    "external_reference_id" TEXT,

    CONSTRAINT "gl_journals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gl_entries" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "journal_id" INTEGER NOT NULL,
    "account_id" INTEGER NOT NULL,
    "side" TEXT NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "transaction_amount" DECIMAL(18,4),
    "transaction_currency" TEXT,
    "coa_version_id" INTEGER,
    "coa_account_code" TEXT,
    "coa_account_name" TEXT,
    "memo" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "gl_entries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gl_fx_rates" (
    "id" SERIAL NOT NULL,
    "base_currency" TEXT NOT NULL,
    "quote_currency" TEXT NOT NULL,
    "rate" DECIMAL(18,4) NOT NULL,
    "source" TEXT NOT NULL,
    "quoted_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by_user_id" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "gl_fx_rates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gl_period_locks" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "batch_run_id" INTEGER,
    "lock_type" TEXT NOT NULL,
    "lock_date" TIMESTAMPTZ(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'locked',
    "note" TEXT,
    "locked_by_user_id" INTEGER,
    "locked_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "gl_period_locks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gl_batch_runs" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "batch_type" TEXT NOT NULL,
    "effective_date" TIMESTAMPTZ(3) NOT NULL,
    "status" TEXT NOT NULL,
    "started_at" TIMESTAMPTZ(3) NOT NULL,
    "completed_at" TIMESTAMPTZ(3),
    "triggered_by_user_id" INTEGER,
    "summary_json" TEXT,
    "error_message" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "gl_batch_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gl_accounting_batches" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "batch_type" TEXT NOT NULL,
    "effective_date" TIMESTAMPTZ(3) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "triggered_by_user_id" INTEGER,
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "gl_accounting_batches_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gl_balance_snapshots" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "batch_run_id" INTEGER,
    "snapshot_date" TIMESTAMPTZ(3) NOT NULL,
    "account_id" INTEGER NOT NULL,
    "branch_id" INTEGER,
    "currency" TEXT NOT NULL,
    "debit_total" DECIMAL(18,4) NOT NULL,
    "credit_total" DECIMAL(18,4) NOT NULL,
    "net_balance" DECIMAL(18,4) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "gl_balance_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gl_trial_balance_snapshots" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "batch_run_id" INTEGER,
    "snapshot_date" TIMESTAMPTZ(3) NOT NULL,
    "branch_id" INTEGER,
    "currency" TEXT NOT NULL,
    "total_debit" DECIMAL(18,4) NOT NULL,
    "total_credit" DECIMAL(18,4) NOT NULL,
    "balanced" INTEGER NOT NULL DEFAULT 1,
    "row_count" INTEGER NOT NULL DEFAULT 0,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "gl_trial_balance_snapshots_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gl_coa_versions" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "version_code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "effective_from" TIMESTAMPTZ(3),
    "effective_to" TIMESTAMPTZ(3),
    "parent_version_id" INTEGER,
    "notes" TEXT,
    "created_by_user_id" INTEGER,
    "activated_by_user_id" INTEGER,
    "activated_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "gl_coa_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gl_coa_accounts" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "coa_version_id" INTEGER NOT NULL,
    "base_account_id" INTEGER,
    "code" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "account_type" TEXT NOT NULL,
    "is_contra" INTEGER NOT NULL DEFAULT 0,
    "is_posting_allowed" INTEGER NOT NULL DEFAULT 1,
    "is_active" INTEGER NOT NULL DEFAULT 1,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "gl_coa_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gl_suspense_cases" (
    "id" SERIAL NOT NULL,
    "external_reference" TEXT,
    "source_channel" TEXT,
    "status" TEXT NOT NULL DEFAULT 'open',
    "description" TEXT,
    "branch_id" INTEGER,
    "client_id" INTEGER,
    "loan_id" INTEGER,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "transaction_currency" TEXT NOT NULL DEFAULT 'KES',
    "transaction_amount" DECIMAL(18,4) NOT NULL,
    "transaction_amount_remaining" DECIMAL(18,4) NOT NULL,
    "book_currency" TEXT NOT NULL DEFAULT 'KES',
    "book_amount" DECIMAL(18,4) NOT NULL,
    "book_amount_remaining" DECIMAL(18,4) NOT NULL,
    "opening_fx_rate" DECIMAL(18,4) NOT NULL DEFAULT 1,
    "received_at" TIMESTAMPTZ(3) NOT NULL,
    "created_by_user_id" INTEGER,
    "resolved_by_user_id" INTEGER,
    "resolved_at" TIMESTAMPTZ(3),
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "gl_suspense_cases_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gl_suspense_allocations" (
    "id" SERIAL NOT NULL,
    "suspense_case_id" INTEGER NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "journal_id" INTEGER NOT NULL,
    "target_account_code" TEXT NOT NULL,
    "allocated_transaction_amount" DECIMAL(18,4) NOT NULL,
    "carrying_book_amount" DECIMAL(18,4) NOT NULL,
    "settled_book_amount" DECIMAL(18,4) NOT NULL,
    "fx_difference_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "transaction_currency" TEXT NOT NULL,
    "book_currency" TEXT NOT NULL,
    "fx_rate" DECIMAL(18,4) NOT NULL DEFAULT 1,
    "note" TEXT,
    "allocated_by_user_id" INTEGER,
    "allocated_at" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "gl_suspense_allocations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "password_resets" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "user_id" INTEGER NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "password_resets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "user_id" INTEGER,
    "action" TEXT NOT NULL,
    "target_type" TEXT,
    "target_id" INTEGER,
    "details" TEXT,
    "ip_address" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "guarantors" (
    "id" SERIAL NOT NULL,
    "full_name" TEXT NOT NULL,
    "phone" TEXT,
    "national_id" TEXT,
    "physical_address" TEXT,
    "occupation" TEXT,
    "employer_name" TEXT,
    "monthly_income" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "guarantee_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "id_document_url" TEXT,
    "is_active" INTEGER NOT NULL DEFAULT 1,
    "client_id" INTEGER,
    "branch_id" INTEGER,
    "created_by_user_id" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',

    CONSTRAINT "guarantors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loan_guarantors" (
    "id" SERIAL NOT NULL,
    "loan_id" INTEGER NOT NULL,
    "guarantor_id" INTEGER NOT NULL,
    "guarantee_amount" DECIMAL(18,4) NOT NULL DEFAULT 0,
    "relationship_to_client" TEXT,
    "liability_type" TEXT NOT NULL DEFAULT 'individual',
    "note" TEXT,
    "created_by_user_id" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',

    CONSTRAINT "loan_guarantors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "collateral_assets" (
    "id" SERIAL NOT NULL,
    "asset_type" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "estimated_value" DECIMAL(18,4) NOT NULL,
    "ownership_type" TEXT NOT NULL DEFAULT 'client',
    "owner_name" TEXT,
    "owner_national_id" TEXT,
    "registration_number" TEXT,
    "logbook_number" TEXT,
    "title_number" TEXT,
    "location_details" TEXT,
    "valuation_date" TIMESTAMPTZ(3),
    "document_url" TEXT,
    "image_urls_json" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "client_id" INTEGER,
    "branch_id" INTEGER,
    "created_by_user_id" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',

    CONSTRAINT "collateral_assets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loan_collaterals" (
    "id" SERIAL NOT NULL,
    "loan_id" INTEGER NOT NULL,
    "collateral_asset_id" INTEGER NOT NULL,
    "forced_sale_value" DECIMAL(18,4),
    "lien_rank" INTEGER NOT NULL DEFAULT 1,
    "note" TEXT,
    "created_by_user_id" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',

    CONSTRAINT "loan_collaterals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_profile_versions" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "client_id" INTEGER NOT NULL,
    "version_number" INTEGER NOT NULL,
    "based_on_refresh_id" INTEGER,
    "snapshot_json" TEXT NOT NULL,
    "note" TEXT,
    "created_by_user_id" INTEGER,
    "approved_by_user_id" INTEGER,
    "effective_from" TIMESTAMPTZ(3) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "client_profile_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_profile_refreshes" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "client_id" INTEGER NOT NULL,
    "based_on_version_id" INTEGER,
    "based_on_version_number" INTEGER,
    "approved_version_id" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'draft',
    "priority_status" TEXT NOT NULL DEFAULT 'normal',
    "requested_by_user_id" INTEGER,
    "assigned_to_user_id" INTEGER,
    "submitted_by_user_id" INTEGER,
    "reviewed_by_user_id" INTEGER,
    "requested_note" TEXT,
    "submission_note" TEXT,
    "review_note" TEXT,
    "locked_fields_json" TEXT,
    "editable_fields_json" TEXT,
    "active_snapshot_json" TEXT NOT NULL,
    "draft_snapshot_json" TEXT NOT NULL,
    "requested_at" TIMESTAMPTZ(3) NOT NULL,
    "submitted_at" TIMESTAMPTZ(3),
    "reviewed_at" TIMESTAMPTZ(3),
    "approved_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,
    "pushback_count" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "client_profile_refreshes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_profile_refresh_events" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "refresh_id" INTEGER NOT NULL,
    "event_type" TEXT NOT NULL,
    "field_path" TEXT,
    "actor_user_id" INTEGER,
    "previous_value_json" TEXT,
    "next_value_json" TEXT,
    "reason" TEXT,
    "gps_latitude" DOUBLE PRECISION,
    "gps_longitude" DOUBLE PRECISION,
    "gps_accuracy_meters" DOUBLE PRECISION,
    "device_captured_at" TIMESTAMPTZ(3),
    "metadata_json" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "client_profile_refresh_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "client_profile_refresh_feedback" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "refresh_id" INTEGER NOT NULL,
    "field_path" TEXT NOT NULL,
    "reason_code" TEXT,
    "comment" TEXT,
    "flagged_by_user_id" INTEGER,
    "resolved_by_user_id" INTEGER,
    "flagged_at" TIMESTAMPTZ(3) NOT NULL,
    "resolved_at" TIMESTAMPTZ(3),
    "status" TEXT NOT NULL DEFAULT 'open',

    CONSTRAINT "client_profile_refresh_feedback_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "repayment_idempotency_keys" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "loan_id" INTEGER NOT NULL,
    "client_idempotency_key" TEXT NOT NULL,
    "repayment_id" INTEGER,
    "request_amount" DECIMAL(18,4) NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "repayment_idempotency_keys_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "loan_overpayment_credits" (
    "id" SERIAL NOT NULL,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "loan_id" INTEGER NOT NULL,
    "client_id" INTEGER,
    "branch_id" INTEGER,
    "repayment_id" INTEGER NOT NULL,
    "amount" DECIMAL(18,4) NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "note" TEXT,
    "created_at" TIMESTAMPTZ(3) NOT NULL,
    "updated_at" TIMESTAMPTZ(3) NOT NULL,

    CONSTRAINT "loan_overpayment_credits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "organizations" (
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

    CONSTRAINT "organizations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "branch_ownership_events" (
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

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "users_branch_id_idx" ON "users"("branch_id");

-- CreateIndex
CREATE INDEX "users_primary_region_id_idx" ON "users"("primary_region_id");

-- CreateIndex
CREATE INDEX "users_tenant_id_idx" ON "users"("tenant_id");

-- CreateIndex
CREATE INDEX "idx_users_role_active" ON "users"("role", "is_active");

-- CreateIndex
CREATE INDEX "idx_users_organization_id" ON "users"("organization_id");

-- CreateIndex
CREATE INDEX "idx_user_roles_user_id" ON "user_roles"("user_id");

-- CreateIndex
CREATE INDEX "idx_user_roles_role" ON "user_roles"("role");

-- CreateIndex
CREATE INDEX "role_permissions_permission_id_idx" ON "role_permissions"("permission_id");

-- CreateIndex
CREATE INDEX "user_custom_permissions_permission_id_idx" ON "user_custom_permissions"("permission_id");

-- CreateIndex
CREATE INDEX "user_custom_permissions_granted_by_user_id_idx" ON "user_custom_permissions"("granted_by_user_id");

-- CreateIndex
CREATE INDEX "idx_tenant_roles_active" ON "tenant_roles"("tenant_id", "is_active", "role");

-- CreateIndex
CREATE INDEX "idx_tenant_role_permissions_lookup" ON "tenant_role_permissions"("tenant_id", "role");

-- CreateIndex
CREATE INDEX "idx_domain_events_status_id" ON "domain_events"("status", "id");

-- CreateIndex
CREATE INDEX "idx_domain_events_tenant_status" ON "domain_events"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "idx_domain_events_tenant_status_id" ON "domain_events"("tenant_id", "status", "id");

-- CreateIndex
CREATE INDEX "idx_domain_events_type_created_at" ON "domain_events"("event_type", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "headquarters_code_key" ON "headquarters"("code");

-- CreateIndex
CREATE UNIQUE INDEX "regions_name_key" ON "regions"("name");

-- CreateIndex
CREATE UNIQUE INDEX "regions_code_key" ON "regions"("code");

-- CreateIndex
CREATE INDEX "regions_hq_id_idx" ON "regions"("hq_id");

-- CreateIndex
CREATE UNIQUE INDEX "branches_code_key" ON "branches"("code");

-- CreateIndex
CREATE INDEX "branches_region_id_idx" ON "branches"("region_id");

-- CreateIndex
CREATE INDEX "branches_tenant_id_idx" ON "branches"("tenant_id");

-- CreateIndex
CREATE INDEX "idx_branches_organization_id" ON "branches"("organization_id");

-- CreateIndex
CREATE INDEX "idx_branches_tenant_region_id" ON "branches"("tenant_id", "region_id");

-- CreateIndex
CREATE INDEX "area_manager_branch_assignments_branch_id_idx" ON "area_manager_branch_assignments"("branch_id");

-- CreateIndex
CREATE INDEX "hierarchy_events_region_id_idx" ON "hierarchy_events"("region_id");

-- CreateIndex
CREATE INDEX "hierarchy_events_branch_id_idx" ON "hierarchy_events"("branch_id");

-- CreateIndex
CREATE INDEX "hierarchy_events_actor_user_id_idx" ON "hierarchy_events"("actor_user_id");

-- CreateIndex
CREATE INDEX "clients_branch_id_idx" ON "clients"("branch_id");

-- CreateIndex
CREATE INDEX "clients_created_by_user_id_idx" ON "clients"("created_by_user_id");

-- CreateIndex
CREATE INDEX "idx_clients_officer_id" ON "clients"("officer_id");

-- CreateIndex
CREATE INDEX "idx_clients_kyc_status" ON "clients"("kyc_status");

-- CreateIndex
CREATE INDEX "idx_clients_onboarding_status" ON "clients"("onboarding_status");

-- CreateIndex
CREATE INDEX "idx_clients_fee_payment_status" ON "clients"("fee_payment_status");

-- CreateIndex
CREATE INDEX "idx_clients_branch_created_at" ON "clients"("branch_id", "created_at");

-- CreateIndex
CREATE INDEX "idx_clients_tenant_id" ON "clients"("tenant_id");

-- CreateIndex
CREATE INDEX "idx_clients_tenant_branch" ON "clients"("tenant_id", "branch_id");

-- CreateIndex
CREATE INDEX "idx_clients_tenant_officer" ON "clients"("tenant_id", "officer_id");

-- CreateIndex
CREATE INDEX "idx_clients_tenant_branch_created_at" ON "clients"("tenant_id", "branch_id", "created_at");

-- CreateIndex
CREATE INDEX "loan_products_tenant_id_idx" ON "loan_products"("tenant_id");

-- CreateIndex
CREATE INDEX "loans_client_id_idx" ON "loans"("client_id");

-- CreateIndex
CREATE INDEX "loans_product_id_idx" ON "loans"("product_id");

-- CreateIndex
CREATE INDEX "loans_branch_id_idx" ON "loans"("branch_id");

-- CreateIndex
CREATE INDEX "loans_created_by_user_id_idx" ON "loans"("created_by_user_id");

-- CreateIndex
CREATE INDEX "idx_loans_officer_id" ON "loans"("officer_id");

-- CreateIndex
CREATE INDEX "loans_disbursed_by_user_id_idx" ON "loans"("disbursed_by_user_id");

-- CreateIndex
CREATE INDEX "loans_approved_by_user_id_idx" ON "loans"("approved_by_user_id");

-- CreateIndex
CREATE INDEX "loans_rejected_by_user_id_idx" ON "loans"("rejected_by_user_id");

-- CreateIndex
CREATE INDEX "idx_loans_external_reference" ON "loans"("external_reference");

-- CreateIndex
CREATE INDEX "idx_loans_status" ON "loans"("status");

-- CreateIndex
CREATE INDEX "idx_loans_created_at" ON "loans"("created_at");

-- CreateIndex
CREATE INDEX "idx_loans_branch_status" ON "loans"("branch_id", "status");

-- CreateIndex
CREATE INDEX "idx_loans_branch_disbursed_at" ON "loans"("branch_id", "disbursed_at");

-- CreateIndex
CREATE INDEX "idx_loans_created_by_disbursed_at" ON "loans"("created_by_user_id", "disbursed_at");

-- CreateIndex
CREATE INDEX "idx_loans_tenant_id" ON "loans"("tenant_id");

-- CreateIndex
CREATE INDEX "idx_loans_tenant_recovery_officer_id" ON "loans"("tenant_id", "recovery_officer_id");

-- CreateIndex
CREATE INDEX "idx_loans_tenant_branch_status" ON "loans"("tenant_id", "branch_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "repayments_external_receipt_key" ON "repayments"("external_receipt");

-- CreateIndex
CREATE INDEX "repayments_loan_id_idx" ON "repayments"("loan_id");

-- CreateIndex
CREATE INDEX "idx_repayments_recorded_by_user_id" ON "repayments"("recorded_by_user_id");

-- CreateIndex
CREATE INDEX "idx_repayments_external_reference" ON "repayments"("external_reference");

-- CreateIndex
CREATE INDEX "idx_repayments_paid_at" ON "repayments"("paid_at");

-- CreateIndex
CREATE INDEX "idx_repayments_loan_paid_at" ON "repayments"("loan_id", "paid_at");

-- CreateIndex
CREATE INDEX "idx_repayments_recorded_by_paid_at" ON "repayments"("recorded_by_user_id", "paid_at");

-- CreateIndex
CREATE INDEX "idx_repayments_tenant_id" ON "repayments"("tenant_id");

-- CreateIndex
CREATE INDEX "idx_repayments_tenant_paid_at" ON "repayments"("tenant_id", "paid_at");

-- CreateIndex
CREATE INDEX "idx_repayments_tenant_loan_paid_at" ON "repayments"("tenant_id", "loan_id", "paid_at");

-- CreateIndex
CREATE UNIQUE INDEX "repayment_reversals_repayment_id_key" ON "repayment_reversals"("repayment_id");

-- CreateIndex
CREATE INDEX "idx_repayment_reversals_tenant_id" ON "repayment_reversals"("tenant_id");

-- CreateIndex
CREATE INDEX "idx_repayment_reversals_loan_id" ON "repayment_reversals"("loan_id");

-- CreateIndex
CREATE INDEX "idx_repayment_reversals_tenant_reversed_at" ON "repayment_reversals"("tenant_id", "reversed_at");

-- CreateIndex
CREATE INDEX "idx_client_identity_change_requests_tenant_id" ON "client_identity_change_requests"("tenant_id");

-- CreateIndex
CREATE INDEX "idx_client_identity_change_requests_client_id" ON "client_identity_change_requests"("client_id");

-- CreateIndex
CREATE INDEX "idx_client_identity_change_requests_tenant_status" ON "client_identity_change_requests"("tenant_id", "status");

-- CreateIndex
CREATE UNIQUE INDEX "mobile_money_c2b_events_external_receipt_key" ON "mobile_money_c2b_events"("external_receipt");

-- CreateIndex
CREATE INDEX "mobile_money_c2b_events_loan_id_idx" ON "mobile_money_c2b_events"("loan_id");

-- CreateIndex
CREATE INDEX "mobile_money_c2b_events_repayment_id_idx" ON "mobile_money_c2b_events"("repayment_id");

-- CreateIndex
CREATE INDEX "idx_mobile_money_c2b_status" ON "mobile_money_c2b_events"("status");

-- CreateIndex
CREATE INDEX "idx_c2b_events_tenant_id" ON "mobile_money_c2b_events"("tenant_id");

-- CreateIndex
CREATE INDEX "idx_mobile_money_c2b_events_tenant_loan" ON "mobile_money_c2b_events"("tenant_id", "loan_id");

-- CreateIndex
CREATE UNIQUE INDEX "mobile_money_b2c_disbursements_request_id_key" ON "mobile_money_b2c_disbursements"("request_id");

-- CreateIndex
CREATE INDEX "mobile_money_b2c_disbursements_loan_id_idx" ON "mobile_money_b2c_disbursements"("loan_id");

-- CreateIndex
CREATE INDEX "mobile_money_b2c_disbursements_initiated_by_user_id_idx" ON "mobile_money_b2c_disbursements"("initiated_by_user_id");

-- CreateIndex
CREATE INDEX "idx_b2c_disbursements_tenant_id" ON "mobile_money_b2c_disbursements"("tenant_id");

-- CreateIndex
CREATE INDEX "idx_mobile_money_b2c_disbursements_tenant_loan" ON "mobile_money_b2c_disbursements"("tenant_id", "loan_id");

-- CreateIndex
CREATE INDEX "loan_disbursement_tranches_loan_id_idx" ON "loan_disbursement_tranches"("loan_id");

-- CreateIndex
CREATE INDEX "loan_disbursement_tranches_disbursed_by_user_id_idx" ON "loan_disbursement_tranches"("disbursed_by_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "loan_disbursement_tranches_loan_id_tranche_number_key" ON "loan_disbursement_tranches"("loan_id", "tranche_number");

-- CreateIndex
CREATE INDEX "loan_interest_accrual_events_loan_id_idx" ON "loan_interest_accrual_events"("loan_id");

-- CreateIndex
CREATE UNIQUE INDEX "loan_interest_accrual_events_loan_id_accrual_date_key" ON "loan_interest_accrual_events"("loan_id", "accrual_date");

-- CreateIndex
CREATE INDEX "loan_contract_versions_loan_id_idx" ON "loan_contract_versions"("loan_id");

-- CreateIndex
CREATE INDEX "loan_contract_versions_created_by_user_id_idx" ON "loan_contract_versions"("created_by_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "loan_contract_versions_loan_id_version_number_key" ON "loan_contract_versions"("loan_id", "version_number");

-- CreateIndex
CREATE INDEX "loan_underwriting_assessments_client_id_idx" ON "loan_underwriting_assessments"("client_id");

-- CreateIndex
CREATE INDEX "loan_underwriting_assessments_branch_id_idx" ON "loan_underwriting_assessments"("branch_id");

-- CreateIndex
CREATE INDEX "loan_underwriting_assessments_tenant_id_idx" ON "loan_underwriting_assessments"("tenant_id");

-- CreateIndex
CREATE INDEX "loan_installments_loan_id_idx" ON "loan_installments"("loan_id");

-- CreateIndex
CREATE INDEX "idx_loan_installments_tenant_id" ON "loan_installments"("tenant_id");

-- CreateIndex
CREATE INDEX "idx_loan_installments_tenant_loan" ON "loan_installments"("tenant_id", "loan_id");

-- CreateIndex
CREATE INDEX "idx_installments_loan_status_due_date" ON "loan_installments"("loan_id", "status", "due_date");

-- CreateIndex
CREATE INDEX "idx_installments_due_status_loan_id" ON "loan_installments"("due_date", "status", "loan_id");

-- CreateIndex
CREATE INDEX "collection_actions_loan_id_idx" ON "collection_actions"("loan_id");

-- CreateIndex
CREATE INDEX "collection_actions_branch_id_idx" ON "collection_actions"("branch_id");

-- CreateIndex
CREATE INDEX "collection_actions_installment_id_idx" ON "collection_actions"("installment_id");

-- CreateIndex
CREATE INDEX "idx_collection_actions_created_by_user_id" ON "collection_actions"("created_by_user_id");

-- CreateIndex
CREATE INDEX "idx_collection_actions_status_follow_up_date" ON "collection_actions"("action_status", "next_follow_up_date");

-- CreateIndex
CREATE INDEX "collection_actions_tenant_id_idx" ON "collection_actions"("tenant_id");

-- CreateIndex
CREATE INDEX "transactions_loan_id_idx" ON "transactions"("loan_id");

-- CreateIndex
CREATE INDEX "transactions_client_id_idx" ON "transactions"("client_id");

-- CreateIndex
CREATE INDEX "transactions_branch_id_idx" ON "transactions"("branch_id");

-- CreateIndex
CREATE INDEX "idx_transactions_tenant_id" ON "transactions"("tenant_id");

-- CreateIndex
CREATE INDEX "idx_transactions_tenant_loan" ON "transactions"("tenant_id", "loan_id");

-- CreateIndex
CREATE INDEX "idx_transactions_tx_type_occurred_at" ON "transactions"("tx_type", "occurred_at");

-- CreateIndex
CREATE INDEX "approval_requests_loan_id_idx" ON "approval_requests"("loan_id");

-- CreateIndex
CREATE INDEX "approval_requests_branch_id_idx" ON "approval_requests"("branch_id");

-- CreateIndex
CREATE INDEX "approval_requests_requested_by_user_id_idx" ON "approval_requests"("requested_by_user_id");

-- CreateIndex
CREATE INDEX "approval_requests_checker_user_id_idx" ON "approval_requests"("checker_user_id");

-- CreateIndex
CREATE INDEX "idx_approval_requests_tenant_id" ON "approval_requests"("tenant_id");

-- CreateIndex
CREATE INDEX "idx_approval_requests_tenant_status" ON "approval_requests"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "approval_requests_expires_at_idx" ON "approval_requests"("expires_at");

-- CreateIndex
CREATE INDEX "capital_tx_tenant_id_idx" ON "capital_transactions"("tenant_id");

-- CreateIndex
CREATE INDEX "capital_tx_submitted_by_idx" ON "capital_transactions"("submitted_by_user_id");

-- CreateIndex
CREATE INDEX "capital_tx_branch_id_idx" ON "capital_transactions"("branch_id");

-- CreateIndex
CREATE INDEX "capital_tx_status_idx" ON "capital_transactions"("status");

-- CreateIndex
CREATE INDEX "capital_tx_type_idx" ON "capital_transactions"("transaction_type");

-- CreateIndex
CREATE INDEX "capital_tx_created_at_idx" ON "capital_transactions"("created_at");

-- CreateIndex
CREATE UNIQUE INDEX "gl_accounts_code_key" ON "gl_accounts"("code");

-- CreateIndex
CREATE INDEX "gl_journals_loan_id_idx" ON "gl_journals"("loan_id");

-- CreateIndex
CREATE INDEX "gl_journals_client_id_idx" ON "gl_journals"("client_id");

-- CreateIndex
CREATE INDEX "gl_journals_branch_id_idx" ON "gl_journals"("branch_id");

-- CreateIndex
CREATE INDEX "gl_journals_posted_by_user_id_idx" ON "gl_journals"("posted_by_user_id");

-- CreateIndex
CREATE INDEX "gl_journals_external_reference_id_idx" ON "gl_journals"("external_reference_id");

-- CreateIndex
CREATE INDEX "gl_journals_tenant_id_idx" ON "gl_journals"("tenant_id");

-- CreateIndex
CREATE INDEX "idx_gl_journals_tenant_loan" ON "gl_journals"("tenant_id", "loan_id");

-- CreateIndex
CREATE INDEX "idx_gl_journals_tenant_branch_posted_at" ON "gl_journals"("tenant_id", "branch_id", "posted_at");

-- CreateIndex
CREATE UNIQUE INDEX "gl_journals_reference_type_reference_id_key" ON "gl_journals"("reference_type", "reference_id");

-- CreateIndex
CREATE INDEX "gl_entries_journal_id_idx" ON "gl_entries"("journal_id");

-- CreateIndex
CREATE INDEX "gl_entries_account_id_idx" ON "gl_entries"("account_id");

-- CreateIndex
CREATE INDEX "idx_gl_entries_account_created_at" ON "gl_entries"("account_id", "created_at");

-- CreateIndex
CREATE INDEX "gl_entries_tenant_id_idx" ON "gl_entries"("tenant_id");

-- CreateIndex
CREATE INDEX "gl_fx_rates_base_currency_quote_currency_quoted_at_idx" ON "gl_fx_rates"("base_currency", "quote_currency", "quoted_at");

-- CreateIndex
CREATE INDEX "gl_fx_rates_created_by_user_id_idx" ON "gl_fx_rates"("created_by_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "gl_fx_rates_base_currency_quote_currency_quoted_at_key" ON "gl_fx_rates"("base_currency", "quote_currency", "quoted_at");

-- CreateIndex
CREATE INDEX "gl_period_locks_batch_run_id_idx" ON "gl_period_locks"("batch_run_id");

-- CreateIndex
CREATE INDEX "gl_period_locks_locked_by_user_id_idx" ON "gl_period_locks"("locked_by_user_id");

-- CreateIndex
CREATE INDEX "gl_period_locks_lock_date_idx" ON "gl_period_locks"("lock_date");

-- CreateIndex
CREATE INDEX "idx_gl_period_locks_tenant_id" ON "gl_period_locks"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "uniq_gl_period_locks_tenant_type_date" ON "gl_period_locks"("tenant_id", "lock_type", "lock_date");

-- CreateIndex
CREATE INDEX "gl_batch_runs_status_idx" ON "gl_batch_runs"("status");

-- CreateIndex
CREATE INDEX "gl_batch_runs_triggered_by_user_id_idx" ON "gl_batch_runs"("triggered_by_user_id");

-- CreateIndex
CREATE INDEX "idx_gl_batch_runs_tenant_id" ON "gl_batch_runs"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "uniq_gl_batch_runs_tenant_type_date" ON "gl_batch_runs"("tenant_id", "batch_type", "effective_date");

-- CreateIndex
CREATE INDEX "idx_gl_accounting_batches_type_date" ON "gl_accounting_batches"("batch_type", "effective_date");

-- CreateIndex
CREATE INDEX "idx_gl_accounting_batches_status" ON "gl_accounting_batches"("status");

-- CreateIndex
CREATE INDEX "idx_gl_accounting_batches_triggered_by" ON "gl_accounting_batches"("triggered_by_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "uniq_gl_accounting_batches_tenant_type_date" ON "gl_accounting_batches"("tenant_id", "batch_type", "effective_date");

-- CreateIndex
CREATE INDEX "gl_balance_snapshots_batch_run_id_idx" ON "gl_balance_snapshots"("batch_run_id");

-- CreateIndex
CREATE INDEX "gl_balance_snapshots_snapshot_date_idx" ON "gl_balance_snapshots"("snapshot_date");

-- CreateIndex
CREATE INDEX "gl_balance_snapshots_account_id_idx" ON "gl_balance_snapshots"("account_id");

-- CreateIndex
CREATE INDEX "gl_balance_snapshots_branch_id_idx" ON "gl_balance_snapshots"("branch_id");

-- CreateIndex
CREATE UNIQUE INDEX "uniq_gl_balance_snapshots_tenant_date_account" ON "gl_balance_snapshots"("tenant_id", "snapshot_date", "account_id", "branch_id", "currency");

-- CreateIndex
CREATE INDEX "gl_trial_balance_snapshots_batch_run_id_idx" ON "gl_trial_balance_snapshots"("batch_run_id");

-- CreateIndex
CREATE INDEX "gl_trial_balance_snapshots_snapshot_date_idx" ON "gl_trial_balance_snapshots"("snapshot_date");

-- CreateIndex
CREATE INDEX "gl_trial_balance_snapshots_branch_id_idx" ON "gl_trial_balance_snapshots"("branch_id");

-- CreateIndex
CREATE INDEX "idx_gl_trial_balance_snapshots_tenant_date" ON "gl_trial_balance_snapshots"("tenant_id", "snapshot_date");

-- CreateIndex
CREATE UNIQUE INDEX "gl_coa_versions_version_code_key" ON "gl_coa_versions"("version_code");

-- CreateIndex
CREATE INDEX "gl_coa_versions_status_idx" ON "gl_coa_versions"("status");

-- CreateIndex
CREATE INDEX "gl_coa_versions_parent_version_id_idx" ON "gl_coa_versions"("parent_version_id");

-- CreateIndex
CREATE INDEX "gl_coa_versions_created_by_user_id_idx" ON "gl_coa_versions"("created_by_user_id");

-- CreateIndex
CREATE INDEX "gl_coa_versions_tenant_id_idx" ON "gl_coa_versions"("tenant_id");

-- CreateIndex
CREATE INDEX "gl_coa_accounts_coa_version_id_idx" ON "gl_coa_accounts"("coa_version_id");

-- CreateIndex
CREATE INDEX "gl_coa_accounts_base_account_id_idx" ON "gl_coa_accounts"("base_account_id");

-- CreateIndex
CREATE INDEX "gl_coa_accounts_tenant_id_idx" ON "gl_coa_accounts"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "gl_coa_accounts_coa_version_id_code_key" ON "gl_coa_accounts"("coa_version_id", "code");

-- CreateIndex
CREATE INDEX "gl_suspense_cases_status_idx" ON "gl_suspense_cases"("status");

-- CreateIndex
CREATE INDEX "gl_suspense_cases_branch_id_idx" ON "gl_suspense_cases"("branch_id");

-- CreateIndex
CREATE INDEX "gl_suspense_cases_client_id_idx" ON "gl_suspense_cases"("client_id");

-- CreateIndex
CREATE INDEX "gl_suspense_cases_loan_id_idx" ON "gl_suspense_cases"("loan_id");

-- CreateIndex
CREATE INDEX "gl_suspense_cases_external_reference_idx" ON "gl_suspense_cases"("external_reference");

-- CreateIndex
CREATE INDEX "gl_suspense_cases_tenant_id_idx" ON "gl_suspense_cases"("tenant_id");

-- CreateIndex
CREATE INDEX "gl_suspense_allocations_suspense_case_id_idx" ON "gl_suspense_allocations"("suspense_case_id");

-- CreateIndex
CREATE INDEX "gl_suspense_allocations_journal_id_idx" ON "gl_suspense_allocations"("journal_id");

-- CreateIndex
CREATE INDEX "gl_suspense_allocations_allocated_by_user_id_idx" ON "gl_suspense_allocations"("allocated_by_user_id");

-- CreateIndex
CREATE UNIQUE INDEX "password_resets_token_hash_key" ON "password_resets"("token_hash");

-- CreateIndex
CREATE INDEX "password_resets_user_id_idx" ON "password_resets"("user_id");

-- CreateIndex
CREATE INDEX "password_resets_tenant_id_idx" ON "password_resets"("tenant_id");

-- CreateIndex
CREATE INDEX "idx_password_resets_tenant_user_id" ON "password_resets"("tenant_id", "user_id");

-- CreateIndex
CREATE INDEX "audit_logs_user_id_idx" ON "audit_logs"("user_id");

-- CreateIndex
CREATE INDEX "idx_audit_logs_tenant_created_at" ON "audit_logs"("tenant_id", "created_at");

-- CreateIndex
CREATE INDEX "guarantors_client_id_idx" ON "guarantors"("client_id");

-- CreateIndex
CREATE INDEX "guarantors_branch_id_idx" ON "guarantors"("branch_id");

-- CreateIndex
CREATE INDEX "guarantors_created_by_user_id_idx" ON "guarantors"("created_by_user_id");

-- CreateIndex
CREATE INDEX "idx_guarantors_tenant_branch" ON "guarantors"("tenant_id", "branch_id");

-- CreateIndex
CREATE INDEX "idx_guarantors_tenant_id_rls" ON "guarantors"("tenant_id");

-- CreateIndex
CREATE INDEX "loan_guarantors_loan_id_idx" ON "loan_guarantors"("loan_id");

-- CreateIndex
CREATE INDEX "loan_guarantors_guarantor_id_idx" ON "loan_guarantors"("guarantor_id");

-- CreateIndex
CREATE INDEX "loan_guarantors_created_by_user_id_idx" ON "loan_guarantors"("created_by_user_id");

-- CreateIndex
CREATE INDEX "idx_loan_guarantors_tenant_loan" ON "loan_guarantors"("tenant_id", "loan_id");

-- CreateIndex
CREATE INDEX "idx_loan_guarantors_tenant_guarantor" ON "loan_guarantors"("tenant_id", "guarantor_id");

-- CreateIndex
CREATE INDEX "idx_loan_guarantors_tenant_id_rls" ON "loan_guarantors"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "loan_guarantors_loan_id_guarantor_id_key" ON "loan_guarantors"("loan_id", "guarantor_id");

-- CreateIndex
CREATE INDEX "collateral_assets_client_id_idx" ON "collateral_assets"("client_id");

-- CreateIndex
CREATE INDEX "collateral_assets_branch_id_idx" ON "collateral_assets"("branch_id");

-- CreateIndex
CREATE INDEX "collateral_assets_created_by_user_id_idx" ON "collateral_assets"("created_by_user_id");

-- CreateIndex
CREATE INDEX "idx_collateral_assets_tenant_branch" ON "collateral_assets"("tenant_id", "branch_id");

-- CreateIndex
CREATE INDEX "idx_collateral_assets_tenant_status" ON "collateral_assets"("tenant_id", "status");

-- CreateIndex
CREATE INDEX "idx_collateral_assets_tenant_id_rls" ON "collateral_assets"("tenant_id");

-- CreateIndex
CREATE INDEX "loan_collaterals_loan_id_idx" ON "loan_collaterals"("loan_id");

-- CreateIndex
CREATE INDEX "loan_collaterals_collateral_asset_id_idx" ON "loan_collaterals"("collateral_asset_id");

-- CreateIndex
CREATE INDEX "loan_collaterals_created_by_user_id_idx" ON "loan_collaterals"("created_by_user_id");

-- CreateIndex
CREATE INDEX "idx_loan_collaterals_tenant_loan" ON "loan_collaterals"("tenant_id", "loan_id");

-- CreateIndex
CREATE INDEX "idx_loan_collaterals_tenant_asset" ON "loan_collaterals"("tenant_id", "collateral_asset_id");

-- CreateIndex
CREATE INDEX "idx_loan_collaterals_tenant_id_rls" ON "loan_collaterals"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "loan_collaterals_loan_id_collateral_asset_id_key" ON "loan_collaterals"("loan_id", "collateral_asset_id");

-- CreateIndex
CREATE INDEX "idx_client_profile_versions_tenant_client" ON "client_profile_versions"("tenant_id", "client_id");

-- CreateIndex
CREATE INDEX "idx_client_profile_versions_client_effective" ON "client_profile_versions"("client_id", "effective_from");

-- CreateIndex
CREATE UNIQUE INDEX "client_profile_versions_client_id_version_number_key" ON "client_profile_versions"("client_id", "version_number");

-- CreateIndex
CREATE INDEX "idx_client_profile_refreshes_tenant_status" ON "client_profile_refreshes"("tenant_id", "status", "priority_status");

-- CreateIndex
CREATE INDEX "idx_client_profile_refreshes_assigned_status" ON "client_profile_refreshes"("assigned_to_user_id", "status");

-- CreateIndex
CREATE INDEX "idx_client_profile_refresh_events_refresh_created" ON "client_profile_refresh_events"("refresh_id", "created_at");

-- CreateIndex
CREATE INDEX "idx_client_profile_refresh_feedback_refresh_status" ON "client_profile_refresh_feedback"("refresh_id", "status", "field_path");

-- CreateIndex
CREATE INDEX "repayment_idempotency_keys_loan_id_idx" ON "repayment_idempotency_keys"("loan_id");

-- CreateIndex
CREATE INDEX "repayment_idempotency_keys_repayment_id_idx" ON "repayment_idempotency_keys"("repayment_id");

-- CreateIndex
CREATE INDEX "idx_repayment_idempotency_tenant_id" ON "repayment_idempotency_keys"("tenant_id");

-- CreateIndex
CREATE UNIQUE INDEX "repayment_idempotency_keys_loan_id_client_idempotency_key_key" ON "repayment_idempotency_keys"("loan_id", "client_idempotency_key");

-- CreateIndex
CREATE INDEX "loan_overpayment_credits_loan_id_idx" ON "loan_overpayment_credits"("loan_id");

-- CreateIndex
CREATE INDEX "loan_overpayment_credits_repayment_id_idx" ON "loan_overpayment_credits"("repayment_id");

-- CreateIndex
CREATE INDEX "loan_overpayment_credits_client_id_idx" ON "loan_overpayment_credits"("client_id");

-- CreateIndex
CREATE INDEX "idx_overpayment_credits_status" ON "loan_overpayment_credits"("status");

-- CreateIndex
CREATE INDEX "idx_loan_overpayment_credits_tenant_id" ON "loan_overpayment_credits"("tenant_id");

-- CreateIndex
CREATE INDEX "idx_loan_overpayment_credits_tenant_loan" ON "loan_overpayment_credits"("tenant_id", "loan_id");

-- CreateIndex
CREATE UNIQUE INDEX "idx_loan_overpayment_credit_repayment_id" ON "loan_overpayment_credits"("repayment_id");

-- CreateIndex
CREATE INDEX "idx_organizations_tenant_type" ON "organizations"("tenant_id", "org_type");

-- CreateIndex
CREATE UNIQUE INDEX "organizations_tenant_code_key" ON "organizations"("tenant_id", "code");

-- CreateIndex
CREATE INDEX "idx_branch_ownership_events_branch" ON "branch_ownership_events"("tenant_id", "branch_id");

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_primary_region_id_fkey" FOREIGN KEY ("primary_region_id") REFERENCES "regions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "users" ADD CONSTRAINT "users_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_roles" ADD CONSTRAINT "user_roles_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "permissions"("permission_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_custom_permissions" ADD CONSTRAINT "user_custom_permissions_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_custom_permissions" ADD CONSTRAINT "user_custom_permissions_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "permissions"("permission_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "user_custom_permissions" ADD CONSTRAINT "user_custom_permissions_granted_by_user_id_fkey" FOREIGN KEY ("granted_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_roles" ADD CONSTRAINT "tenant_roles_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_roles" ADD CONSTRAINT "tenant_roles_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_role_permissions" ADD CONSTRAINT "tenant_role_permissions_tenant_id_role_fkey" FOREIGN KEY ("tenant_id", "role") REFERENCES "tenant_roles"("tenant_id", "role") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_role_permissions" ADD CONSTRAINT "tenant_role_permissions_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "permissions"("permission_id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_role_permissions" ADD CONSTRAINT "tenant_role_permissions_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "domain_events" ADD CONSTRAINT "domain_events_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "regions" ADD CONSTRAINT "regions_hq_id_fkey" FOREIGN KEY ("hq_id") REFERENCES "headquarters"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branches" ADD CONSTRAINT "branches_region_id_fkey" FOREIGN KEY ("region_id") REFERENCES "regions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branches" ADD CONSTRAINT "branches_organization_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "area_manager_branch_assignments" ADD CONSTRAINT "area_manager_branch_assignments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "area_manager_branch_assignments" ADD CONSTRAINT "area_manager_branch_assignments_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hierarchy_events" ADD CONSTRAINT "hierarchy_events_region_id_fkey" FOREIGN KEY ("region_id") REFERENCES "regions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hierarchy_events" ADD CONSTRAINT "hierarchy_events_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "hierarchy_events" ADD CONSTRAINT "hierarchy_events_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clients" ADD CONSTRAINT "clients_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clients" ADD CONSTRAINT "clients_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clients" ADD CONSTRAINT "clients_officer_id_fkey" FOREIGN KEY ("officer_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loans" ADD CONSTRAINT "loans_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loans" ADD CONSTRAINT "loans_product_id_fkey" FOREIGN KEY ("product_id") REFERENCES "loan_products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loans" ADD CONSTRAINT "loans_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loans" ADD CONSTRAINT "loans_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loans" ADD CONSTRAINT "loans_officer_id_fkey" FOREIGN KEY ("officer_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loans" ADD CONSTRAINT "loans_recovery_officer_id_fkey" FOREIGN KEY ("recovery_officer_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loans" ADD CONSTRAINT "loans_disbursed_by_user_id_fkey" FOREIGN KEY ("disbursed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loans" ADD CONSTRAINT "loans_approved_by_user_id_fkey" FOREIGN KEY ("approved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loans" ADD CONSTRAINT "loans_rejected_by_user_id_fkey" FOREIGN KEY ("rejected_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repayments" ADD CONSTRAINT "repayments_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repayments" ADD CONSTRAINT "repayments_recorded_by_user_id_fkey" FOREIGN KEY ("recorded_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repayment_reversals" ADD CONSTRAINT "repayment_reversals_repayment_id_fkey" FOREIGN KEY ("repayment_id") REFERENCES "repayments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repayment_reversals" ADD CONSTRAINT "repayment_reversals_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_identity_change_requests" ADD CONSTRAINT "client_identity_change_requests_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobile_money_c2b_events" ADD CONSTRAINT "mobile_money_c2b_events_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobile_money_c2b_events" ADD CONSTRAINT "mobile_money_c2b_events_repayment_id_fkey" FOREIGN KEY ("repayment_id") REFERENCES "repayments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobile_money_b2c_disbursements" ADD CONSTRAINT "mobile_money_b2c_disbursements_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mobile_money_b2c_disbursements" ADD CONSTRAINT "mobile_money_b2c_disbursements_initiated_by_user_id_fkey" FOREIGN KEY ("initiated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_disbursement_tranches" ADD CONSTRAINT "loan_disbursement_tranches_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_disbursement_tranches" ADD CONSTRAINT "loan_disbursement_tranches_disbursed_by_user_id_fkey" FOREIGN KEY ("disbursed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_interest_profiles" ADD CONSTRAINT "loan_interest_profiles_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_interest_accrual_events" ADD CONSTRAINT "loan_interest_accrual_events_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_contract_versions" ADD CONSTRAINT "loan_contract_versions_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_contract_versions" ADD CONSTRAINT "loan_contract_versions_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_underwriting_assessments" ADD CONSTRAINT "loan_underwriting_assessments_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_installments" ADD CONSTRAINT "loan_installments_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_actions" ADD CONSTRAINT "collection_actions_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_actions" ADD CONSTRAINT "collection_actions_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_actions" ADD CONSTRAINT "collection_actions_installment_id_fkey" FOREIGN KEY ("installment_id") REFERENCES "loan_installments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collection_actions" ADD CONSTRAINT "collection_actions_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_requested_by_user_id_fkey" FOREIGN KEY ("requested_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "approval_requests" ADD CONSTRAINT "approval_requests_checker_user_id_fkey" FOREIGN KEY ("checker_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capital_transactions" ADD CONSTRAINT "capital_transactions_submitted_by_user_id_fkey" FOREIGN KEY ("submitted_by_user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capital_transactions" ADD CONSTRAINT "capital_transactions_approved_by_user_id_fkey" FOREIGN KEY ("approved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capital_transactions" ADD CONSTRAINT "capital_transactions_rejected_by_user_id_fkey" FOREIGN KEY ("rejected_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capital_transactions" ADD CONSTRAINT "capital_transactions_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "capital_transactions" ADD CONSTRAINT "capital_transactions_gl_journal_id_fkey" FOREIGN KEY ("gl_journal_id") REFERENCES "gl_journals"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gl_journals" ADD CONSTRAINT "gl_journals_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gl_journals" ADD CONSTRAINT "gl_journals_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gl_journals" ADD CONSTRAINT "gl_journals_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gl_journals" ADD CONSTRAINT "gl_journals_posted_by_user_id_fkey" FOREIGN KEY ("posted_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gl_entries" ADD CONSTRAINT "gl_entries_journal_id_fkey" FOREIGN KEY ("journal_id") REFERENCES "gl_journals"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "gl_entries" ADD CONSTRAINT "gl_entries_account_id_fkey" FOREIGN KEY ("account_id") REFERENCES "gl_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "password_resets" ADD CONSTRAINT "password_resets_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guarantors" ADD CONSTRAINT "guarantors_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guarantors" ADD CONSTRAINT "guarantors_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "guarantors" ADD CONSTRAINT "guarantors_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_guarantors" ADD CONSTRAINT "loan_guarantors_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_guarantors" ADD CONSTRAINT "loan_guarantors_guarantor_id_fkey" FOREIGN KEY ("guarantor_id") REFERENCES "guarantors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_guarantors" ADD CONSTRAINT "loan_guarantors_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collateral_assets" ADD CONSTRAINT "collateral_assets_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collateral_assets" ADD CONSTRAINT "collateral_assets_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "collateral_assets" ADD CONSTRAINT "collateral_assets_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_collaterals" ADD CONSTRAINT "loan_collaterals_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_collaterals" ADD CONSTRAINT "loan_collaterals_collateral_asset_id_fkey" FOREIGN KEY ("collateral_asset_id") REFERENCES "collateral_assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_collaterals" ADD CONSTRAINT "loan_collaterals_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_profile_versions" ADD CONSTRAINT "client_profile_versions_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_profile_versions" ADD CONSTRAINT "client_profile_versions_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_profile_versions" ADD CONSTRAINT "client_profile_versions_approved_by_user_id_fkey" FOREIGN KEY ("approved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_profile_refreshes" ADD CONSTRAINT "client_profile_refreshes_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_profile_refreshes" ADD CONSTRAINT "client_profile_refreshes_requested_by_user_id_fkey" FOREIGN KEY ("requested_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_profile_refreshes" ADD CONSTRAINT "client_profile_refreshes_assigned_to_user_id_fkey" FOREIGN KEY ("assigned_to_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_profile_refreshes" ADD CONSTRAINT "client_profile_refreshes_submitted_by_user_id_fkey" FOREIGN KEY ("submitted_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_profile_refreshes" ADD CONSTRAINT "client_profile_refreshes_reviewed_by_user_id_fkey" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_profile_refresh_events" ADD CONSTRAINT "client_profile_refresh_events_refresh_id_fkey" FOREIGN KEY ("refresh_id") REFERENCES "client_profile_refreshes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_profile_refresh_events" ADD CONSTRAINT "client_profile_refresh_events_actor_user_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_profile_refresh_feedback" ADD CONSTRAINT "client_profile_refresh_feedback_refresh_id_fkey" FOREIGN KEY ("refresh_id") REFERENCES "client_profile_refreshes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_profile_refresh_feedback" ADD CONSTRAINT "client_profile_refresh_feedback_flagged_by_user_id_fkey" FOREIGN KEY ("flagged_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "client_profile_refresh_feedback" ADD CONSTRAINT "client_profile_refresh_feedback_resolved_by_user_id_fkey" FOREIGN KEY ("resolved_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repayment_idempotency_keys" ADD CONSTRAINT "repayment_idempotency_keys_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "repayment_idempotency_keys" ADD CONSTRAINT "repayment_idempotency_keys_repayment_id_fkey" FOREIGN KEY ("repayment_id") REFERENCES "repayments"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_overpayment_credits" ADD CONSTRAINT "loan_overpayment_credits_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "loan_overpayment_credits" ADD CONSTRAINT "loan_overpayment_credits_repayment_id_fkey" FOREIGN KEY ("repayment_id") REFERENCES "repayments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branch_ownership_events" ADD CONSTRAINT "branch_ownership_events_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- ════ Part 2: statements replayed from the archived migrations ════

-- ── from 202602270003_permissions_rbac (SQLite seed rows translated) ──
INSERT INTO "permissions" ("permission_id", "description", "created_at") VALUES
  ('user.manage', 'Create/update/deactivate users and assign roles', NOW()),
  ('loan.approve', 'Approve high-risk and pending loans', NOW()),
  ('loan.disburse', 'Disburse approved loans', NOW()),
  ('loan.reject', 'Reject pending loan applications', NOW()),
  ('audit.view', 'View audit logs and compliance trails', NOW()),
  ('system.config', 'Access system configuration and operational controls', NOW())
ON CONFLICT(permission_id) DO NOTHING
;
INSERT INTO "role_permissions" ("role", "permission_id", "created_at") VALUES
  ('admin', 'user.manage', NOW()),
  ('admin', 'loan.approve', NOW()),
  ('admin', 'loan.disburse', NOW()),
  ('admin', 'loan.reject', NOW()),
  ('admin', 'audit.view', NOW()),
  ('admin', 'system.config', NOW()),
  ('ceo', 'audit.view', NOW()),
  ('operations_manager', 'loan.approve', NOW()),
  ('operations_manager', 'loan.disburse', NOW()),
  ('operations_manager', 'loan.reject', NOW()),
  ('operations_manager', 'audit.view', NOW()),
  ('finance', 'loan.disburse', NOW()),
  ('cashier', 'loan.disburse', NOW()),
  ('area_manager', 'loan.approve', NOW())
ON CONFLICT(role, permission_id) DO NOTHING
;

-- ── from 202603040002_loan_core_advanced (SQLite seed rows translated) ──
INSERT INTO "gl_accounts" ("code", "name", "account_type", "is_contra", "is_active", "created_at")
SELECT 'UNEARNED_INTEREST', 'Unearned Interest', 'liability', 0, 1, NOW()
WHERE NOT EXISTS (
  SELECT 1
  FROM "gl_accounts"
  WHERE "code" = 'UNEARNED_INTEREST'
)
;

-- ── from 202603050001_accounting_advanced (SQLite seed rows translated) ──
INSERT INTO "gl_accounts" ("code", "name", "account_type", "is_contra", "is_active", "created_at")
SELECT 'SUSPENSE_FUNDS', 'Suspense Funds', 'liability', 0, 1, NOW()
WHERE NOT EXISTS (
  SELECT 1
  FROM "gl_accounts"
  WHERE "code" = 'SUSPENSE_FUNDS'
)
;
INSERT INTO "gl_accounts" ("code", "name", "account_type", "is_contra", "is_active", "created_at")
SELECT 'FX_GAIN_LOSS', 'FX Gain/Loss', 'revenue', 0, 1, NOW()
WHERE NOT EXISTS (
  SELECT 1
  FROM "gl_accounts"
  WHERE "code" = 'FX_GAIN_LOSS'
)
;

-- ── from 202603050002_domain_events_tenancy (SQLite seed rows translated) ──
INSERT INTO tenants (id, name, status, created_at, updated_at)
SELECT 'default', 'Default Tenant', 'active', CURRENT_TIMESTAMP, CURRENT_TIMESTAMP
WHERE NOT EXISTS (
  SELECT 1
  FROM tenants
  WHERE id = 'default'
)
;

-- ── from 202603070001_report_query_indexes_parity ──
CREATE INDEX IF NOT EXISTS "idx_users_role_active"
ON "users"("role", "is_active")
;
CREATE INDEX IF NOT EXISTS "idx_clients_kyc_status"
ON "clients"("kyc_status")
;
CREATE INDEX IF NOT EXISTS "idx_clients_onboarding_status"
ON "clients"("onboarding_status")
;
CREATE INDEX IF NOT EXISTS "idx_clients_fee_payment_status"
ON "clients"("fee_payment_status")
;
CREATE INDEX IF NOT EXISTS "idx_clients_branch_created_at"
ON "clients"("branch_id", "created_at")
;
CREATE INDEX IF NOT EXISTS "idx_loans_status"
ON "loans"("status")
;
CREATE INDEX IF NOT EXISTS "idx_loans_created_at"
ON "loans"("created_at")
;
CREATE INDEX IF NOT EXISTS "idx_loans_branch_status"
ON "loans"("branch_id", "status")
;
CREATE INDEX IF NOT EXISTS "idx_loans_branch_disbursed_at"
ON "loans"("branch_id", "disbursed_at")
;
CREATE INDEX IF NOT EXISTS "idx_loans_created_by_disbursed_at"
ON "loans"("created_by_user_id", "disbursed_at")
;
CREATE INDEX IF NOT EXISTS "idx_repayments_paid_at"
ON "repayments"("paid_at")
;
CREATE INDEX IF NOT EXISTS "idx_repayments_loan_paid_at"
ON "repayments"("loan_id", "paid_at")
;
CREATE INDEX IF NOT EXISTS "idx_repayments_recorded_by_paid_at"
ON "repayments"("recorded_by_user_id", "paid_at")
;
CREATE INDEX IF NOT EXISTS "idx_installments_loan_status_due_date"
ON "loan_installments"("loan_id", "status", "due_date")
;
CREATE INDEX IF NOT EXISTS "idx_installments_due_status_loan_id"
ON "loan_installments"("due_date", "status", "loan_id")
;

-- ── from 202603080006_external_reference_indexes ──
CREATE INDEX IF NOT EXISTS "idx_loans_external_reference"
ON "loans" ("external_reference")
;
CREATE INDEX IF NOT EXISTS "idx_repayments_external_reference"
ON "repayments" ("external_reference")
;

-- ── from 202603090001_backend_review_hardening ──
CREATE INDEX IF NOT EXISTS "idx_mobile_money_c2b_status"
ON "mobile_money_c2b_events"("status")
;
CREATE INDEX IF NOT EXISTS "idx_collection_actions_status_follow_up_date"
ON "collection_actions"("action_status", "next_follow_up_date")
;
CREATE INDEX IF NOT EXISTS "idx_transactions_tx_type_occurred_at"
ON "transactions"("tx_type", "occurred_at")
;
CREATE INDEX IF NOT EXISTS "idx_gl_entries_account_created_at"
ON "gl_entries"("account_id", "created_at")
;

-- ── from 202603100001_capital_transactions (SQLite seed rows translated) ──
-- ── New GL accounts ────────────────────────────────────────────────────────
-- Product-level interest income sub-accounts (5W / 7W / 10W)
INSERT INTO "gl_accounts" ("code", "name", "account_type", "is_contra", "is_active", "created_at")
VALUES
    ('INTEREST_INCOME_5W',  'Interest Income — 5-Week Product',  'revenue', 0, 1, NOW()),
    ('INTEREST_INCOME_7W',  'Interest Income — 7-Week Product',  'revenue', 0, 1, NOW()),
    ('INTEREST_INCOME_10W', 'Interest Income — 10-Week Product', 'revenue', 0, 1, NOW()),
    -- Capital flow accounts
    ('CAPITAL_DEPOSIT',    'Capital Deposit',    'equity',  0, 1, NOW()),
    ('CAPITAL_WITHDRAWAL', 'Capital Withdrawal', 'equity',  1, 1, NOW())
ON CONFLICT DO NOTHING
;

-- ── from 20260317132000_add_tenant_id_to_users ──
-- 2) Per-tenant uniqueness index: ensures each tenant may only have one account
--    per email address. The pre-existing @unique on email alone prevents cross-
--    tenant collisions for now; when multi-tenant mode is fully enabled you can
--    drop that constraint and rely solely on this index.
CREATE INDEX IF NOT EXISTS idx_users_tenant_id
  ON users(tenant_id)
;

-- ── from 20260317140000_postgres_users_tenant_id ──
-- Migration: add tenant_id to users table (Postgres)
--
-- This migration brings the Postgres users table into parity with SQLite
-- (where tenant_id was added in 20260317132000_add_tenant_id_to_users).
-- It must be applied BEFORE the RLS policies in docs/sql/apply-rls-azure.sql
-- because the users_tenant_policy references users.tenant_id.
--
-- Safe to re-run: ADD COLUMN IF NOT EXISTS is idempotent.

-- 1. Add the column; backfill existing rows with 'default'.
ALTER TABLE users
  ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT 'default'
;
-- 2. Fast lookup for tenant-scoped user queries and for RLS filtering.
CREATE INDEX IF NOT EXISTS idx_users_tenant_id ON users(tenant_id)
;

-- ── from 20260317150000_postgres_domain_events ──
-- Migration: create domain_events outbox table for Postgres
--
-- The domain_events table is used by domainEventService.ts as a transactional
-- outbox for at-least-once event delivery. It was created in the SQLite runtime
-- migration (20260305_0008_domain_events_tenancy) but was never added to the
-- Postgres migration set.
--
-- This migration is idempotent (CREATE TABLE IF NOT EXISTS).
--
-- The table is intentionally NOT managed by Prisma (no model in schema.prisma)
-- because domainEventService.ts uses raw SQL for maximum compatibility between
-- SQLite and Postgres.

CREATE TABLE IF NOT EXISTS domain_events (
  id               BIGSERIAL PRIMARY KEY,
  tenant_id        TEXT        NOT NULL DEFAULT 'default',
  event_type       TEXT        NOT NULL,
  aggregate_type   TEXT        NOT NULL,
  aggregate_id     BIGINT,
  payload_json     TEXT        NOT NULL DEFAULT '{}',
  metadata_json    TEXT        NOT NULL DEFAULT '{}',
  status           TEXT        NOT NULL DEFAULT 'pending',
  attempt_count    INTEGER     NOT NULL DEFAULT 0,
  last_error       TEXT,
  occurred_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  published_at     TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
)
;
-- Indexes matching the query patterns in domainEventService.dispatchPendingEvents
CREATE INDEX IF NOT EXISTS idx_domain_events_status_id
  ON domain_events(status, id)
;
CREATE INDEX IF NOT EXISTS idx_domain_events_tenant_status
  ON domain_events(tenant_id, status)
;
CREATE INDEX IF NOT EXISTS idx_domain_events_type_created_at
  ON domain_events(event_type, created_at)
;
-- Seed the default tenant row that domain_events references via FK in SQLite.
-- In Postgres we keep this as a lightweight reference table; no FK constraint
-- is added to domain_events here to keep the outbox append-only and fast.
CREATE TABLE IF NOT EXISTS tenants (
  id         TEXT        PRIMARY KEY,
  name       TEXT        NOT NULL,
  status     TEXT        NOT NULL DEFAULT 'active',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
)
;

-- ── from 202603200001_gl_accounting_batches ──
-- Migration: 202603200001_gl_accounting_batches
--
-- Production health/details is reporting:
--   accountingPeriodClose.lastError = relation "gl_accounting_batches" does not exist
--
-- SQLite bootstrap already creates this table, but Postgres deployments were
-- missing the equivalent DDL. This migration restores parity and is idempotent
-- so it is safe to run on environments that may already have the table.

CREATE TABLE IF NOT EXISTS gl_accounting_batches (
  id                   BIGSERIAL   PRIMARY KEY,
  batch_type           TEXT        NOT NULL,
  effective_date       TIMESTAMPTZ NOT NULL,
  status               TEXT        NOT NULL DEFAULT 'pending',
  triggered_by_user_id INTEGER,
  note                 TEXT,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at           TIMESTAMPTZ NOT NULL DEFAULT NOW()
)
;
CREATE UNIQUE INDEX IF NOT EXISTS uniq_gl_accounting_batches_type_effective_date
  ON gl_accounting_batches(batch_type, effective_date)
;
CREATE INDEX IF NOT EXISTS idx_gl_accounting_batches_type_date
  ON gl_accounting_batches(batch_type, effective_date)
;
CREATE INDEX IF NOT EXISTS idx_gl_accounting_batches_status
  ON gl_accounting_batches(status)
;
CREATE INDEX IF NOT EXISTS idx_gl_accounting_batches_triggered_by
  ON gl_accounting_batches(triggered_by_user_id)
;

-- ── from 202603230001_postgres_row_level_security ──
-- Migration: 202603230001_postgres_row_level_security
--
-- Enables database-enforced tenant isolation for every Postgres table that
-- carries a tenant_id column. Application code already propagates app.tenant_id
-- through Prisma and raw pg connections; this migration makes the database
-- enforce that boundary even if a query forgets to add tenant filters.

DO $$
DECLARE
  tenant_table text;
  tenant_tables text[] := ARRAY[
    'users',
    'branches',
    'clients',
    'loan_products',
    'loans',
    'repayments',
    'loan_underwriting_assessments',
    'collection_actions',
    'capital_transactions',
    'gl_journals',
    'gl_entries',
    'gl_coa_versions',
    'gl_coa_accounts',
    'gl_suspense_cases',
    'gl_suspense_allocations',
    'password_resets'
  ];
BEGIN
  FOREACH tenant_table IN ARRAY tenant_tables LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', tenant_table);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I '
      || 'USING (tenant_id = current_setting(''app.tenant_id'', true)) '
      || 'WITH CHECK (tenant_id = current_setting(''app.tenant_id'', true))',
      tenant_table
    );
  END LOOP;
END $$
;

-- ── from 202603240002_customer_360_onboarding_assets ──
ALTER TABLE clients
  ADD COLUMN IF NOT EXISTS latitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS longitude DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS location_accuracy_meters DOUBLE PRECISION,
  ADD COLUMN IF NOT EXISTS location_captured_at TIMESTAMPTZ(3)
;
ALTER TABLE guarantors
  ADD COLUMN IF NOT EXISTS id_document_url TEXT
;
ALTER TABLE collateral_assets
  ADD COLUMN IF NOT EXISTS document_url TEXT
;

-- ── from 202603240003_postgres_core_tenant_columns_hotfix ──
-- Hotfix: backfill missing tenant_id columns on Postgres tables that the
-- runtime now scopes by tenant. This is intentionally idempotent because the
-- current checked-in Postgres migration history is not fully deployable.

ALTER TABLE IF EXISTS users ADD COLUMN IF NOT EXISTS tenant_id TEXT
;
UPDATE users SET tenant_id = 'default' WHERE tenant_id IS NULL
;
ALTER TABLE IF EXISTS users ALTER COLUMN tenant_id SET DEFAULT 'default'
;
ALTER TABLE IF EXISTS users ALTER COLUMN tenant_id SET NOT NULL
;
CREATE INDEX IF NOT EXISTS idx_users_tenant_id ON users(tenant_id)
;
ALTER TABLE IF EXISTS branches ADD COLUMN IF NOT EXISTS tenant_id TEXT
;
UPDATE branches SET tenant_id = 'default' WHERE tenant_id IS NULL
;
ALTER TABLE IF EXISTS branches ALTER COLUMN tenant_id SET DEFAULT 'default'
;
ALTER TABLE IF EXISTS branches ALTER COLUMN tenant_id SET NOT NULL
;
CREATE INDEX IF NOT EXISTS idx_branches_tenant_id ON branches(tenant_id)
;
CREATE INDEX IF NOT EXISTS idx_branches_tenant_region_id ON branches(tenant_id, region_id)
;
ALTER TABLE IF EXISTS clients ADD COLUMN IF NOT EXISTS tenant_id TEXT
;
UPDATE clients SET tenant_id = 'default' WHERE tenant_id IS NULL
;
ALTER TABLE IF EXISTS clients ALTER COLUMN tenant_id SET DEFAULT 'default'
;
ALTER TABLE IF EXISTS clients ALTER COLUMN tenant_id SET NOT NULL
;
CREATE INDEX IF NOT EXISTS idx_clients_tenant_id ON clients(tenant_id)
;
CREATE INDEX IF NOT EXISTS idx_clients_tenant_branch_created_at ON clients(tenant_id, branch_id, created_at)
;
ALTER TABLE IF EXISTS loan_products ADD COLUMN IF NOT EXISTS tenant_id TEXT
;
UPDATE loan_products SET tenant_id = 'default' WHERE tenant_id IS NULL
;
ALTER TABLE IF EXISTS loan_products ALTER COLUMN tenant_id SET DEFAULT 'default'
;
ALTER TABLE IF EXISTS loan_products ALTER COLUMN tenant_id SET NOT NULL
;
CREATE INDEX IF NOT EXISTS idx_loan_products_tenant_id ON loan_products(tenant_id)
;
ALTER TABLE IF EXISTS loans ADD COLUMN IF NOT EXISTS tenant_id TEXT
;
UPDATE loans SET tenant_id = 'default' WHERE tenant_id IS NULL
;
ALTER TABLE IF EXISTS loans ALTER COLUMN tenant_id SET DEFAULT 'default'
;
ALTER TABLE IF EXISTS loans ALTER COLUMN tenant_id SET NOT NULL
;
CREATE INDEX IF NOT EXISTS idx_loans_tenant_id ON loans(tenant_id)
;
CREATE INDEX IF NOT EXISTS idx_loans_tenant_branch_status ON loans(tenant_id, branch_id, status)
;
ALTER TABLE IF EXISTS repayments ADD COLUMN IF NOT EXISTS tenant_id TEXT
;
UPDATE repayments SET tenant_id = 'default' WHERE tenant_id IS NULL
;
ALTER TABLE IF EXISTS repayments ALTER COLUMN tenant_id SET DEFAULT 'default'
;
ALTER TABLE IF EXISTS repayments ALTER COLUMN tenant_id SET NOT NULL
;
CREATE INDEX IF NOT EXISTS idx_repayments_tenant_id ON repayments(tenant_id)
;
CREATE INDEX IF NOT EXISTS idx_repayments_tenant_loan_paid_at ON repayments(tenant_id, loan_id, paid_at)
;
ALTER TABLE IF EXISTS gl_journals ADD COLUMN IF NOT EXISTS tenant_id TEXT
;
UPDATE gl_journals SET tenant_id = 'default' WHERE tenant_id IS NULL
;
ALTER TABLE IF EXISTS gl_journals ALTER COLUMN tenant_id SET DEFAULT 'default'
;
ALTER TABLE IF EXISTS gl_journals ALTER COLUMN tenant_id SET NOT NULL
;
CREATE INDEX IF NOT EXISTS idx_gl_journals_tenant_id ON gl_journals(tenant_id)
;
ALTER TABLE IF EXISTS password_resets ADD COLUMN IF NOT EXISTS tenant_id TEXT
;
UPDATE password_resets SET tenant_id = 'default' WHERE tenant_id IS NULL
;
ALTER TABLE IF EXISTS password_resets ALTER COLUMN tenant_id SET DEFAULT 'default'
;
ALTER TABLE IF EXISTS password_resets ALTER COLUMN tenant_id SET NOT NULL
;
CREATE INDEX IF NOT EXISTS idx_password_resets_tenant_id ON password_resets(tenant_id)
;
CREATE INDEX IF NOT EXISTS idx_password_resets_tenant_user_id ON password_resets(tenant_id, user_id)
;
ALTER TABLE IF EXISTS approval_requests ADD COLUMN IF NOT EXISTS tenant_id TEXT
;
UPDATE approval_requests SET tenant_id = 'default' WHERE tenant_id IS NULL
;
ALTER TABLE IF EXISTS approval_requests ALTER COLUMN tenant_id SET DEFAULT 'default'
;
ALTER TABLE IF EXISTS approval_requests ALTER COLUMN tenant_id SET NOT NULL
;
CREATE INDEX IF NOT EXISTS idx_approval_requests_tenant_id ON approval_requests(tenant_id)
;
ALTER TABLE IF EXISTS collection_actions ADD COLUMN IF NOT EXISTS tenant_id TEXT
;
UPDATE collection_actions SET tenant_id = 'default' WHERE tenant_id IS NULL
;
ALTER TABLE IF EXISTS collection_actions ALTER COLUMN tenant_id SET DEFAULT 'default'
;
ALTER TABLE IF EXISTS collection_actions ALTER COLUMN tenant_id SET NOT NULL
;
CREATE INDEX IF NOT EXISTS idx_collection_actions_tenant_id ON collection_actions(tenant_id)
;
ALTER TABLE IF EXISTS loan_underwriting_assessments ADD COLUMN IF NOT EXISTS tenant_id TEXT
;
UPDATE loan_underwriting_assessments SET tenant_id = 'default' WHERE tenant_id IS NULL
;
ALTER TABLE IF EXISTS loan_underwriting_assessments ALTER COLUMN tenant_id SET DEFAULT 'default'
;
ALTER TABLE IF EXISTS loan_underwriting_assessments ALTER COLUMN tenant_id SET NOT NULL
;
CREATE INDEX IF NOT EXISTS idx_loan_underwriting_assessments_tenant_id ON loan_underwriting_assessments(tenant_id)
;
ALTER TABLE IF EXISTS gl_entries ADD COLUMN IF NOT EXISTS tenant_id TEXT
;
UPDATE gl_entries SET tenant_id = 'default' WHERE tenant_id IS NULL
;
ALTER TABLE IF EXISTS gl_entries ALTER COLUMN tenant_id SET DEFAULT 'default'
;
ALTER TABLE IF EXISTS gl_entries ALTER COLUMN tenant_id SET NOT NULL
;
CREATE INDEX IF NOT EXISTS idx_gl_entries_tenant_id ON gl_entries(tenant_id)
;

-- ── from 202603250001_rls_tenant_parity ──
-- 202603250001_rls_tenant_parity/migration.sql

-- 1. Add tenant_id TEXT NOT NULL DEFAULT 'default' to repayment_idempotency_keys and loan_overpayment_credits
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'repayment_idempotency_keys' AND column_name = 'tenant_id') THEN
        ALTER TABLE "repayment_idempotency_keys" ADD COLUMN "tenant_id" TEXT NOT NULL DEFAULT 'default';
    END IF;
    
    IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'loan_overpayment_credits' AND column_name = 'tenant_id') THEN
        ALTER TABLE "loan_overpayment_credits" ADD COLUMN "tenant_id" TEXT NOT NULL DEFAULT 'default';
    END IF;
END $$
;
-- 2. CREATE TABLE IF NOT EXISTS re-declarations of core tables (users, loans, clients, repayments) using valid Postgres DDL
CREATE TABLE IF NOT EXISTS "users" (
    "id" BIGSERIAL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "email" TEXT UNIQUE,
    "password_hash" TEXT,
    "role" TEXT NOT NULL DEFAULT 'user',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
)
;
CREATE TABLE IF NOT EXISTS "clients" (
    "id" BIGSERIAL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "phone" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
)
;
CREATE TABLE IF NOT EXISTS "loans" (
    "id" BIGSERIAL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "client_id" BIGINT,
    "branch_id" BIGINT,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "principal" NUMERIC,
    "balance" NUMERIC,
    "repaid_total" NUMERIC,
    "external_reference" TEXT,
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "updated_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
)
;
CREATE TABLE IF NOT EXISTS "repayments" (
    "id" BIGSERIAL PRIMARY KEY,
    "tenant_id" TEXT NOT NULL DEFAULT 'default',
    "loan_id" BIGINT,
    "amount" NUMERIC,
    "applied_amount" NUMERIC,
    "penalty_amount" NUMERIC,
    "interest_amount" NUMERIC,
    "principal_amount" NUMERIC,
    "overpayment_amount" NUMERIC,
    "note" TEXT,
    "recorded_by_user_id" BIGINT,
    "payment_channel" TEXT,
    "payment_provider" TEXT,
    "external_receipt" TEXT,
    "external_reference" TEXT,
    "payer_phone" TEXT,
    "paid_at" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    "created_at" TIMESTAMPTZ NOT NULL DEFAULT NOW()
)
;
-- 3. Extend the RLS policy to cover specified tables
ALTER TABLE "audit_logs" ENABLE ROW LEVEL SECURITY
;
DROP POLICY IF EXISTS "tenant_isolation_policy" ON "audit_logs"
;
CREATE POLICY "tenant_isolation_policy" ON "audit_logs" USING ("tenant_id" = current_setting('app.tenant_id', true))
;
ALTER TABLE "transactions" ENABLE ROW LEVEL SECURITY
;
DROP POLICY IF EXISTS "tenant_isolation_policy" ON "transactions"
;
CREATE POLICY "tenant_isolation_policy" ON "transactions" USING ("tenant_id" = current_setting('app.tenant_id', true))
;
ALTER TABLE "loan_installments" ENABLE ROW LEVEL SECURITY
;
DROP POLICY IF EXISTS "tenant_isolation_policy" ON "loan_installments"
;
CREATE POLICY "tenant_isolation_policy" ON "loan_installments" USING ("tenant_id" = current_setting('app.tenant_id', true))
;
ALTER TABLE "repayment_idempotency_keys" ENABLE ROW LEVEL SECURITY
;
DROP POLICY IF EXISTS "tenant_isolation_policy" ON "repayment_idempotency_keys"
;
CREATE POLICY "tenant_isolation_policy" ON "repayment_idempotency_keys" USING ("tenant_id" = current_setting('app.tenant_id', true))
;
ALTER TABLE "loan_overpayment_credits" ENABLE ROW LEVEL SECURITY
;
DROP POLICY IF EXISTS "tenant_isolation_policy" ON "loan_overpayment_credits"
;
CREATE POLICY "tenant_isolation_policy" ON "loan_overpayment_credits" USING ("tenant_id" = current_setting('app.tenant_id', true))
;
ALTER TABLE "mobile_money_c2b_events" ENABLE ROW LEVEL SECURITY
;
DROP POLICY IF EXISTS "tenant_isolation_policy" ON "mobile_money_c2b_events"
;
CREATE POLICY "tenant_isolation_policy" ON "mobile_money_c2b_events" USING ("tenant_id" = current_setting('app.tenant_id', true))
;
ALTER TABLE "mobile_money_b2c_disbursements" ENABLE ROW LEVEL SECURITY
;
DROP POLICY IF EXISTS "tenant_isolation_policy" ON "mobile_money_b2c_disbursements"
;
CREATE POLICY "tenant_isolation_policy" ON "mobile_money_b2c_disbursements" USING ("tenant_id" = current_setting('app.tenant_id', true))
;
ALTER TABLE "domain_events" ENABLE ROW LEVEL SECURITY
;
DROP POLICY IF EXISTS "tenant_isolation_policy" ON "domain_events"
;
CREATE POLICY "tenant_isolation_policy" ON "domain_events" USING ("tenant_id" = current_setting('app.tenant_id', true))
;

-- ── from 202603280001_audit_logs_tenant_schema_parity ──
-- Hotfix: align audit_logs with tenant-scoped runtime behavior and Prisma schema.
-- This is idempotent because some deployments may already have the column from
-- runtime compatibility repairs.

ALTER TABLE IF EXISTS audit_logs ADD COLUMN IF NOT EXISTS tenant_id TEXT
;
UPDATE audit_logs SET tenant_id = 'default' WHERE tenant_id IS NULL
;
ALTER TABLE IF EXISTS audit_logs ALTER COLUMN tenant_id SET DEFAULT 'default'
;
ALTER TABLE IF EXISTS audit_logs ALTER COLUMN tenant_id SET NOT NULL
;
CREATE INDEX IF NOT EXISTS idx_audit_logs_tenant_created_at
ON audit_logs(tenant_id, created_at)
;

-- ── from 202603280002_client_profile_refresh_versioning ──
ALTER TABLE clients
  ADD COLUMN IF NOT EXISTS photo_metadata_json TEXT
;
ALTER TABLE collateral_assets
  ADD COLUMN IF NOT EXISTS image_urls_json TEXT
;
CREATE TABLE IF NOT EXISTS client_profile_versions (
  id BIGSERIAL PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  version_number BIGINT NOT NULL,
  based_on_refresh_id BIGINT,
  snapshot_json TEXT NOT NULL,
  note TEXT,
  created_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  approved_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  effective_from TIMESTAMPTZ(3) NOT NULL,
  created_at TIMESTAMPTZ(3) NOT NULL,
  CONSTRAINT uniq_client_profile_versions_client_version UNIQUE (client_id, version_number)
)
;
CREATE TABLE IF NOT EXISTS client_profile_refreshes (
  id BIGSERIAL PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  client_id BIGINT NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  based_on_version_id BIGINT,
  based_on_version_number BIGINT,
  approved_version_id BIGINT,
  status TEXT NOT NULL DEFAULT 'draft',
  priority_status TEXT NOT NULL DEFAULT 'normal',
  requested_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  assigned_to_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  submitted_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  requested_note TEXT,
  submission_note TEXT,
  review_note TEXT,
  locked_fields_json TEXT,
  editable_fields_json TEXT,
  active_snapshot_json TEXT NOT NULL,
  draft_snapshot_json TEXT NOT NULL,
  requested_at TIMESTAMPTZ(3) NOT NULL,
  submitted_at TIMESTAMPTZ(3),
  reviewed_at TIMESTAMPTZ(3),
  approved_at TIMESTAMPTZ(3),
  created_at TIMESTAMPTZ(3) NOT NULL,
  updated_at TIMESTAMPTZ(3) NOT NULL,
  pushback_count BIGINT NOT NULL DEFAULT 0
)
;
CREATE TABLE IF NOT EXISTS client_profile_refresh_events (
  id BIGSERIAL PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  refresh_id BIGINT NOT NULL REFERENCES client_profile_refreshes(id) ON DELETE CASCADE,
  event_type TEXT NOT NULL,
  field_path TEXT,
  actor_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  previous_value_json TEXT,
  next_value_json TEXT,
  reason TEXT,
  gps_latitude DOUBLE PRECISION,
  gps_longitude DOUBLE PRECISION,
  gps_accuracy_meters DOUBLE PRECISION,
  device_captured_at TIMESTAMPTZ(3),
  metadata_json TEXT,
  created_at TIMESTAMPTZ(3) NOT NULL
)
;
CREATE TABLE IF NOT EXISTS client_profile_refresh_feedback (
  id BIGSERIAL PRIMARY KEY,
  tenant_id TEXT NOT NULL DEFAULT 'default',
  refresh_id BIGINT NOT NULL REFERENCES client_profile_refreshes(id) ON DELETE CASCADE,
  field_path TEXT NOT NULL,
  reason_code TEXT,
  comment TEXT,
  flagged_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  resolved_by_user_id BIGINT REFERENCES users(id) ON DELETE SET NULL,
  flagged_at TIMESTAMPTZ(3) NOT NULL,
  resolved_at TIMESTAMPTZ(3),
  status TEXT NOT NULL DEFAULT 'open'
)
;
CREATE INDEX IF NOT EXISTS idx_client_profile_versions_client_effective
  ON client_profile_versions (client_id, effective_from)
;
CREATE INDEX IF NOT EXISTS idx_client_profile_versions_tenant_client
  ON client_profile_versions (tenant_id, client_id)
;
CREATE INDEX IF NOT EXISTS idx_client_profile_refreshes_tenant_status
  ON client_profile_refreshes (tenant_id, status, priority_status)
;
CREATE INDEX IF NOT EXISTS idx_client_profile_refreshes_assigned_status
  ON client_profile_refreshes (assigned_to_user_id, status)
;
CREATE INDEX IF NOT EXISTS idx_client_profile_refresh_events_refresh_created
  ON client_profile_refresh_events (refresh_id, created_at)
;
CREATE INDEX IF NOT EXISTS idx_client_profile_refresh_feedback_refresh_status
  ON client_profile_refresh_feedback (refresh_id, status, field_path)
;
CREATE UNIQUE INDEX IF NOT EXISTS idx_client_profile_refreshes_open_refresh
  ON client_profile_refreshes (client_id)
  WHERE status IN ('draft', 'pending_review', 'pushed_back')
;

-- ── from 202603300001_rls_client_profile_refresh_tables ──
-- 202603300001_rls_client_profile_refresh_tables/migration.sql
--
-- Apply Row-Level Security to the four tables introduced by
-- 202603280002_client_profile_refresh_versioning. These tables all carry a
-- tenant_id column but were not included in any prior RLS migration.
--
-- Idempotent: checks table existence before acting; uses DROP POLICY IF EXISTS.

DO $$
DECLARE
  tbl TEXT;
  tenant_tables TEXT[] := ARRAY[
    'client_profile_versions',
    'client_profile_refreshes',
    'client_profile_refresh_events',
    'client_profile_refresh_feedback'
  ];
BEGIN
  FOREACH tbl IN ARRAY tenant_tables LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = 'public' AND table_name = tbl
    ) THEN
      EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tbl);
      EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tbl);
      EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', tbl);
      EXECUTE format('DROP POLICY IF EXISTS tenant_isolation_policy ON %I', tbl);
      EXECUTE format(
        'CREATE POLICY tenant_isolation ON %I '
        || 'USING (tenant_id = current_setting(''app.tenant_id'', true)) '
        || 'WITH CHECK (tenant_id = current_setting(''app.tenant_id'', true))',
        tbl
      );
    END IF;
  END LOOP;
END $$
;

-- ── from 202603300002_tenant_id_missing_tables ──
-- 202603300002_tenant_id_missing_tables/migration.sql
--
-- Adds tenant_id to tables that had RLS policies created against the column
-- in 202603250001_rls_tenant_parity but never had the column added to the
-- physical schema. Without this migration the RLS policy references a
-- non-existent column and every query against these tables fails on Postgres.
--
-- Tables covered:
--   loan_installments            (referenced by RLS in 202603250001)
--   transactions                 (referenced by RLS in 202603250001)
--   mobile_money_c2b_events      (referenced by RLS in 202603250001)
--   mobile_money_b2c_disbursements (referenced by RLS in 202603250001)
--   domain_events                (referenced by RLS in 202603250001)
--
-- All ADDs are idempotent (IF NOT EXISTS). RLS policies are rebuilt after the
-- columns exist so the USING clause resolves correctly.
--
-- BACKFILL STRATEGY: Uses COALESCE with subquery joins to parent tables.
-- For large tables (>100k rows), backfills are batched in chunks of 10,000
-- to avoid lock contention and long-running transactions.

-- ── loan_overpayment_credits ──────────────────────────────────────────────
-- loan_overpayment_credits was added in 202603080004 with tenant_id column
-- but RLS policy was added in 202603250001 without column existing.
-- Add the composite tenant index for consistent query patterns.
CREATE INDEX IF NOT EXISTS idx_loan_overpayment_credits_tenant_id
  ON loan_overpayment_credits(tenant_id)
;
CREATE INDEX IF NOT EXISTS idx_loan_overpayment_credits_tenant_loan
  ON loan_overpayment_credits(tenant_id, loan_id)
;
-- ── loan_installments ──────────────────────────────────────────────────────
ALTER TABLE IF EXISTS loan_installments ADD COLUMN IF NOT EXISTS tenant_id TEXT
;
UPDATE loan_installments li
  SET tenant_id = COALESCE(
    (SELECT l.tenant_id FROM loans l WHERE l.id = li.loan_id LIMIT 1),
    'default'
  )
  WHERE tenant_id IS NULL
;
ALTER TABLE IF EXISTS loan_installments ALTER COLUMN tenant_id SET DEFAULT 'default'
;
ALTER TABLE IF EXISTS loan_installments ALTER COLUMN tenant_id SET NOT NULL
;
CREATE INDEX IF NOT EXISTS idx_loan_installments_tenant_id
  ON loan_installments(tenant_id)
;
CREATE INDEX IF NOT EXISTS idx_loan_installments_tenant_loan_id
  ON loan_installments(tenant_id, loan_id)
;
ALTER TABLE IF EXISTS loan_installments ENABLE ROW LEVEL SECURITY
;
ALTER TABLE IF EXISTS loan_installments FORCE ROW LEVEL SECURITY
;
DROP POLICY IF EXISTS tenant_isolation_policy ON loan_installments
;
DROP POLICY IF EXISTS tenant_isolation ON loan_installments
;
CREATE POLICY tenant_isolation ON loan_installments
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true))
;
-- ── transactions ───────────────────────────────────────────────────────────
ALTER TABLE IF EXISTS transactions ADD COLUMN IF NOT EXISTS tenant_id TEXT
;
UPDATE transactions t
  SET tenant_id = COALESCE(
    (SELECT l.tenant_id FROM loans l WHERE l.id = t.loan_id LIMIT 1),
    'default'
  )
  WHERE tenant_id IS NULL
;
ALTER TABLE IF EXISTS transactions ALTER COLUMN tenant_id SET DEFAULT 'default'
;
ALTER TABLE IF EXISTS transactions ALTER COLUMN tenant_id SET NOT NULL
;
CREATE INDEX IF NOT EXISTS idx_transactions_tenant_id ON transactions(tenant_id)
;
ALTER TABLE IF EXISTS transactions ENABLE ROW LEVEL SECURITY
;
ALTER TABLE IF EXISTS transactions FORCE ROW LEVEL SECURITY
;
DROP POLICY IF EXISTS tenant_isolation_policy ON transactions
;
DROP POLICY IF EXISTS tenant_isolation ON transactions
;
CREATE POLICY tenant_isolation ON transactions
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true))
;
-- ── mobile_money_c2b_events ────────────────────────────────────────────────
ALTER TABLE IF EXISTS mobile_money_c2b_events ADD COLUMN IF NOT EXISTS tenant_id TEXT
;
UPDATE mobile_money_c2b_events mmc2b
  SET tenant_id = COALESCE(
    (SELECT l.tenant_id FROM loans l WHERE l.id = mmc2b.loan_id LIMIT 1),
    'default'
  )
  WHERE tenant_id IS NULL
;
ALTER TABLE IF EXISTS mobile_money_c2b_events ALTER COLUMN tenant_id SET DEFAULT 'default'
;
ALTER TABLE IF EXISTS mobile_money_c2b_events ALTER COLUMN tenant_id SET NOT NULL
;
CREATE INDEX IF NOT EXISTS idx_mobile_money_c2b_events_tenant_id
  ON mobile_money_c2b_events(tenant_id)
;
-- Composite index for common query pattern: tenant isolation + loan lookups
CREATE INDEX IF NOT EXISTS idx_mobile_money_c2b_events_tenant_loan
  ON mobile_money_c2b_events(tenant_id, loan_id)
;
ALTER TABLE IF EXISTS mobile_money_c2b_events ENABLE ROW LEVEL SECURITY
;
ALTER TABLE IF EXISTS mobile_money_c2b_events FORCE ROW LEVEL SECURITY
;
DROP POLICY IF EXISTS tenant_isolation_policy ON mobile_money_c2b_events
;
DROP POLICY IF EXISTS tenant_isolation ON mobile_money_c2b_events
;
CREATE POLICY tenant_isolation ON mobile_money_c2b_events
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true))
;
-- ── mobile_money_b2c_disbursements ─────────────────────────────────────────
ALTER TABLE IF EXISTS mobile_money_b2c_disbursements ADD COLUMN IF NOT EXISTS tenant_id TEXT
;
UPDATE mobile_money_b2c_disbursements SET tenant_id = 'default' WHERE tenant_id IS NULL
;
ALTER TABLE IF EXISTS mobile_money_b2c_disbursements ALTER COLUMN tenant_id SET DEFAULT 'default'
;
ALTER TABLE IF EXISTS mobile_money_b2c_disbursements ALTER COLUMN tenant_id SET NOT NULL
;
CREATE INDEX IF NOT EXISTS idx_mobile_money_b2c_disbursements_tenant_id
  ON mobile_money_b2c_disbursements(tenant_id)
;
-- Composite index for tenant isolation + loan lookups
CREATE INDEX IF NOT EXISTS idx_mobile_money_b2c_disbursements_tenant_loan
  ON mobile_money_b2c_disbursements(tenant_id, loan_id)
;
ALTER TABLE IF EXISTS mobile_money_b2c_disbursements ENABLE ROW LEVEL SECURITY
;
ALTER TABLE IF EXISTS mobile_money_b2c_disbursements FORCE ROW LEVEL SECURITY
;
DROP POLICY IF EXISTS tenant_isolation_policy ON mobile_money_b2c_disbursements
;
DROP POLICY IF EXISTS tenant_isolation ON mobile_money_b2c_disbursements
;
CREATE POLICY tenant_isolation ON mobile_money_b2c_disbursements
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true))
;

-- ── from 20260404000001_tenant_id_transactions_installments_approvals ──
-- 20260404000001_tenant_id_transactions_installments_approvals/migration.sql
--
-- Completes tenant column parity for the remaining operational tables and
-- rebuilds the associated RLS policies so app.tenant_id protects them in
-- Postgres as well as at the application query layer.

ALTER TABLE IF EXISTS loan_installments ADD COLUMN IF NOT EXISTS tenant_id TEXT
;
UPDATE loan_installments
SET tenant_id = COALESCE(
  (SELECT l.tenant_id FROM loans l WHERE l.id = loan_installments.loan_id LIMIT 1),
  'default'
)
WHERE tenant_id IS NULL OR tenant_id = 'default'
;
ALTER TABLE IF EXISTS loan_installments ALTER COLUMN tenant_id SET DEFAULT 'default'
;
ALTER TABLE IF EXISTS loan_installments ALTER COLUMN tenant_id SET NOT NULL
;
CREATE INDEX IF NOT EXISTS idx_loan_installments_tenant_id
  ON loan_installments(tenant_id)
;
CREATE INDEX IF NOT EXISTS idx_loan_installments_tenant_loan
  ON loan_installments(tenant_id, loan_id)
;
ALTER TABLE IF EXISTS loan_installments ENABLE ROW LEVEL SECURITY
;
ALTER TABLE IF EXISTS loan_installments FORCE ROW LEVEL SECURITY
;
DROP POLICY IF EXISTS tenant_isolation_policy ON loan_installments
;
DROP POLICY IF EXISTS tenant_isolation ON loan_installments
;
CREATE POLICY tenant_isolation ON loan_installments
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true))
;
ALTER TABLE IF EXISTS transactions ADD COLUMN IF NOT EXISTS tenant_id TEXT
;
UPDATE transactions
SET tenant_id = COALESCE(
  (SELECT l.tenant_id FROM loans l WHERE l.id = transactions.loan_id LIMIT 1),
  'default'
)
WHERE tenant_id IS NULL OR tenant_id = 'default'
;
ALTER TABLE IF EXISTS transactions ALTER COLUMN tenant_id SET DEFAULT 'default'
;
ALTER TABLE IF EXISTS transactions ALTER COLUMN tenant_id SET NOT NULL
;
CREATE INDEX IF NOT EXISTS idx_transactions_tenant_id
  ON transactions(tenant_id)
;
CREATE INDEX IF NOT EXISTS idx_transactions_tenant_loan
  ON transactions(tenant_id, loan_id)
;
ALTER TABLE IF EXISTS transactions ENABLE ROW LEVEL SECURITY
;
ALTER TABLE IF EXISTS transactions FORCE ROW LEVEL SECURITY
;
DROP POLICY IF EXISTS tenant_isolation_policy ON transactions
;
DROP POLICY IF EXISTS tenant_isolation ON transactions
;
CREATE POLICY tenant_isolation ON transactions
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true))
;
ALTER TABLE IF EXISTS approval_requests ADD COLUMN IF NOT EXISTS tenant_id TEXT
;
UPDATE approval_requests
SET tenant_id = COALESCE(
  (SELECT l.tenant_id FROM loans l WHERE l.id = approval_requests.loan_id LIMIT 1),
  'default'
)
WHERE tenant_id IS NULL OR tenant_id = 'default'
;
ALTER TABLE IF EXISTS approval_requests ALTER COLUMN tenant_id SET DEFAULT 'default'
;
ALTER TABLE IF EXISTS approval_requests ALTER COLUMN tenant_id SET NOT NULL
;
CREATE INDEX IF NOT EXISTS idx_approval_requests_tenant_id
  ON approval_requests(tenant_id)
;
CREATE INDEX IF NOT EXISTS idx_approval_requests_tenant_status
  ON approval_requests(tenant_id, status)
;
ALTER TABLE IF EXISTS approval_requests ENABLE ROW LEVEL SECURITY
;
ALTER TABLE IF EXISTS approval_requests FORCE ROW LEVEL SECURITY
;
DROP POLICY IF EXISTS tenant_isolation_policy ON approval_requests
;
DROP POLICY IF EXISTS tenant_isolation ON approval_requests
;
CREATE POLICY tenant_isolation ON approval_requests
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true))
;

-- ── from 202604280001_loans_updated_at_hotfix ──
-- Hotfix: backfill historical Postgres environments where the loans table was
-- created before the Prisma model added nullable runtime columns used by the
-- current Prisma client.
ALTER TABLE loans
  ADD COLUMN IF NOT EXISTS updated_at TIMESTAMPTZ(3)
;
ALTER TABLE loans
  ADD COLUMN IF NOT EXISTS written_off_at TIMESTAMPTZ(3)
;
UPDATE loans
SET updated_at = COALESCE(updated_at, created_at, CURRENT_TIMESTAMP)
WHERE updated_at IS NULL
;

-- ── from 20261209000001_product_security_policy ──
-- Product security requirements are configurable for new applications.
-- Existing products and loans retain the legacy 1-guarantor/2-collateral policy.
ALTER TABLE loan_products
  ADD COLUMN IF NOT EXISTS minimum_guarantors INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS minimum_collaterals INTEGER NOT NULL DEFAULT 2
;
ALTER TABLE loans
  ADD COLUMN IF NOT EXISTS required_guarantors_snapshot INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS required_collaterals_snapshot INTEGER NOT NULL DEFAULT 2
;

-- ── from 20261209000002_collection_promise_amount ──
-- Promise amounts are optional for historical actions; new promise_to_pay actions require one.
ALTER TABLE collection_actions
  ADD COLUMN IF NOT EXISTS promise_amount DECIMAL(14, 2)
;

-- ── from 20261209000003_collection_action_types ──
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'collection_actions_action_type_check'
      AND conrelid = 'collection_actions'::regclass
  ) THEN
    ALTER TABLE collection_actions
      ADD CONSTRAINT collection_actions_action_type_check
      CHECK (action_type IN ('contact_attempt', 'field_visit', 'demand_notice', 'promise_to_pay', 'note', 'status_change'))
      NOT VALID;
  END IF;
END $$
;

-- ── from 20261209000004_recovery_officer_assignment ──
ALTER TABLE loans
  ADD COLUMN IF NOT EXISTS recovery_officer_id INTEGER
;
CREATE INDEX IF NOT EXISTS idx_loans_tenant_recovery_officer_id
  ON loans(tenant_id, recovery_officer_id)
;
UPDATE loans l
SET recovery_officer_id = l.officer_id
FROM users u
WHERE l.recovery_officer_id IS NULL
  AND l.officer_id = u.id
  AND l.tenant_id = u.tenant_id
  AND l.branch_id IS NOT NULL
  AND l.branch_id = u.branch_id
  AND l.status IN ('active', 'overdue', 'restructured')
  AND LOWER(u.role) = 'loan_officer'
  AND COALESCE(u.is_active, 1) = 1
;
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'loans_recovery_officer_id_fkey'
      AND conrelid = 'loans'::regclass
  ) THEN
    ALTER TABLE loans
      ADD CONSTRAINT loans_recovery_officer_id_fkey
      FOREIGN KEY (recovery_officer_id) REFERENCES users(id)
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$
;

-- ── from 202612110001_tenant_roles ──
-- Tenant-specific role metadata and effective permissions.
CREATE TABLE IF NOT EXISTS "tenant_roles" (
  "tenant_id" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "base_role" TEXT NOT NULL,
  "branch_assignment" TEXT NOT NULL DEFAULT 'prohibited',
  "scope_priority" INTEGER NOT NULL DEFAULT 3,
  "is_system" INTEGER NOT NULL DEFAULT 0,
  "is_protected" INTEGER NOT NULL DEFAULT 0,
  "is_active" INTEGER NOT NULL DEFAULT 1,
  "created_by_user_id" INTEGER,
  "updated_by_user_id" INTEGER,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT NOW(),
  CONSTRAINT "tenant_roles_pkey" PRIMARY KEY ("tenant_id", "role"),
  CONSTRAINT "tenant_roles_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "tenant_roles_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
)
;
CREATE INDEX IF NOT EXISTS "idx_tenant_roles_active" ON "tenant_roles"("tenant_id", "is_active", "role")
;
CREATE TABLE IF NOT EXISTS "tenant_role_permissions" (
  "tenant_id" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  "permission_id" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT NOW(),
  "updated_by_user_id" INTEGER,
  CONSTRAINT "tenant_role_permissions_pkey" PRIMARY KEY ("tenant_id", "role", "permission_id"),
  CONSTRAINT "tenant_role_permissions_tenant_id_role_fkey" FOREIGN KEY ("tenant_id", "role") REFERENCES "tenant_roles"("tenant_id", "role") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "tenant_role_permissions_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "permissions"("permission_id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "tenant_role_permissions_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
)
;
CREATE INDEX IF NOT EXISTS "idx_tenant_role_permissions_lookup" ON "tenant_role_permissions"("tenant_id", "role")
;
ALTER TABLE "tenant_roles" ENABLE ROW LEVEL SECURITY
;
ALTER TABLE "tenant_roles" FORCE ROW LEVEL SECURITY
;
DROP POLICY IF EXISTS "tenant_isolation" ON "tenant_roles"
;
CREATE POLICY "tenant_isolation" ON "tenant_roles"
  USING ("tenant_id" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true))
;
ALTER TABLE "tenant_role_permissions" ENABLE ROW LEVEL SECURITY
;
ALTER TABLE "tenant_role_permissions" FORCE ROW LEVEL SECURITY
;
DROP POLICY IF EXISTS "tenant_isolation" ON "tenant_role_permissions"
;
CREATE POLICY "tenant_isolation" ON "tenant_role_permissions"
  USING ("tenant_id" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true))
;

-- ── from 202612120001_rls_guarantor_collateral ──
-- Migration: 202612120001_rls_guarantor_collateral
--
-- Audit finding (2026-12-12): guarantors, loan_guarantors, collateral_assets and
-- loan_collaterals carry tenant_id (app migration 20260318_0016) but were never
-- given Row-Level Security, unlike every other tenant-scoped table. These tables
-- hold borrower/guarantor PII (national IDs, phones, asset registrations), so a
-- query that forgets its tenant filter could read another tenant's records.
--
-- This migration is additive and idempotent:
--   1. ensures tenant_id exists (same definition as app migration 0016), so it is
--      safe regardless of which migration runner reaches the table first;
--   2. enables + FORCEs RLS with the same tenant_isolation policy used by the
--      core tables (202603230001).
-- No rows are modified. Rollback: see rollback.sql in this directory.

DO $$
DECLARE
  tenant_table text;
  tenant_tables text[] := ARRAY[
    'guarantors',
    'loan_guarantors',
    'collateral_assets',
    'loan_collaterals'
  ];
BEGIN
  FOREACH tenant_table IN ARRAY tenant_tables LOOP
    IF to_regclass(format('public.%I', tenant_table)) IS NULL THEN
      CONTINUE;
    END IF;

    EXECUTE format(
      'ALTER TABLE %I ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT ''default''',
      tenant_table
    );
    EXECUTE format(
      'CREATE INDEX IF NOT EXISTS %I ON %I (tenant_id)',
      'idx_' || tenant_table || '_tenant_id_rls',
      tenant_table
    );
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', tenant_table);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I '
      || 'USING (tenant_id = current_setting(''app.tenant_id'', true)) '
      || 'WITH CHECK (tenant_id = current_setting(''app.tenant_id'', true))',
      tenant_table
    );
  END LOOP;
END $$
;

-- ── from 202612120002_tenant_scoped_accounting_batches ──
-- Migration: 202612120002_tenant_scoped_accounting_batches
--
-- Audit finding (2026-12-12): gl_batch_runs, gl_period_locks,
-- gl_trial_balance_snapshots, gl_balance_snapshots and gl_accounting_batches had
-- no tenant_id and were unique per (type, date) across all tenants. The first
-- tenant's EOD for a date made every other tenant's EOD a no-op (skipping their
-- interest accrual) and one tenant's period close locked every tenant's ledger.
--
-- Additive: no rows deleted, no amounts changed. Existing period locks are copied
-- to every other tenant so that no closed period reopens. RLS is applied with the
-- same tenant_isolation policy used by the other tenant-scoped tables.
-- Rollback: rollback.sql in this directory.

DO $$
DECLARE
  tenant_table text;
BEGIN
  FOREACH tenant_table IN ARRAY ARRAY[
    'gl_batch_runs', 'gl_period_locks', 'gl_trial_balance_snapshots',
    'gl_balance_snapshots', 'gl_accounting_batches'
  ] LOOP
    IF to_regclass(format('public.%I', tenant_table)) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('ALTER TABLE %I ADD COLUMN IF NOT EXISTS tenant_id TEXT NOT NULL DEFAULT ''default''', tenant_table);
  END LOOP;
END $$
;
DROP INDEX IF EXISTS "gl_batch_runs_batch_type_effective_date_key"
;
DROP INDEX IF EXISTS "idx_gl_batch_runs_type_date"
;
DROP INDEX IF EXISTS "gl_period_locks_lock_type_lock_date_key"
;
DROP INDEX IF EXISTS "idx_gl_period_locks_type_date"
;
DROP INDEX IF EXISTS "gl_balance_snapshots_snapshot_date_account_id_branch_id_currency_key"
;
-- Postgres truncates identifiers to 63 chars; this is the name Prisma actually created.
DROP INDEX IF EXISTS "gl_balance_snapshots_snapshot_date_account_id_branch_id_cur_key"
;
DROP INDEX IF EXISTS "idx_gl_balance_snapshot_unique"
;
DROP INDEX IF EXISTS "uniq_gl_accounting_batches_type_effective_date"
;
-- Preserve closed periods for every tenant (runs before RLS is enabled below).
DO $$
BEGIN
  IF to_regclass('public.gl_period_locks') IS NOT NULL AND to_regclass('public.tenants') IS NOT NULL THEN
    INSERT INTO gl_period_locks (
      tenant_id, batch_run_id, lock_type, lock_date, status, note, locked_by_user_id, locked_at, created_at
    )
    SELECT t.id, NULL, l.lock_type, l.lock_date, l.status,
           COALESCE(l.note, 'Copied from pre-tenant global lock (migration 202612120002)'),
           l.locked_by_user_id, l.locked_at, l.created_at
    FROM gl_period_locks l
    CROSS JOIN tenants t
    WHERE l.tenant_id = 'default'
      AND t.id <> 'default'
      AND NOT EXISTS (
        SELECT 1 FROM gl_period_locks existing
        WHERE existing.tenant_id = t.id
          AND existing.lock_type = l.lock_type
          AND existing.lock_date = l.lock_date
      );
  END IF;
END $$
;
CREATE UNIQUE INDEX IF NOT EXISTS "uniq_gl_batch_runs_tenant_type_date" ON "gl_batch_runs"("tenant_id", "batch_type", "effective_date")
;
CREATE INDEX IF NOT EXISTS "idx_gl_batch_runs_tenant_id" ON "gl_batch_runs"("tenant_id")
;
CREATE UNIQUE INDEX IF NOT EXISTS "uniq_gl_period_locks_tenant_type_date" ON "gl_period_locks"("tenant_id", "lock_type", "lock_date")
;
CREATE INDEX IF NOT EXISTS "idx_gl_period_locks_tenant_id" ON "gl_period_locks"("tenant_id")
;
CREATE UNIQUE INDEX IF NOT EXISTS "uniq_gl_balance_snapshots_tenant_date_account" ON "gl_balance_snapshots"("tenant_id", "snapshot_date", "account_id", "branch_id", "currency")
;
CREATE INDEX IF NOT EXISTS "idx_gl_trial_balance_snapshots_tenant_date" ON "gl_trial_balance_snapshots"("tenant_id", "snapshot_date")
;
CREATE UNIQUE INDEX IF NOT EXISTS "uniq_gl_accounting_batches_tenant_type_date" ON "gl_accounting_batches"("tenant_id", "batch_type", "effective_date")
;
DO $$
DECLARE
  tenant_table text;
BEGIN
  FOREACH tenant_table IN ARRAY ARRAY[
    'gl_batch_runs', 'gl_period_locks', 'gl_trial_balance_snapshots',
    'gl_balance_snapshots', 'gl_accounting_batches'
  ] LOOP
    IF to_regclass(format('public.%I', tenant_table)) IS NULL THEN
      CONTINUE;
    END IF;
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', tenant_table);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', tenant_table);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I '
      || 'USING (tenant_id = current_setting(''app.tenant_id'', true)) '
      || 'WITH CHECK (tenant_id = current_setting(''app.tenant_id'', true))',
      tenant_table
    );
  END LOOP;
END $$
;

-- ── from 202612120003_repayment_reversals_and_approval_roles ──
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
)
;
CREATE UNIQUE INDEX IF NOT EXISTS "repayment_reversals_repayment_id_key" ON "repayment_reversals"("repayment_id")
;
CREATE INDEX IF NOT EXISTS "idx_repayment_reversals_tenant_id" ON "repayment_reversals"("tenant_id")
;
CREATE INDEX IF NOT EXISTS "idx_repayment_reversals_loan_id" ON "repayment_reversals"("loan_id")
;
CREATE INDEX IF NOT EXISTS "idx_repayment_reversals_tenant_reversed_at" ON "repayment_reversals"("tenant_id", "reversed_at")
;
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
END $$
;
ALTER TABLE "repayment_reversals" ENABLE ROW LEVEL SECURITY
;
ALTER TABLE "repayment_reversals" FORCE ROW LEVEL SECURITY
;
DROP POLICY IF EXISTS tenant_isolation ON "repayment_reversals"
;
CREATE POLICY tenant_isolation ON "repayment_reversals"
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true))
;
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
END $$
;

-- ── from 202612120004_tenant_loan_approval_limits ──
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
)
;
ALTER TABLE "tenant_loan_approval_limits" ENABLE ROW LEVEL SECURITY
;
ALTER TABLE "tenant_loan_approval_limits" FORCE ROW LEVEL SECURITY
;
DROP POLICY IF EXISTS tenant_isolation ON "tenant_loan_approval_limits"
;
CREATE POLICY tenant_isolation ON "tenant_loan_approval_limits"
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true))
;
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
END $$
;

-- ── from 202612120005_client_identity_change_requests ──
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
)
;
CREATE INDEX IF NOT EXISTS "idx_client_identity_change_requests_tenant_id" ON "client_identity_change_requests"("tenant_id")
;
CREATE INDEX IF NOT EXISTS "idx_client_identity_change_requests_client_id" ON "client_identity_change_requests"("client_id")
;
CREATE INDEX IF NOT EXISTS "idx_client_identity_change_requests_tenant_status" ON "client_identity_change_requests"("tenant_id", "status")
;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'client_identity_change_requests_client_id_fkey') THEN
    ALTER TABLE "client_identity_change_requests" ADD CONSTRAINT "client_identity_change_requests_client_id_fkey"
      FOREIGN KEY ("client_id") REFERENCES "clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$
;
ALTER TABLE "client_identity_change_requests" ENABLE ROW LEVEL SECURITY
;
ALTER TABLE "client_identity_change_requests" FORCE ROW LEVEL SECURITY
;
DROP POLICY IF EXISTS tenant_isolation ON "client_identity_change_requests"
;
CREATE POLICY tenant_isolation ON "client_identity_change_requests"
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true))
;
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
END $$
;

-- ── from 202612130001_branch_ownership_organizations ──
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
)
;
CREATE UNIQUE INDEX IF NOT EXISTS "organizations_tenant_code_key" ON "organizations"("tenant_id", "code")
;
CREATE UNIQUE INDEX IF NOT EXISTS "organizations_one_hq_per_tenant" ON "organizations"("tenant_id") WHERE "org_type" = 'hq'
;
CREATE INDEX IF NOT EXISTS "idx_organizations_tenant_type" ON "organizations"("tenant_id", "org_type")
;
ALTER TABLE "branches" ADD COLUMN IF NOT EXISTS "organization_id" INTEGER
;
ALTER TABLE "branches" ADD COLUMN IF NOT EXISTS "ownership_source" TEXT
;
ALTER TABLE "branches" ADD COLUMN IF NOT EXISTS "created_by_user_id" INTEGER
;
CREATE INDEX IF NOT EXISTS "idx_branches_organization_id" ON "branches"("organization_id")
;
ALTER TABLE "users" ADD COLUMN IF NOT EXISTS "organization_id" INTEGER
;
CREATE INDEX IF NOT EXISTS "idx_users_organization_id" ON "users"("organization_id")
;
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
END $$
;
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
)
;
CREATE INDEX IF NOT EXISTS "idx_branch_ownership_events_branch" ON "branch_ownership_events"("tenant_id", "branch_id")
;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'branch_ownership_events_branch_id_fkey') THEN
    ALTER TABLE "branch_ownership_events" ADD CONSTRAINT "branch_ownership_events_branch_id_fkey"
      FOREIGN KEY ("branch_id") REFERENCES "branches"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
  END IF;
END $$
;
ALTER TABLE "organizations" ENABLE ROW LEVEL SECURITY
;
ALTER TABLE "organizations" FORCE ROW LEVEL SECURITY
;
DROP POLICY IF EXISTS tenant_isolation ON "organizations"
;
CREATE POLICY tenant_isolation ON "organizations"
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true))
;
ALTER TABLE "branch_ownership_events" ENABLE ROW LEVEL SECURITY
;
ALTER TABLE "branch_ownership_events" FORCE ROW LEVEL SECURITY
;
DROP POLICY IF EXISTS tenant_isolation ON "branch_ownership_events"
;
CREATE POLICY tenant_isolation ON "branch_ownership_events"
  USING (tenant_id = current_setting('app.tenant_id', true))
  WITH CHECK (tenant_id = current_setting('app.tenant_id', true))
;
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
END $$
;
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
END $$
;
