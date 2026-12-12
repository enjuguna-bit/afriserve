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
| SQLite (runtime) | `src/migrations/20261212_0028_tenant_scoped_accounting_batches.ts`, registered in `src/db/schema.ts` | `down()` in the same file |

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

Note on counts: the baseline figure of "910 passing checks" was counted from a different summary of the earlier run, so it is not directly comparable with the 823 node:test tests above. What matters is that the baseline had 1 failing file and the final run has 0 failures.
Not run on the final commit: the whole suite after F10 (only the 21 related files were re-run), the frontend Playwright e2e, and anything against a live Postgres server.

## 6. Outstanding items and business decisions (documented, not changed)

1. **Repayment reversal workflow is missing.** Reversals must be compensating entries: a DB trigger forbids non-positive repayments, so a separate `repayment_reversals` table is needed. About 24 report queries would then have to exclude reversed repayments. **Business decisions needed:** who may reverse (maker-checker?), the time window, LIFO allocation, whether a reversal reopens a closed loan, and how penalties are handled.
2. **Approval limits are off by default, and `MAKER_CHECKER_ADMIN_OVERRIDE` defaults to `true`.** The mechanism exists (F4). The limits and whether admins may self-approve are governance decisions; set them through env.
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
14. The new migrations were verified on PGlite and SQLite only, **not on a live Postgres server**.
