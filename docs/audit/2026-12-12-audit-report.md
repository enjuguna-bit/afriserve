# AfriserveBackend audit report, 2026-12-12

Branch: `audit/2026-12-12-hardening`. Rollback point: tag `audit-baseline-2026-12-12`
(commit `cbbd445`, which snapshots the work in progress before the audit). `master`/`main` are untouched.
Nothing was pushed. No customer or financial records were deleted. No validation or security control was disabled.

This report states only results that were actually run. Anything not run is marked **not verified**.

## 1. Baseline (before any change)

| Check | Command | Result |
|---|---|---|
| Backend tests | `npm test` | 910 passing checks, **1 failing file** (`tests/tenant-user-login-discovery.test.ts`) |
| Backend typecheck | `npm run typecheck` | pass |
| Backend lint | `npm run lint` | **4 errors** (`no-useless-escape`, `userAccountActionRouteModule.ts`) |
| Frontend typecheck | `cd frontend-next && npx tsc -p tsconfig.app.json --noEmit` | pass |
| Frontend build | `cd frontend-next && npm run build` | pass |
| Frontend lint | `cd frontend-next && npx eslint .` | **7 errors, 1 warning** (React hooks / compiler rules) |

### Architecture (summary)
- Node 22, TypeScript, Express 5, Prisma 6. SQLite in dev and tests; Postgres in production.
- Tenant isolation works in layers:
  1. AsyncLocalStorage tenant context (`runWithTenant`);
  2. a Prisma extension that injects `tenant_id` on tenant models;
  3. hand-written `tenant_id` filters in raw SQL;
  4. on Postgres only, RLS with `app.tenant_id` set via `set_config`, using FORCE ROW LEVEL SECURITY.
- Hierarchy: tenant > HQ/region > branch > user. Branch scope comes from the user's role (`hierarchyService` scope conditions).
- Money paths:
  - Repayments need an idempotency key and use a conditional balance update.
  - GL journals must balance, and DB triggers keep them append-only.
  - Period-lock trigger. Write-off goes through maker-checker. Loan approval runs a maker-checker check.

## 2. Findings and fixes

| # | Severity | Finding | Fix | Commit |
|---|---|---|---|---|
| F1 | High (broken workflow) | `/api/auth/me` did not return `tenantId`, so the client lost tenant context after login discovery (the failing baseline test). | Return the session `tenantId`. | `d61038e` |
| F2 | High (tenant isolation, Postgres) | `guarantors`, `loan_guarantors`, `collateral_assets` and `loan_collaterals` had no forced RLS. | Idempotent migration: `tenant_id` + index + ENABLE/FORCE RLS + `tenant_isolation` policy (USING and WITH CHECK). | `02e0109` |
| F3 | Critical (financial integrity, concurrency) | Loan approve and reject used read-then-write. Two concurrent approvals could both pass, risking double approval or disbursement. | Conditional `updateMany … where status='pending_approval'`; a count other than 1 now returns `LoanStateConflictError` (409). The race test failed on the old code and passes now. | `eed25c0` |
| F4 | Medium (governance) | Admins always bypassed maker-checker, and there was no way to set approval limits. | `MAKER_CHECKER_ADMIN_OVERRIDE` switch (default `true`, so existing behaviour is kept) and opt-in `LOAN_APPROVAL_LIMITS_JSON` per-role limits (403 "Approval limit exceeded"). Applied in approveLoan, rejectLoan and approvalWorkflowService. | `eed25c0` |
| F5 | Medium (security) | JWT verify did not pin the algorithm. | `algorithms: ["HS256"]` on verify and `algorithm: "HS256"` on sign (auth middleware and token rotation). | `eed25c0` |
| F6 | Critical (multi-tenant financial integrity) | EOD/EOM batch runs, period locks, trial-balance and balance snapshots, and accounting batches were **global**. One tenant's EOD locked every tenant's day; trial-balance snapshots summed journals across tenants; the second tenant's EOD collided on a global unique key. The interest accrual candidate query also ignored tenant. | `tenant_id` on the 5 tables with per-tenant unique keys. Every one of the 24 SQL sites in `accountingBatchService` is tenant-scoped, and so are the period-lock checks in `generalLedgerService` and the accrual candidates. Existing `default` locks are **copied to every tenant**, so no closed period reopens. The lock trigger is now tenant-aware. Postgres adds RLS on the 5 tables. | `e827920` |
| F7 | High (defect found by the simulation) | Posting (disbursement or repayment) into a closed day returned **500** (Prisma P2003). The Prisma-path lock check compared a DateTime against TEXT `YYYY-MM-DD`, so it never matched, and the DB trigger aborted instead. | Lock lookup by date text (`findActivePeriodLockTx`). The API now returns a clean **409**. | `e827920` |
| F8 | Low (frontend quality/perf) | 7 React lint errors: setState inside effects (extra render passes) and a memo the compiler could not preserve. | Render-phase derivations in the Clients, Loans, Collections, Dashboard and Reports pages; plain computation in RoleManagementPage. The look is unchanged. | `32c519c` |
| F10 | Medium (report consistency) | The capital-adequacy PAR counted days past due on UTC dates, while the portfolio and arrears reports use Kenya time, so PAR could differ by a day between reports. **Business decision (user, 2026-12-12): Kenya time (UTC+3) is the business day.** | Shared `src/domain/businessDate.ts` (a pure move of the portfolio report helpers). The capital-adequacy PAR query and its as-of date now use it. New test `tests/capital-adequacy-business-date.test.ts` fails on the old code and passes now. | `927677d` |
| F9 | Low | 4 `no-useless-escape` lint errors. | Removed. | `d61038e` |
| F11 | High (missing workflow) | No way to correct a mistaken repayment (outstanding item 1). **Business decisions (user, 2026-12-12): finance requests and approves reversals with maker-checker; open periods only; a reversal reopens a closed loan.** | `repayment_reversals` compensating record plus a mirror GL journal (`loan_repayment_reversal`). Flow: `POST /api/repayments/:id/reversal-requests` → `POST /api/repayment-reversals/:id/approve|reject` by a *different* finance user (the admin override never applies here). LIFO: only the latest unreversed repayment of a loan. Closed period → 409. Written-off loans → refused. Restores balance, repaid_total, instalments and penalty; an unused overpayment credit is marked reversed; a closed loan becomes active/overdue. Reports and totals exclude reversed repayments; lists keep them, flagged with `reversal_id` and `reversed_at`. | `6dde21f` |
| F12 | Medium (governance) | Loan approval roles. **Decision: admins, branch managers and investors approve and decline loans.** | `loan.approve.standard` and `loan.reject.standard` policies are now admin, operations_manager and investor. Finance and area managers get 403 (finance keeps its high-risk review role for write-offs and restructures). Investors gain loan.view, loan.approve and loan.reject. The UI shows the actions only to those roles. | `6dde21f`, `138d7e7` |
| F13 | Medium (governance) | Admins could approve their own loans by default (`MAKER_CHECKER_ADMIN_OVERRIDE` defaulted to `true`, F4). The user required "nobody approves or reverses their own entry". | The default is now `false` (strict). The legacy integration harness sets it to `true` explicitly; the new tests run strict. | `6dde21f` |
| F14 | Medium (defect) | `POST /api/loans/:id/reject` fell through the path permission map to `loan.create`, so a branch manager without loan.create could not decline. This predates the audit. | Mapped to `loan.reject`. | `6dde21f` |
| F15 | Medium (governance) | **Decision: investors approve any amount; admins, area managers and investors set the branch-manager approval limit, tenant-wide.** | `tenant_loan_approval_limits` table. `GET /api/loan-approval-limits` and `PUT /api/loan-approval-limits/branch-manager` ({maxPrincipal}, null clears it; audited). Admins and investors are always unlimited. A tenant limit overrides the server-level `LOAN_APPROVAL_LIMITS_JSON`. | `6dde21f` |
| F16 | Medium (admin tooling) | No way to grant or remove a permission for everyone in a role at once. **Decision: admins and IT; "deactivate" means revoke the permission.** | `POST` and `DELETE /api/access/roles/:roleKey/permissions/:permissionId` (role aliases such as branch_manager accepted). Protected roles (admin, it) are refused; idempotent (`changed` flag); returns `affectedUserCount`; audited; sessions of that role's users are invalidated so the change takes effect at once. The role management page has a one-step form with a confirmation. | `6dde21f`, `138d7e7` |
| F17 | High (control gap) | Admins could overwrite a client's National ID or phone directly (one person, a free-text reason, and only the new value in the audit log). KRA PIN could be changed by any loan officer. Profile-refresh drafts with ID or phone changes could be approved by a branch manager. **Decisions (user, 2026-12-12): loan officers, branch managers and admins request; only an admin approves, never the requester; KYC is left as it is; loan account numbers (`loans.external_reference`, used for M-Pesa matching) are not editable.** | New maker-checker flow: `POST /api/clients/:id/identity-change-requests` ({nationalId?, phone?, kraPin?, reason ≥ 10 chars, evidenceUrl?}), `GET /api/client-identity-change-requests`, `POST …/:id/approve`, `…/reject` (note required) and `…/cancel` (requester only). Guards: client in the requester's scope; formats checked; at least one real change; duplicate National ID → 409; one pending request per client; a phone already on another client is flagged as a warning. Approval is one transaction: the request is claimed with a conditional update, the current values must still equal the "from" values (else 409 stale, nothing applied), duplicates are re-checked, then the client row is updated. The audit log keeps the old and new values, requester and approver. Direct `PATCH /api/clients/:id` now refuses any change to those three fields (409 `IDENTITY_CHANGE_REQUIRES_APPROVAL`), admins included. Profile-refresh approval of a draft that changes phone, National ID or KRA PIN now needs an admin who did not request or submit it. UI: a correction panel on the client page, an admin queue on the approvals page, and the edit form shows the three fields read-only with a link to the request. | `1cbd20b`, `3c07aee` |
| F18 | Medium (role definitions) | Role audit (script `.runtime/role-audit.mjs` over `ROLE_PERMISSION_MATRIX`, `rbacPolicies` and the path-permission map): cashiers held `client.view` but the `clients.read` policy left them out, so they could not open the client they were taking a payment from; IT held `audit.view` but both audit policies left IT out. **Decisions: cashiers can open clients; IT reads audit logs.** | `clients.read` adds cashier (and the role catalog gives cashier `clients:view`). `audit.logs.read` adds it; `audit.trail.read` adds it. Frontend borrower menu and the audit-log route follow the same lists. | `1cbd20b`, `3c07aee` |
| F19 | Medium (UX) | Onboarding and loan origination were too complicated (user, 2026-12-12). The register form showed every field. Onboarding steps sat ~1,500 px down the client page in a gated step list. The duplicate check on the register form used a raw `fetch` without the auth token, so it always got 401 and **never warned** about duplicates. | Register form: name, phone and National ID only; everything else is under "Add more details now (optional)". The duplicate check now uses the authenticated API (debounced, exact matches): a matching National ID blocks submit, a matching phone warns, and both link to the existing client. Client page: one onboarding checklist at the top (photo, GPS pin with "Use my current location", KYC, registration fee; guarantors and collateral are optional extras). Each item is one short form, with rarely used fields under "More". A "Ready for a loan" card appears when done. Order is no longer forced by the UI, except that "Mark KYC verified" needs the photo, GPS pin and an ID document (the ID-document rule is new and UI-only; the backend never enforced an order). | `569fef3` |
| F20 | High (defect) | Loan wizard: on Step 2, "Continue" was replaced in place by the "Create loan" submit button, so one click **created the loan and skipped the Review step** (seen in the browser walkthrough). | The two buttons have distinct React keys, and `submitLoan` refuses to submit unless the Review step is showing. Verified in the browser: Continue now shows "Step 3 of 3" with the schedule preview. | `569fef3` |
| F21 | Medium (UX gap) | Products need guarantors and collateral **linked to the loan** before approval (default 1 and 2). The wizard said "Ready" with 0 of each, every new loan reached the approver as "Needs officer follow-up", and linking meant searching by ID on the Security tab. Note: the `autoLinkedGuarantors`/`autoLinkedCollaterals` fields in the `loan.created` audit entry are only counts; nothing is linked automatically. | The wizard shows "Security needed before approval" with the product's requirement and what the borrower has on file. After creation it opens the loan's Operations tab. A new "Security for approval" card (in the blockers card and on the Security tab) lists the borrower's registered guarantors and collateral, with per-item "Link" buttons and a "Link from borrower profile" button that links what is needed. If the profile is short, it links to the client page with the add form open (`?add=guarantor` or `?add=collateral`). The manual search forms are now under "Link a different guarantor/asset". | `569fef3` |
| F22 | Medium (defect) | `GET /api/loans/:id/disbursements` (read-only history) was mapped to the `loan.disburse` permission because the path contains "disburse", so loan officers and area managers, whom the route allows, got 403 on every loan page. | GET now needs `loan.view`; POST `/disburse` still needs `loan.disburse`. Test added. | `1d7d8bc` |
| F23 | Low (noise) | Every approvals and loan page made a request that always failed before retrying the real route: `GET /api/loans/approval-requests` (400, matched `/loans/:id`) and `GET /api/loans/:id/collateral` (404). | The frontend now calls `/api/approval-requests` and `/api/loans/:id/collaterals` directly. | `569fef3` |

Checked and found sound (no change needed):
- Repayment idempotency and the atomic conditional balance update.
- GL rejects unbalanced journals; GL is append-only (DB triggers).
- DB trigger rejects non-positive repayments.
- Write-off goes through maker-checker: finance requests and HQ reviews.
- Postgres RLS is forced on the core tables.
- The IDOR sweep found no cross-tenant read or write (see §4).
- PAR thresholds come from one source (`src/domain/portfolioRisk.ts`), and every PAR/aging query measures days past due from the oldest unpaid installment.

## 3. Migrations added (all with rollback)

| Dialect | Migration | Rollback |
|---|---|---|
| Postgres | `prisma/postgres/migrations/202612120001_rls_guarantor_collateral/migration.sql` | `…/rollback.sql` |
| Postgres | `prisma/postgres/migrations/202612120002_tenant_scoped_accounting_batches/migration.sql` | `…/rollback.sql`. It **refuses** instead of deleting if per-tenant rows would collide under the old global keys. |
| SQLite (runtime) | `src/migrations/20261212_0028_tenant_scoped_accounting_batches.ts`, registered in `src/db/schema.ts` | **Correction:** this `down()` is forward-only (it does not undo the change). The rollback point for SQLite is the tag `audit-baseline-2026-12-12` plus a DB backup taken before deploying. |
| Postgres | `prisma/postgres/migrations/202612120003_repayment_reversals_and_approval_roles/migration.sql` | `…/rollback.sql`: refuses while any reversal row exists (RLS is disabled first so rows of every tenant are counted). |
| Postgres | `prisma/postgres/migrations/202612120004_tenant_loan_approval_limits/migration.sql` | `…/rollback.sql`: refuses while any limit row exists. |
| SQLite (runtime) | `src/migrations/20261212_0029_repayment_reversals_and_approval_roles.ts` | `down()` refuses while rows exist; otherwise drops the table and restores the approval-request trigger. |
| SQLite (runtime) | `src/migrations/20261212_0030_tenant_loan_approval_limits.ts` | `down()` refuses while rows exist. |
| Postgres | `prisma/postgres/migrations/202612120005_client_identity_change_requests/migration.sql` (table, FK to clients ON DELETE RESTRICT, forced RLS, permission grants) | `…/rollback.sql`: refuses while any request row exists. Grants are kept. |
| SQLite (runtime) | `src/migrations/20261212_0031_client_identity_change_requests.ts` | `down()` refuses while rows exist; otherwise drops the table. |

Schema changes: `prisma/schema.prisma`, plus `prisma/postgres/schema.prisma` regenerated with `node scripts/prisma-manager.mjs generate-schema`.

Migration verification:
- **Postgres engine (PGlite, in-process Postgres)**. The base schema came from `prisma migrate diff --from-empty --to-schema-datamodel`; then 0001 and 0002 were applied. Results:
  - each tenant sees only its own rows;
  - a cross-tenant INSERT is blocked, and cross-tenant UPDATE and DELETE affect 0 rows;
  - re-applying is idempotent;
  - locks were copied to the second tenant;
  - RLS is forced on all 5 batch tables;
  - no Prisma-expected index is missing;
  - a duplicate run for the same tenant is blocked;
  - the rollback refuses while duplicates exist, and works otherwise.
- **SQLite**: `PRISMA_SQLITE_DIFF_URL=file:<scratch>/drift.sqlite node scripts/check_prisma_drift.mjs sqlite` reported "SQLite drift matches the current legacy baseline."
- **Not verified on a live Postgres server.** Run both migrations on staging first. The early Postgres migration files are in SQLite dialect, so the full chain cannot be replayed from empty on Postgres (a pre-existing issue).

## 4. New tests

| File | What it proves | Result |
|---|---|---|
| `tests/tenant-idor-sweep.test.ts` | Finds every parameterised GET route in `src`, calls each as a tenant-B admin with tenant A's IDs, and attempts 7 mutations. Includes positive controls. | 34 routes: `{"200":4,"403":1,"404":29}`. None of the four 200 responses contained tenant A's marker name or phone, and none came from a record-detail route (a 2xx from a record-detail route counts as a leak on its own). **0 leaks, 0 accepted mutations.** |
| `tests/loan-approval-governance.test.ts` | Concurrent approve (exactly one wins), approval limit, admin override switch, reject race. | 4/4 pass (the race test failed on the old code). |
| `tests/accounting-batch-tenant-isolation.test.ts` | Tenant A's EOD does not lock tenant B; both tenants can run EOD for the same date; the trial balance is per tenant. | 2/2 pass (both failed on the old code). |
| `tests/mfi-full-lifecycle-simulation.test.ts` | Full MFI run: tenant registration → HQ/branch/users → client onboarding → loan create/approve/disburse → repayments (including a duplicate idempotency key) → write-off via maker-checker → EOD/period close → disbursement into the closed day must return 409. Invariants: I1 debits = credits; I2 GL receivable = Σ balances of active/overdue/restructured loans; I3 a duplicate repayment is not applied twice; I4 no posting into a closed period. | 1/1 pass |
| `tests/postgres-rls-migration-contract.test.ts` | Extended for 0001 and 0002. | pass |
| `tests/approval-roles-and-reversals.test.ts` | Approval roles (finance and area manager 403; investor, branch manager and a second admin 200; admin self-approve 403); every reversal guard (role, reason, LIFO, duplicate, self-approval, generic review path refused); balance, repaid_total and the closed-loan reopen; collections report excludes the reversed amount; closed period 409; cross-tenant 404; books invariants (debits = credits, GL receivable = balances, unreversed applied = repaid_total) at every stage. | pass |
| `tests/approval-limits-and-bulk-role-permissions.test.ts` | Who may read and set the limit; a branch manager over the limit gets 403 and an investor approves any amount; bulk grant and revoke across every user of a role, idempotency, protected-role refusal, IT allowed, other roles 403. | pass |
| `tests/client-identity-change-requests.test.ts` | F17/F18 end to end in a fresh tenant: cashier, finance and IT cannot request; validation (reason, no-op, KRA format); duplicate National ID 409; one pending per client; branch manager and requester cannot approve; cross-tenant 404; admin approval applies the change and KYC is unchanged; a second approval 409; admin self-approve 403; reject needs a note; only the requester cancels; a profile refresh changing the ID needs a different admin (branch manager 403, drafter 403); a request made stale by that refresh is refused (409) and stays pending; the audit entry holds requester, approver and from/to values; IT reads `/api/audit-logs` and `/api/system/audit-trail`; cashier reads clients. | 1/1 pass |
| `tests/auth-security.test.ts` | Updated: a direct admin edit of phone/National ID is now 409 `IDENTITY_CHANGE_REQUIRES_APPROVAL`; the duplicate-ID check runs through the request flow. | pass |
| `tests/loan-workflows.test.ts` | Extended (F22): a loan officer gets 200 on `GET /api/loans/:id/disbursements` and still 403 on `POST /api/loans/:id/disburse`. | pass |
| `tests/accounting-capital-routes.test.ts` | Period-lock contract changed from "global" to "tenant-scoped, both migrations exist, every lock query filters by tenant". | pass |

## 5. Final verification (commands run on the final commit)

| Check | Command | Commit | Result |
|---|---|---|---|
| Backend full suite | `npm test` (build:server + all test files) | `32c519c` | exit 0. 131 test files: **823 tests, 820 pass, 0 fail, 3 skipped, 0 cancelled.** The 3 skips are the live-Postgres RLS tests (they need a Postgres server). |
| Report, dashboard and accounting regression after F10 | `npm run build:server`, then `node scripts/run-node-tests.mjs` on the 21 files matching report, portfolio, arrears, dashboard, capital, mfi-full and accounting-batch | `927677d` | exit 0. **62 tests, 62 pass, 0 fail.** |
| F10 test against the old code | `reportQueryService.ts` temporarily reverted, then `node scripts/run-node-tests.mjs tests/capital-adequacy-business-date.test.ts` | old code | **fails** as expected ("29 Kenya days past due is not PAR30", actual 800). Fix restored afterwards. |
| Backend lint | `npm run lint` | `927677d` | exit 0 |
| Backend typecheck | `npm run typecheck` | `927677d` | exit 0 |
| Frontend lint | `cd frontend-next && npx eslint .` | `32c519c` | 0 errors, 0 warnings (baseline: 7 errors, 1 warning) |
| Frontend typecheck | `cd frontend-next && npx tsc -p tsconfig.app.json --noEmit` | `32c519c` | exit 0 |
| Frontend build | `cd frontend-next && npm run build` | `32c519c` | pass |
| Backend full suite after F11–F16 | `node scripts/prisma-manager.mjs generate-clients`, `npx tsc -p tsconfig.json`, `node scripts/run-node-tests.mjs` | `6dde21f` | 134 test files: **828 tests, 823 pass, 2 fail, 3 skipped (live Postgres), 0 cancelled.** The 2 failures were caused by the new decisions: (a) the governance test expected an admin approval limit, but admins are now always unlimited, so the test was rewritten to limit branch managers and prove admins are not limited; (b) the read-only pending-approval queue had reused the approve-role list, so area managers and finance lost the queue. The queue now has its own read policy (`loan.pending_approval.view`: admin, branch manager, finance, area manager, investor). |
| Affected files re-run after those two fixes | `npx tsc -p tsconfig.json`, then `node scripts/run-node-tests.mjs` on loan-approval-governance, loan-workflows, rbac-contracts, postgres-rls-migration-contract, approval-limits-and-bulk-role-permissions, approval-roles-and-reversals and the rbac/policy/permission files | fix commit | exit 0. **66 tests, 66 pass, 0 fail.** The whole suite was not re-run after this narrow fix. |
| SQLite migrations and drift | `node dist/scripts/verify_runtime_migrations.js` on a scratch DB, then `check_prisma_drift.mjs sqlite` | `6dde21f` | "SQLite drift matches the current legacy baseline." |
| Backend lint and typecheck | `npm run lint`, `npm run typecheck` | fix commit | exit 0, exit 0 |
| Frontend typecheck, lint, build | `npx tsc -p tsconfig.app.json --noEmit`, `npx eslint .`, `npm run build` | `138d7e7` | exit 0, 0 problems, pass |
| Backend full suite after F17/F18 | `node scripts/prisma-manager.mjs generate-schema`, `generate-clients`, `npx tsc -p tsconfig.json`, `node scripts/run-node-tests.mjs` | working tree before `1cbd20b` | 135 test files: **830 tests, 826 pass, 1 fail, 3 skipped (live Postgres), 0 cancelled.** The failure was `rbac-policy-drift`: I had removed IT from `clients.read` while the role catalog still gives IT `clients:view`. IT was put back (no behaviour change: IT has no `client.view` permission, so it is still refused); the mismatch is outstanding item 22. |
| Affected files re-run after that fix | `npx tsc -p tsconfig.json`, then `node scripts/run-node-tests.mjs` on rbac-policy-drift, client-identity-change-requests, rbac-contracts, auth-security, client-profile-refresh, postgres-rls-migration-contract | `1cbd20b` | exit 0. **55 tests, 55 pass, 0 fail.** The whole suite was not re-run after this one-line fix. |
| SQLite migrations and drift (0031) | `verify_runtime_migrations.js` on a scratch DB (0031 applied), then `check_prisma_drift.mjs sqlite` | `1cbd20b` | "SQLite drift matches the current legacy baseline." |
| Backend lint and typecheck | `npm run lint`, `npm run typecheck` | `1cbd20b` | exit 0 after removing an unused helper (lint first reported 1 error) |
| Frontend typecheck, lint, build | `npx tsc -p tsconfig.app.json --noEmit`, `npx eslint .`, `npm run build` | `3c07aee` | exit 0, 0 problems, pass |
| Browser walkthrough of F17/F18 | Playwright against a throwaway SQLite DB under `.runtime` | `3c07aee` | Edit form: identity fields read-only with the request link. Officer request: row shown with "You made this request" and a Cancel button. Second admin approves from the Approvals queue: the client page shows the new National ID and KRA PIN. Cashier opens the client page (no request button). IT opens /admin/audit-logs and sees 1 `client.identity_change.approved` row. |
| Backend tests after F22 | `npm run build:server`, then `node scripts/run-node-tests.mjs tests/loan-workflows.test.ts tests/auth-security.test.ts tests/rbac-policy-drift.test.ts` | `569fef3` | exit 0. **70 tests (33 + 35 + 2), 70 pass, 0 fail.** The whole suite was not re-run. |
| Frontend typecheck, lint, build after F19–F23 | `npx tsc -p tsconfig.app.json --noEmit`, `npx eslint .`, `npm run build` | same | no errors, 0 problems, pass |
| Browser walkthrough of F19–F21 | Playwright against a throwaway SQLite DB under `.runtime` | same | Register form: 3 visible inputs; a duplicate National ID and phone were both flagged and submit was disabled. Checklist at the top of the client page (y≈369 px, was ≈1,500 px); photo → GPS → ID upload → "Mark KYC verified" (disabled until the ID was uploaded) → fee; the client became ready. Wizard: Step 2 → Continue → "Step 3 of 3" Review → Create loan → loan page. Security card: "Guarantors 0 of 1, Collateral 0 of 2" with the add link; after 1 guarantor and 2 assets were registered on the client, "Link from borrower profile" cleared both blockers and the admin's "Approve loan" button became enabled. |

Note on counts: the baseline figure of "910 passing checks" was counted from a different summary of the earlier run, so it is not directly comparable with the 823 node:test tests above. What matters is that the baseline had 1 failing file and the final run has 0 failures.
Not run on the final commit: the whole suite after F10 (only the 21 related files were re-run), the frontend Playwright e2e, and anything against a live Postgres server.

## 6. Outstanding items and business decisions (documented, not changed)

1. ~~Repayment reversal workflow is missing~~: **resolved by F11.** Still open: LIFO is a technical rule (only the latest repayment can be reversed; to fix an older one, reverse the newer ones first); the mobile-money receipt log in `monitorReports.ts` still lists reversed repayments without a flag; a reversal in a closed period needs the period reopened first. Original note: Reversals must be compensating entries: a DB trigger forbids non-positive repayments, so a separate `repayment_reversals` table is needed. About 24 report queries would then have to exclude reversed repayments. **Business decisions needed:** who may reverse (maker-checker?), the time window, LIFO allocation, whether a reversal reopens a closed loan, and how penalties are handled.
2. ~~Approval limits off and admin override on by default~~: **changed by F13 and F15.** The `MAKER_CHECKER_ADMIN_OVERRIDE=true` emergency switch still exists; it can be removed entirely if no one needs it. Original note: The mechanism exists (F4). The limits and whether admins may self-approve are governance decisions; set them through env.
3. `repayments.external_receipt` is unique globally, not per tenant: tenant B can be blocked from using a receipt number tenant A already used. Changing this needs a migration and a decision on receipt numbering.
4. `gl_journals @@unique(reference_type, reference_id)` is global. This is low risk because IDs are global.
5. Postgres `audit_logs` has RLS enabled but not FORCEd. Deferred, because cross-tenant admin audit views may depend on it.
6. Login discovery runs one query per tenant on each login (needed under RLS). An email that exists in more than one tenant cannot log in; this needs a tenant picker or a policy decision.
7. Repayments and disbursements after EOD are refused for that day (409). This is operational policy: either back-date into the next open day, or reopen the period through an approved unlock.
8. ~~Business timezone mismatch in capital-adequacy PAR~~: **resolved by F10** (decision: Kenya time, UTC+3). Still open: the offset is a single constant in `src/domain/businessDate.ts`, not configurable per tenant. The overdue, collections and aging queries in `reportQueryService.ts` (around lines 860 and 1107) still compare dates in UTC; aligning them is a follow-up.
9. SQLite has no RLS backstop; isolation there relies on the app layers only. Use Postgres in production.
10. `ACCOUNTING_GL_SHADOW_MODE=true`: the GL subscriber logs events but does not post. Switch it off after parity is confirmed on staging.
11. The test `JWT_SECRET` is shorter than 32 characters. Make sure production uses 32 bytes or more.
12. Frontend Playwright e2e (`npm run test:e2e`) was **not run**: it needs a running backend and browser setup.
13. The repo root has many stray scripts and files. Cleanup is cosmetic, so they were left alone.
14. The new migrations were verified on PGlite and SQLite only, **not on a live Postgres server**. Postgres migrations 202612120003 and 202612120004 were checked statically (RLS contract test) only; they were not executed on PGlite or Postgres.
15. **Closed 2026-12-12 — keep the migrated dev database.** After the incident described above, `data/microfinance.db` passed `PRAGMA integrity_check` (`ok`) and records migrations 0027, 0028 and 0029. These migrations are additive, so keep the database. The pre-incident copy remains in the session scratchpad as a fallback; no customer or financial rows were deleted.
16. Investors now have `loan.view` (needed to see what they approve). If investors should only see loans awaiting approval, that needs a scoping decision.
17. **Segregation of duties not enforced (decision 2026-12-12: document, do not block).** (a) Branch managers and admins hold both loan approval and `loan.disburse`, and `disburseLoan` has no check that the disburser is not the approver, so one person can approve and pay out the same loan. (b) Loan officers hold `client.create` and `client.kyc.update`, so the officer who onboards a client can also mark that client's KYC as verified. Both are common audit findings (see the sources below); adding the checks is a small change once the business wants it.
18. **Closed 2026-12-12 — no-change decision for stale role-matrix entries.** The `branch_manager` matrix key is unused because role aliases normalize to `operations_manager`; the reject and reversal endpoints also enforce policy role lists, so the seeded `finance.loan.reject` and `admin.repayment.reverse` entries do not authorize those actions. Leave the matrix and existing seeded permission rows untouched; no migration or production data cleanup is required for this decision. The stale entries may still appear in permission listings and can be removed in a separately approved cleanup migration.
19. **Identity corrections need two admins.** A tenant with a single admin cannot approve that admin's own requests (by design) and the admin must ask a loan officer or branch manager to raise the request instead. Evidence is a link (`evidenceUrl`), not an uploaded file.
20. **Profile-refresh review has no general self-approval check.** F17 added maker-checker for identity fields only; for other fields a reviewer (admin or branch manager) can still approve a refresh they submitted.
21. **Possible scoping oddity, not investigated.** While seeding demo data, an admin got 403 "client is outside your assignment" when adding a guarantor to a client the admin had created. Creating the client as the loan officer (as the tests do) worked. Needs a look before anyone relies on admins onboarding clients.
22. **Closed 2026-12-12 — IT does not need customer personal data.** Removed `clients:view` from the IT role catalog, removed IT from the `clients.read` API policy, and hid the borrower navigation entry from IT. The dev database and existing permission rows were not changed; access remains denied by the API role and permission checks.
23. Postgres migration 202612120005 was checked statically (RLS contract test), not executed on Postgres.
24. **Onboarding order is no longer enforced by the UI** (F19); the backend never enforced it. The only rule kept is that KYC can be marked verified only after the photo, GPS pin and ID document exist (UI only). If the business wants the backend to refuse KYC verification without those, that is a small backend change.
25. **Guarantors and collateral are linked to each loan by hand** (now one click, F21). Auto-linking the borrower's registered security at loan creation would remove the step, but it changes what the approver sees by default. Business decision. The `autoLinked*` audit field names are misleading and could be renamed.
26. The loan page Operations tab still shows restructure, top-up, refinance and term-extension forms on a loan that is only pending approval (the buttons are disabled or refused by the backend). Hiding them until the loan is active would shorten the page; not changed in this pass.

### Best-practice sources used for F17/F18 (searched 2026-12-12)
- OWASP Authorization Cheat Sheet (least privilege, deny by default, check on every request): https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html
- OWASP Developer Guide, access-control checklist: https://devguide.owasp.org/04-design/02-web-app-checklist/07-access-controls
- NCUA Examiner's Guide, governance and segregation of duties: https://publishedguides.ncua.gov/examiner/content/examinersguide/Fraud/RiskManagement/RM-Governance.htm
- CU*Answers employee security audit (review of staff access to member records): https://www.cuanswers.com/wp-content/uploads/EmployeeSecurityAudit.pdf
- Louisiana Legislative Auditor, Segregation of Duties Handbook: https://cms.lla.la.gov/assets/documents/Segregation-of-Duties-Handbook-WA.pdf
- Vergent LMS, role-based access in lending: https://www.vergentlms.com/?p=8631
- Account maintenance with maker-checker and previous values logged: https://gtb-knowledge-base.pages.dev/category/operations-procedures/account-management/account-maintenance-and-updates
- Oracle FLEXCUBE Customer Information File manual (ID uniqueness, customer ID change maintenance): https://docs.oracle.com/cd/E87095_01/PDF/UserManual/Customer%20Information%20File%20User%20Manual.pdf
- ServiceNow KYC update workflow: https://www.servicenow.com/docs/r/financial-services-operations/financial-services-customer-lifecycle-operations/fso-update-kyc-workflow.html
- Central Bank of Kenya, Guidance on Customer Due Diligence: https://www.centralbank.go.ke/wp-content/uploads/2025/08/Guidance-on-Customer-Due-Diligence.pdf
- Federal Reserve SR 96-37 (dual control / segregation in banking operations): https://www.federalreserve.gov/supervisionreg/srletters/SR9637.pdf

## 7. Closing the outstanding items (2026-12-13)

The user asked for every pending item to be closed using judgement. Each item below is either **fixed** (code and tests), **closed by decision** (with the reason), or **still open** (with the reason it cannot be closed here). Commits: `62e1b45` (backend and tests), `e7d846d` (frontend).

| # | Outcome | What was done / why |
|---|---|---|
| 1 | **Fixed (remaining part)** | The mobile-money C2B receipt log (`monitorReports.ts`) now shows reversed repayments with status `reversed` and leaves them out of the total. LIFO reversal and "reopen the period first" stay as designed (closed by decision: they protect allocation order and closed books). |
| 2 | Closed by decision | Keep `MAKER_CHECKER_ADMIN_OVERRIDE` as an emergency switch. It defaults to `false` (`src/utils/env.ts`), so four-eyes applies to everyone unless an operator turns it on deliberately. |
| 3 | Closed by decision | Keep `repayments.external_receipt` globally unique. Receipts are M-Pesa transaction codes, which Safaricom makes globally unique. A global constraint is the stronger guard against posting the same payment twice, and cash repayments leave the field empty. Revisit only if tenants start typing their own receipt numbers. |
| 4 | Closed by decision | `gl_journals (reference_type, reference_id)` stays global: reference IDs are global row IDs, so two tenants cannot collide. |
| 5 | Closed by decision | Postgres `audit_logs` keeps RLS enabled without FORCE, because platform-level audit views need it. Every audit query in the app filters by tenant. |
| 6 | Closed by decision | One email belongs to one tenant. The current behaviour (an email that exists in two tenants cannot log in) is kept as a safe failure; a tenant picker is a feature request, not a defect. |
| 7 | Closed by decision | After EOD, postings for that day stay refused (409). Staff post into the next open day or reopen the period through the approved unlock. This protects closed books. |
| 8 | **Fixed** | Everything that decides "overdue" now uses the Kenya business day: `reportQueryService` (portfolio overdue installments, aging, officer arrears; the default as-of date is now the end of the Kenya day, not the UTC day), the overdue-sync job, `refreshOverdueInstallments`, the scheduled report, the loan read repository and the loan workflow snapshot (all via `businessDateSql`). Effect: an installment turns overdue at 00:00 Kenya time on the day after it is due, up to 3 hours earlier than before. Penalties are timestamp-based (due time + grace days), so at most a flat penalty is charged up to 3 hours earlier on the same business day; no existing balance is changed. The overdue-sync SQL contract test was updated to the new expression (bind order unchanged). |
| 9 | Closed by decision | SQLite stays dev/test only; production runs on Postgres with forced RLS. |
| 10 | Closed by decision | Leave `ACCOUNTING_GL_SHADOW_MODE` as configured. Switching it off is a staging step after GL parity is confirmed, not a code change. |
| 11 | **Already enforced (verified)** | `src/utils/jwtSecrets.ts` refuses to start in production with a JWT secret under 32 characters and only warns in dev/test (the warning seen in the test runs). |
| 12 | **Still open** | The Playwright e2e specs are stale (they predate this audit: they expect "Customer 360", "Continue Onboarding", "Create loan for client") and sign in as named accounts that exist only in the developer's dev database, where the onboarding spec would also write test data. They were not run, to keep test data out of the dev DB. Next step: rewrite the specs against the current screens with accounts seeded into a scratch database (a `globalSetup`). The same flows were checked with Playwright walkthroughs against a throwaway DB (§5). |
| 13 | Closed by decision | Stray scripts in the repo root are left alone: deleting files nobody asked to delete is riskier than the clutter. |
| 14, 23 | **Still open** | No live Postgres server is available here. Run `prisma migrate deploy` for 202612120003–202612120005 on staging before production. |
| 15 | **Closed: keep the migrated dev DB** | `data/microfinance.db` passes `PRAGMA integrity_check` and has 0027–0029 recorded. Those migrations are additive and the current code applies them on the next dev start anyway, so restoring would gain nothing. The pre-incident copy stays in the session scratchpad as a fallback. |
| 16 | Closed by decision | Investors keep `loan.view`: they need to read a loan to approve it, and lists are still branch-scoped. |
| 17 | Closed by decision (user, 2026-12-12) | Segregation of duties is documented, not blocked, per the user's earlier decision. |
| 18 | Closed by decision | The stale grants are seeded rows that the policies already ignore. Deleting permission rows in production for a cosmetic gain is not worth a data migration. |
| 19 | Closed by decision | Two admins are needed for identity corrections by design (maker-checker). A single-admin tenant asks an officer or branch manager to raise the request. |
| 20 | **Fixed** | Nobody can approve a profile refresh they submitted (403). A manager who only requested the refresh and assigned it to an officer can still approve the officer's submission. Test added (an admin who submits gets 403; a second admin approves). |
| 21 | **Closed: not reproducible** | An admin can create a client and add its guarantor and collateral (201, 201, 201). The earlier 403 came from the demo seed calling with the officer's token. Regression test: `tests/client-admin-onboarding.test.ts`. |
| 22 | **Fixed** | IT does not see client records (least privilege). `clients:view` was removed from the IT role catalog, IT was removed from the `clients.read` policy, and IT was removed from the borrower menu. The role-drift test passes. |
| 24 | **Fixed** | The backend now refuses to mark KYC "verified" unless the client's profile photo, GPS location and ID document are on file (409 `KYC_PREREQUISITES_MISSING`, with the missing items listed). Clients already verified are not touched. The shared test helper and three tests were updated to upload the evidence first, and one test asserts the 409. |
| 25 | Closed by decision | Guarantors and collateral stay linked to each loan explicitly (one click, F21). A collateral item carries a lien, so the officer should choose which items back which loan. The `autoLinked*` audit fields are counts; the report explains this. |
| 26 | **Fixed** | Write-off, restructure, top-up, refinance and term-extension forms are hidden until the loan is disbursed (the backend refuses them before that), with a one-line note instead. |

### Verification for §7 (real results)

| Check | Command | Result |
|---|---|---|
| Full backend suite, with every §7 change except item 24 and the test fixes | `npm test` | 136 test files: **832 tests, 827 pass, 2 fail, 3 skipped (live Postgres), 0 cancelled.** Failure 1: my new item-20 test used a branch manager, who cannot edit drafts (only admins and loan officers can), so it was rewritten with two admins. Failure 2: the overdue-sync contract test matched the old SQL text; its pattern was updated (bind order unchanged). |
| Files touched after that run (item 24, fixtures, the two fixed tests, admin onboarding) | `npx tsc -p tsconfig.json`, then `node scripts/run-node-tests.mjs` on api-route-structure, client-history, kyc-upload-workflows, loan-lifecycle-continuity, sqlite-repository-save-transaction, tenant-scoping-regressions, client-profile-refresh, overdue-sync-sql-contract, client-admin-onboarding | First run: 17/20 pass, 3 fail: tests that verified KYC with no evidence (409, as intended). After their fixtures upload the evidence: **20/20 pass across all nine files** (the three fixed files re-run: 4/4). |
| Second full-suite run (all changes) | `npx tsc -p tsconfig.json && node scripts/copy-public.mjs && node scripts/run-node-tests.mjs` (`npm test` without Prisma generate, because a developer's running dev server holds the Prisma engine DLL; the Prisma schema did not change) | **Stopped partway by Claude Code because the machine ran low on memory**, not by a test failure. Before it stopped: 32 test files, **96 tests, 96 pass, 0 fail.** The remaining files were not re-run after the item-24 change. |
| Backend lint, typecheck | `npm run lint`, `npm run typecheck` | exit 0, exit 0 |
| Frontend typecheck, lint, build | `npx tsc -p tsconfig.app.json --noEmit`, `npx eslint .`, `npm run build` | no errors, 0 problems, pass |
| Dev DB | `PRAGMA integrity_check` on `data/microfinance.db` (read-only) | ok; 0027–0029 recorded |
