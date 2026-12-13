# HQ / franchise branch ownership and the Monitor Tool — 2026-12-13

Branch: `audit/2026-12-12-hardening` (not pushed). Commits: `210a677` (backend, migrations, tests) and the follow-up commit that carries this document (main app UI, Monitor UI, fixes found in the browser and full-suite runs).

## 1. What was found

| # | Finding | Severity |
|---|---------|----------|
| F1 | No concept of branch ownership: every branch was implicitly the company's. Investor-owned branches could not be told apart in data, scope, dashboards, reports or the Monitor. | Requirement gap |
| F2 | An investor with no branch assignments got **tenant-wide** ("hq") scope through the `optional_multiple` rule: they could read every branch. | Security |
| F3 | The Monitor Tool (`monitor/`, separate Vite app, own Docker/nginx) shares the main `/api/auth/login` JWT but had **no permission of its own**: any role passing `reportRoles` could use it, including loan officers, cashiers and IT. | Security |
| F4 | The Monitor kept the access token in `localStorage` (survives browser close), never revoked it on logout, and on 401 showed an error instead of signing the user out. | Security / UX |
| F5 | Monitor figures had no ownership perspective and no reconciliation of parts against the whole. | Requirement gap |

## 2. Model

* `organizations` — `org_type` `hq` | `franchise`, exactly one `hq` per tenant (partial unique index `organizations_one_hq_per_tenant`), unique `(tenant_id, code)`; `HQ` is a reserved code.
* `branches.organization_id` — the owner. **NULL = unclassified** (existed before this change, not yet confirmed). `ownership_source` (`hq_workflow`, `organization_workflow`, `admin_assignment`, `admin_transfer`) and `created_by_user_id`.
* `users.organization_id` — links investor / partner accounts to their organization.
* `branch_ownership_events` — every creation, assignment and transfer with actor, reason and from/to organization.
* Ownership *type* is never stored on the branch; it is read from the owner, so a branch cannot claim "franchise" while pointing at HQ.

Ownership is set at creation from the workflow used and cannot be set through the branch body: `organizationId`, `ownershipType` etc. on `POST/PATCH/PUT /api/branches` are rejected with 400.

## 3. Migrations (with rollback)

| Engine | Forward | Rollback |
|--------|---------|----------|
| SQLite | `src/migrations/20261213_0032_branch_ownership_organizations.ts` `up()` | same file `down()` |
| Postgres | `prisma/postgres/migrations/202612130001_branch_ownership_organizations/migration.sql` | `.../rollback.sql` |

* Creates one HQ organization per tenant. **Existing branches are not guessed**: they stay unclassified and appear in the ownership review queue with evidence (loan and client counts, investor/partner assignments, investor capital records).
* Postgres tables have forced RLS `tenant_isolation` policies, like the rest of the schema.
* Both rollbacks **refuse** once any branch or user has been linked or any ownership event exists, so a rollback cannot silently discard ownership decisions.
* No customer or financial row is changed by the migration.

## 4. Permissions

| Permission | Default roles |
|------------|---------------|
| `monitor.view` | admin, ceo, finance, operations_manager, area_manager, branch_manager, partner |
| `organization.manage` | admin |
| `branch.ownership.manage` | admin |
| `organization.branch.create` | admin (can be granted to an investor as a custom permission) |

Investors have **no** Monitor access by default; an admin can grant `monitor.view`, and the investor then sees only their organization.

## 5. Behaviour

* **Scope.** An investor/partner linked to an organization sees only that organization's active branches (intersected with any explicit assignments). An unlinked investor with no assignments is refused with "Your investor account is not linked to an organization or to any branch yet" (fixes F2). An inactive organization refuses access. Assignments outside the user's organization are rejected (409).
* **Branch creation.** `POST /api/branches` → Head Office. `POST /api/organizations/:id/branches` → that organization; a non-HQ user must belong to it.
* **Reassignment.** `POST /api/branches/:id/ownership` (admin, reason ≥ 5 characters): compare-and-set update, ownership event, audit log `branch.ownership.assigned` / `branch.ownership.transferred`, cache invalidation. History: `GET /api/branches/:id/ownership-history`.
* **Permanent branch deletion.** An unused branch whose only ownership history is its own creation row can still be permanently deleted; that row is copied into the `branch.deleted` audit entry and removed with the branch. A branch with any assignment or transfer on record is refused (409, `dependencies.ownershipChanges`), like a branch with linked records.
* **Organizations.** `GET/POST/PATCH /api/organizations`, `GET /api/organizations/:id`, `GET /api/organizations/ownership-review`, `PUT /api/users/:id/organization`. HQ cannot be deactivated; an organization with active branches cannot be deactivated; `org_type` is immutable.
* **Lists and reports.** Branch list supports `ownership=hq|franchise|unclassified|network` and `organizationId`. Branch, user and report filter-option payloads carry ownership type and organization name.
* **Monitor API.** Every `/api/reports/monitor/*` route requires `monitor.view` (fixes F3) and accepts `ownership=network|hq|franchise` and `organizationId`, intersected with the caller's scope; an organization outside scope is 403. `GET /api/reports/monitor/access` reports what the caller may see. `GET /api/reports/monitor/ownership-overview` returns per-branch flows and snapshot figures, HQ / franchise / unclassified / network totals, an organization ranking with share of network, and a reconciliation block (parts add up to the network, and the network equals independent ungrouped totals from the source loans and repayments).

## 6. User interface

* **Main app.** Ownership badge (HQ / Franchise · organization / Unclassified) on the branch list, users list and branch selectors in Dashboard and Reports. Branch Management has an ownership panel (organization cards, new franchise organization, collapsible review queue with "Set owner", filter chips with counts), an Owner choice when creating a branch and an Ownership action that requires a reason. User Management links investor/partner accounts to an organization.
* **Monitor.** Sign-in checks `/reports/monitor/access` and refuses accounts without Monitor access with a clear message. Token stored in `sessionStorage` (legacy `localStorage` copies are removed). Any 401 signs the user out with "Your session has ended". Log out revokes the session on the server. Ownership (Entire network / HQ only / Franchise only) and Organization filters combine with the date, branch and officer filters and are applied to exports. New "HQ vs Franchise" monthly and daily pages show the totals table, organization ranking and reconciliation status.

## 7. Decisions made (business review needed)

1. **Unlinked investors lose access** until an administrator links them to an organization (User Management → Organization). Link them **before deploying**, or they will be refused.
2. **Loan officers, cashiers and IT no longer reach the Monitor.** Grant `monitor.view` individually if needed.
3. **Existing branches are unclassified** until an administrator confirms each owner. While unclassified they appear in network totals but not in HQ-only or franchise-only figures; the Monitor and Branch Management both say so.
4. **Reports follow the branch's current owner.** After a transfer, historical figures move with the branch. Dated attribution (figures before the transfer stay with the former owner) is a follow-up.
5. Ownership contributions are given for branch grouping; officer-grouped Monitor pages filter by ownership but do not break contributions down.
6. The main app's Reports page shows ownership on branch choices but has no ownership filter of its own; the Monitor is the ownership reporting surface.

## 8. Verification

Commands (dev servers left running; Prisma DLL locked, so builds avoid `prisma generate`):

```
npx tsc -p tsconfig.json --noEmit
npx tsc -p tsconfig.json && node scripts/copy-public.mjs
node scripts/run-node-tests.mjs tests/branch-ownership-monitor.test.ts tests/branch-ownership-migration.test.ts
node scripts/run-node-tests.mjs <branch, hierarchy, monitor, report, scope and approval suites>
node scripts/run-node-tests.mjs            # full suite
cd frontend-next && npx tsc -p tsconfig.app.json --noEmit && npx eslint . && npm run build
cd monitor && npx tsc -p tsconfig.json --noEmit && npm run build
```

`tests/branch-ownership-monitor.test.ts` covers the acceptance list end to end on a real server: creation through both workflows, injected ownership rejected, organization rules, investor permission grant, transfer with reason and history, investor and branch-manager scope, list filters, three loan groups with known amounts (HQ 8,000 disbursed / 1,000 collected; franchise 16,000 / 2,500, split 7,000 and 9,000 between two organizations), Monitor access per role, every perspective and its combination with branch and officer filters, reconciliation, organization names in the ranking, investor Monitor grant limited to their organization, logout → 401, and cross-tenant 404. `tests/branch-ownership-migration.test.ts` covers the migration on an in-memory database.

Browser walkthrough (throwaway SQLite demo, desktop 1366×768 and mobile 390×844) with Playwright: badges, organization cards, review queue, set-owner, HQ and franchise filters, users organization selector, report branch labels, Monitor overview, HQ-only view, reconciliation line, logout clearing the token, investor refused, and no horizontal overflow on any page — all checks passed after two fixes it found (organization names lost in the ranking; Signal Board repeating the page description).

Full backend suite (`node scripts/run-node-tests.mjs`): 834 tests, 830 passed, 1 failed, 3 skipped. The failure was `admin-deletion.test.ts` "admin can permanently delete a branch when no linked records exist", caused by the new creation history row (foreign key). Fixed by the deletion rule above, then rerun: `admin-deletion`, `branch-ownership-monitor`, `branch-postgres-compatibility` and `branch-user-lifecycle` all passed. The same full run also showed four branch unit tests whose hand-made mocks predated the new columns (`branch-detail-tenant-isolation`, `branch-list-tenant-isolation`, `branch-postgres-compatibility` ×2); their fixtures were updated to the migrated schema, they now also assert the ownership behaviour, and they pass.
