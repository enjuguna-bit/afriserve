# Product-Specific Lending Readiness Plan

> **For agentic workers:** Execute this plan inline under the user's existing authorization. Keep the existing repository worktree intact and use test-first changes.

**Goal:** Separate customer onboarding from loan security requirements and enforce configurable guarantor/collateral requirements per loan product.

**Architecture:** Customer readiness remains focused on reusable customer/KYC steps. Each product stores minimum guarantor and collateral counts, and each loan snapshots those counts at application time so later product edits cannot silently change an existing application. Security is checked against assets linked to the loan at approval. Existing records retain the current global policy through additive migration defaults and a backfill.

**Tech Stack:** TypeScript, Express, SQLite runtime migrations, Prisma/PostgreSQL migrations, React, Node test runner.

---

## Files and responsibilities

- `src/services/client/clientValidation.ts`, `src/services/client/clientOnboardingService.ts`, `src/domain/client/value-objects/OnboardingStatus.ts`, `src/domain/client/services/ClientOnboardingService.ts`, and `src/application/client/sagas/ClientOnboardingSaga.ts`: derive customer onboarding without imposing security requirements for every product.
- `src/services/loanWorkflowSnapshotService.ts`, `src/services/loanService.ts`, and the approval route/handler: use the loan's snapshotted policy and linked security when determining approval readiness.
- `prisma/schema.prisma`, `prisma/postgres/schema.prisma`, a new SQLite runtime migration registered by `src/db/schema.ts`, and a new PostgreSQL Prisma migration: add product policy and immutable loan snapshots without deleting data.
- `src/validators/loanSchemas.ts`, `src/routes/services/loanProductRouteService.ts`, `frontend-next/src/types/risk.ts`, and `frontend-next/src/features/loans/pages/LoanProductsPage.tsx`: configure and expose product policy.
- `frontend-next/src/features/clients/pages/ClientDetailPage.tsx`, `frontend-next/src/features/loans/pages/CreateLoanPage.tsx`, and onboarding types/hooks: present customer readiness separately from product security.
- `tests/client-onboarding-validation-contract.test.ts`, `tests/loan-workflows.test.ts`, plus focused lifecycle tests: cover product defaults, zero-requirement products, required security, and persistence across product edits.

## Task 1: Prove the current lifecycle defect

- [x] Change the onboarding contract test so a verified customer with required profile and fee steps remains complete when guarantor/collateral fields are absent.
- [x] Run the contract test against the original behavior and confirm it fails on the unconditional checks.
- [x] Add a workflow regression proving a product-specific application is blocked at approval until its required security is linked.

## Task 2: Add backward-compatible policy storage

- [x] Add `minimum_guarantors` and `minimum_collaterals` to `loan_products`, defaulting to the current global requirements of 1 and 2.
- [x] Add `required_guarantors_snapshot` and `required_collaterals_snapshot` to `loans`; backfill existing loans to 1 and 2 so future product edits do not change their requirements.
- [x] Register an additive SQLite migration and add the corresponding PostgreSQL migration and Prisma schema fields.
- [x] Verify migration idempotency and legacy-row preservation with an in-memory SQLite regression.

## Task 3: Configure product requirements

- [x] Validate both product counts as integers from 0 through 20 in create/update schemas.
- [x] Persist and return the counts in loan-product routes.
- [x] Add concise product editor controls for minimum guarantors and collateral assets; default new products to the inherited 1/2 policy and permit zero.
- [x] Test product create/read/update, zero requirements, and immutable loan snapshots through the loan workflow suite.

## Task 4: Separate customer readiness and loan approval

- [x] Remove guarantor/collateral presence and documents from customer-level completion and next-step calculation; retain security counts as informational data.
- [x] Align domain status and onboarding saga behavior with the service calculation so there is one consistent customer-ready definition.
- [x] Snapshot product requirements when a loan is created.
- [x] Build approval blockers from the loan snapshots and loan-linked guarantor/collateral counts, and enforce them on the backend approval path.
- [x] Update customer and loan screens so optional security records do not appear as mandatory onboarding steps; show product-specific requirements in the loan workflow.

## Task 5: Verify the lifecycle slice

- [x] Run focused onboarding, loan-workflow, approval, migration, and Postgres RLS contract checks; the full loan workflow suite passed 34/34, collections and promise-migration tests passed 5/5, and client-history regressions passed 2/2.
- [x] Run `npm run build:server:local`, `npm run build:frontend`, and validate both Prisma schemas. The full `build:server` Prisma client generation step remains blocked by the live server holding the Windows query-engine DLL.
- [x] Review additive migrations and confirm a test with pre-existing product and loan rows preserves both rows and applies 1/2 defaults.

## Verified follow-on stages

- [x] Centralize cumulative PAR calculations across arrears, board, and capital reports; show overlapping cumulative thresholds as separate dashboard bars and use minimum-DPD filters for PAR shortcuts.
- [x] Serialize borrower-level exposure checks at disbursement. Two separately approved applications can no longer both disburse when `ALLOW_CONCURRENT_LOANS=false`; the configured override remains effective.
- [x] Scope collection-action mutation reads and writes to the authenticated tenant.
- [x] Capture a positive promised amount and promise date for new promises, and expose next follow-up capture in the collections form. Legacy records remain readable with a null amount.
- [x] Show prior loan performance, current arrears, and exposure in loan origination; count `overdue` loans in client history exposure totals.
- [x] Add regressions for concurrent borrower disbursement, overdue loan history totals, collection tenant isolation, promise validation, and additive promise migration.
- [x] Restrict global tenant-registry routes to an administrator operating in the configured system tenant; ordinary tenant administrators cannot list or mutate the tenant registry.
- [x] Verify repayment accounting against disbursement and accrual postings: applied principal, interest, and already-charged penalties clear loan receivables; repayment does not recognize the same income again, and overpayments remain in suspense.
- [x] Tenant-scope hierarchy performance branch and client results, and aggregate branch clients and loans separately so branch counts cannot multiply collections or outstanding balances.
- [x] Tenant-scope customer report branch breakdowns, borrower-history joins, and customer-list branch/officer labels.
- [x] Re-run the full loan workflow suite and report/dashboard regression suites after the accounting and tenant-scope audit; `npm run build:server:local` and `git diff --check` pass.
- [x] Bind loan statement, schedule, instalment, repayment receipt, lifecycle-event, and GL reads to the active tenant. HQ branch scope no longer makes a raw loan ID sufficient to cross tenant boundaries.
- [x] Add tenant-query contract regressions for the statement repository, receipt lookup, and lifecycle feed.
- [x] Tenant-scope loan archive reads and conditional updates, including an archive-state and eligible-status concurrency guard.
- [x] Tenant-scope approval request list and detail reads, including tenant-consistent related-row joins.
- [x] Add regressions for cross-tenant archive attempts and HQ-scoped approval detail requests.
- [x] Scope branch detail portfolio and arrears statistics to the active tenant and require child instalments to match their loan tenant.
- [x] Make recovery ownership explicit. Active legacy loans inherit their same-tenant, same-branch active loan officer; invalid or mismatched owners stay unassigned. Reassignment is limited to admin, operations manager, and area manager roles, requires an active loan officer in the loan branch, uses a conditional update, and writes an audit event.
- [x] Distinguish field visits and demand notices from generic notes in collections, and preserve the expanded action types in SQLite and PostgreSQL constraints.
- [x] Tenant-match borrower, branch, installment, user, and collection-action joins in arrears reads; filter collections by recovery owner rather than loan originator.
- [x] Enforce complete promise date/amount when promise details are edited, and tenant-scope installment validation on collection-action creation.
- [x] Tighten dashboard hierarchy and copy from the supplied screenshot: book summary above monthly cards, prevent action arrows from crowding labels, remove duplicate customer totals and long helper paragraphs. Shorten repeated guidance on approval, borrower, loan, and collection pages.
- [x] Correct collections follow-up state handling to use an effect instead of a render-time state update, and calculate ageing bucket counts once per data refresh.
- [x] Build server and frontend; validate both Prisma schemas; pass collection workflow, promise migration, action-type migration, assignment migration, and SQLite Prisma forward-migration checks (12 checks across focused runs).
- [x] Shorten remaining page headers on loans, search, stakeholder reports, audit logs, loan products, and guarantors.
- [x] Remove repeated explanatory copy from loan creation while keeping onboarding blockers, repayment review, and local draft status visible.
- [x] Align setup-page navigation with server roles: platform, branch, hierarchy, and product setup are admin-only; user management is available to admin and IT.
- [x] Reject API requests for unknown, suspended, or deactivated tenants; keep deactivation terminal.
- [x] Run tenant-scoped background jobs once per active tenant, isolate per-tenant failures, and keep overdue candidate selection and fallback writes tenant-bound.
- [x] Tenant-scope hierarchy headquarters visibility and branch counts; add a regression for another tenant's hierarchy response.
- [x] Re-run the complete sequential test suite after the remaining fixes; it exited successfully. Frontend/server builds and both Prisma schema validations pass.
- [x] Finalise default product policies for tenant/HQ provisioning, repayment reversals, historical arrears snapshots, and promise outcomes; record implementation and environment gates separately.

## Finalized product-policy defaults

These defaults close the policy questions raised in this audit. They define intended behavior; they do not imply that unimplemented workflows are already live.

### Tenant and headquarters provisioning

- A platform `super_admin` is a distinct control-plane role. Only this role may administer tenants across tenant boundaries. Tenant `admin` users, including admins in the default tenant, remain tenant-scoped. Bootstrap platform access out of band; there is no public claim endpoint.
- Branches and the headquarters belong to the tenant. Provisioning creates exactly one headquarters branch and the initial tenant-admin invitation as one idempotent setup operation. Keep the tenant in `provisioning` until the invite is accepted; failed invite delivery must not leave a usable tenant without an administrator.
- The administrator sets their own password through a single-use, hashed, 24-hour invite token. Never return plaintext credentials, create shared default passwords, or log invite tokens. Suspension blocks new access; deactivation is terminal and preserves records.

### Repayment reversals

- Allow full reversals only. Correct a partial amount by reversing the original in full and recording a replacement payment. Preserve the original repayment; create a separate linked reversal with actor, approver, reason, amount, and effective business date.
- Require maker-checker approval: a payment-authorized user may request a reversal, and a different finance/admin/operations approver must approve it. No self-approval or backdated accounting date.
- Restore allocations, installment state, suspense credits, mobile-money reconciliation, statements/reports, and the related GL journal as one idempotent workflow. Never expose a GL-only reversal as a repayment correction. Require provider reconciliation before reversing an external mobile-money payment. Legacy payments without allocation provenance require a documented finance adjustment.

### Historical arrears movement

- Store an immutable, tenant-scoped loan snapshot once per tenant business date at close, using the tenant timezone (Africa/Nairobi until configured). Include loan status, schedule version, days past due, overdue amount by component, outstanding principal, and risk bucket. Retain snapshots at least as long as the related financial and audit records; retain closed and written-off loans in history, excluding them from active PAR after their effective closure/write-off date.
- Restructures and write-offs take effect on their recorded business date. Historical reports read stored snapshots; current arrears reports continue to use the live schedule.
- History starts on rollout. Do not synthesize pre-rollout movement from today's schedule. Show the first available snapshot date and label earlier dates unavailable.

### Automatic promise outcomes

- A promise is kept only when cumulative, posted, non-reversed repayments applied to that loan reach the promised amount by the end of its due business date. Pending funds, suspense credits, and later payments do not qualify.
- At close on the due date, classify a shortfall as broken and retain the partial amount. Late payments do not reopen the promise; staff must record a new promise. A collection manager may override an outcome only with a reason and immutable audit event.
- Legacy promises without an amount are exempt. Outcomes are append-only except through the audited override path.

### Existing defaults retained

- Existing customer onboarding requirements remain mandatory until tenant configuration is implemented. New loan products default to one guarantor and two collateral assets; product settings may set either minimum to zero.
- Select security for each loan. Do not automatically reactivate released collateral or pledge every customer security item. Existing loan-security links remain unchanged during rollout; the current auto-link saga is a code gap against this policy.
- PAR thresholds remain system defaults of 1/30/60/90 days, with NPL from day 91. Use gross outstanding principal for active and restructured exposure; exclude closed and written-off loans after their effective date.
- Keep overpayments as unapplied borrower credits in suspense until an authorized allocation or refund is recorded. Do not automatically offset later installments or issue refunds.
- A positive residual written-off balance blocks new disbursement. Multiple applications may coexist, but concurrent disbursement follows `ALLOW_CONCURRENT_LOANS`. The graduated borrower limit is advisory; product limits and hard exposure checks remain blocking controls.

## Remaining implementation and deployment work

### Product workflows not yet implemented

- **Provisioning:** `/api/admin/tenants` still creates only the registry row. Add the `provisioning` lifecycle, one-per-tenant headquarters branch, secure invitation delivery/acceptance, atomic setup, and dedicated `super_admin` authorization before enabling the policy above. The current default-tenant admin fallback is not a separate platform role.
- **Repayment reversals:** there is no repayment-level reversal endpoint or linked reversal record. Existing repayments lack the installment-allocation provenance needed for safe schedule restoration. Implement the approved workflow above before exposing repayment correction.
- **Arrears snapshots:** reports currently derive arrears from the live schedule and cannot reconstruct historical balances after repayments or restructures. Add the dated snapshot store, tenant business-date job, idempotent capture, and as-of report path before labeling movement data historical.
- **Promise outcomes:** promises have no persisted outcome state or evaluator. Add the outcome migration, tenant-scoped due-date evaluator, repayment qualification rules, audited manager override, and report/UI status before claiming automatic outcomes are active.

### Environment checks still blocked

- **PostgreSQL runtime verification:** both Prisma schemas validate and PostgreSQL migration contracts pass, but live migration/drift and RLS behavior need a configured PostgreSQL database and shadow database. The existing SQLite drift command compares against a stale ignored CI snapshot; that snapshot was left untouched.
- **Accounting activation:** integration tests use `ACCOUNTING_GL_SHADOW_MODE=true`, which logs rather than posts real GL entries. Confirm staging parity and the production setting before enabling live posting.

## Follow-up implementation (2026-12-11)

- [x] Remove automatic loan-security linking. Customer guarantors and collateral are now linked to a loan only through the explicit loan-level selection routes; released collateral is not reactivated as part of loan creation.
- [x] Preserve overdue loan status during a partial repayment while an overdue installment remains, and return the loan to active after the overdue installment is cleared.
- [x] Verify the continuous customer onboarding → loan application → selected security → approval/disbursement → overdue status → idempotent repayment → arrears cure flow against isolated SQLite integration data.

Verification: `tests/loan-lifecycle-continuity.test.ts` passes; `tests/loan-workflows.test.ts` passes all 35 scenarios; the full `npm test` suite passes. PostgreSQL runtime behavior and GL activation remain environment-gated as listed above.
