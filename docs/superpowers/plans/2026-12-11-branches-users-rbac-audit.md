# Branches, Users, and RBAC Audit — Completion Report

**Status:** Complete
**Date:** 2026-12-11

## Confirmed Root Cause

The branch picker used a branch read path that did not force the current tenant predicate. It could return another tenant's branch, while assignment validation correctly required a branch from the user's tenant. Selecting a branch from that list therefore failed with the generic invalid-or-inactive message.

Investor users had a second role-scope defect: the backend role rule and frontend form treated investors as branch-required even though they can operate at tenant scope. Branch-scoped staff also had an unsafe fallback that silently selected the first active branch when none was supplied.

## Implemented

- Tenant-scoped branch list rows and totals, including HQ-scoped requests.
- A shared backend role catalog now supplies branch assignment rules to server and form consumers. Investor branch access is optional; tenant/platform roles do not receive artificial branch requirements.
- Removed implicit first-branch selection. Missing, inactive, and foreign-tenant assignments produce role-aware validation errors; failed assignments are audited.
- User creation, role links, branch links, and the audit event now commit in one transaction. Role changes and custom permission changes also update audit/session state transactionally.
- Audited branch create, edit, activation, deactivation, reactivation, manager transfer, and deletion. Branch codes are validated against the database's global uniqueness rule. Permanent deletion is blocked when financial or customer history references a branch; deactivation preserves history.
- Updated the user management screen to follow role metadata and avoid branch-required UI for investors and tenant/platform roles.
- Added integration coverage for tenant isolation, all ten supported roles and sign-ins, branch lifecycle, manager transfer, multi-branch assignments, permission behavior, and concurrent branch/user/role updates.

## Verification

- `npm test`: exit code 0 across 125 test files; 0 failed files. The project runner executes test files separately and does not emit a combined case total.
- Three live PostgreSQL RLS integration cases were skipped because no dedicated PostgreSQL test service was configured. PostgreSQL schema and compatibility contract tests passed.
- The focused branch/user regressions previously passed 73 tests; the added concurrent role/permission scenario passed 1 test. It verified both updates, both audit entries, session version increments, and SQLite foreign-key/integrity checks.
- `npm run build`: server and frontend production build succeeded.
- `npm run lint`: passed with zero warnings/errors.
- Integration scenarios used disposable SQLite databases. The local preview database was not used or modified.
- No database migration was required.

## Remaining Limits

- Live PostgreSQL RLS behavior still needs execution against a dedicated PostgreSQL test service; only static Postgres contracts and SQLite end-to-end isolation were verified here.
- Role definitions are a fixed code catalog. The application supports assigning/removing those roles and user-specific permission grants/revocations, but does not provide dynamic role-definition creation or editing endpoints.
