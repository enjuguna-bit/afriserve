# Stakeholder Android App Design

Date: 2026-12-10
Status: Design approved; written-spec review pending

## Goal

Build a standalone Android app for Afriserve stakeholders that presents the stakeholder reports and capital workflows already available in the web app. Preserve the web app's role permissions and the backend's tenant and branch boundaries. The app must make investor capital submissions branch-specific and let CEO, finance, and admin users submit against one branch or org-wide.

## Product scope

Create `android-stakeholder-app` as a separate native Android/Kotlin/Jetpack Compose project, using the existing customer and loan-officer apps as implementation references. It authenticates against the existing API and reads/writes the existing stakeholder endpoints. It does not create a second stakeholder database or a mobile-only authorization model.

The first release contains three areas matching the web stakeholder area:

1. **Monthly income** — current-month total, interest, fees, penalties, percentage composition, and product tier breakdown with loan counts. Keep the web CSV/XLSX exports available through Android file sharing.
2. **Cash flow** — total inflow, outflow, net, capital deposits and withdrawals, pending withdrawals, GL cash-flow data, recent approved capital movements, and pending withdrawal details. Keep CSV/XLSX export.
3. **Capital** — current cash-flow position and pending-withdrawal impact; submit deposit or withdrawal; browse the user's transactions and, for approvers, pending and all transactions; display status, amount, currency, branch/org-wide scope, submitter, reference, note, and approval/rejection details; approve or reject with the same safeguards as web.

Use concise mobile labels and a small number of summary cards, with detail available in transaction and report views. Include loading, empty, retry, offline/network, and permission-denied states. A missing or inactive required branch assignment must block branch-scoped actions and explain that an administrator must restore the assignment.

## Roles and capabilities

Mirror the web route matrix. API permissions remain authoritative.

| Role | Monthly income and cash flow | Capital read/submit | Approve/reject | Branch scope |
| --- | --- | --- | --- | --- |
| Admin | Yes | Yes | Yes | Any branch in the active tenant, or org-wide for capital submissions |
| CEO | Yes | Yes | No | Any branch in the active tenant, or org-wide for capital submissions |
| Finance | No, matching the web report routes | Yes, including submission | Yes | Any branch in the active tenant, or org-wide for capital submissions |
| Investor | Yes | Yes | No | Assigned active branch(es) only; a branch is mandatory for each submission |
| Partner | Yes | Yes | No | Locked to the partner's assigned branch, matching current web/backend behavior |
| Area manager | Yes | No | No | Assigned active branch set; server hierarchy scope limits all reports |

Do not grant roles that are absent from the web stakeholder routes. Do not infer role from UI navigation; use the authenticated user and backend authorization.

## Branch and tenant rules

- Tenant context comes from the authenticated session and server. No screen can select another tenant.
- Load branch choices from `GET /api/branches`; this endpoint already applies hierarchy scope. Do not construct branch choices from locally cached or user-supplied IDs.
- Investor branch choices contain only their assigned active branch(es). The investor must select one; neither a missing branch nor `null`/org-wide is valid.
- Partner capital actions remain locked to the partner's assigned branch. Reject any other branch in the API.
- CEO, finance, and admin can choose an active branch visible in their tenant or an explicit **All branches (org-wide)** choice for a capital submission. Reports use a branch filter only where supported; the server's hierarchy and tenant scope always apply.
- A branch ID submitted by any role must be checked against the caller's resolved scope and active tenant on the server. UI filtering is not a security control.
- Preserve branch attribution on the submitted transaction and show org-wide explicitly when the transaction has no branch.

## Capital workflow and backend changes

Reuse the current routes: `GET /api/capital/transactions`, `GET /api/capital/cashflow-position`, `POST /api/capital/deposits`, `POST /api/capital/withdrawals`, and the existing approve/reject routes. Reuse the report routes for stakeholder reports and exports.

Update the API and web role gates as needed so the approved policy is consistent across clients:

- Include finance as a capital submitter, retaining finance/admin approval rights.
- Require investor submissions to include an assigned, active, in-scope branch; reject absent, malformed, cross-tenant, inactive, or out-of-scope branch IDs.
- Allow CEO/finance/admin submissions with either an active in-scope branch or an explicit org-wide `null` branch.
- Keep partner submissions branch-locked.
- For each submission, verify scope before calling the capital service. Never treat an invalid branch ID as an org-wide request.
- Keep approval behavior: withdrawals whose amount exceeds the captured cash-flow amount require an override note; rejection requires a reason; approval posts through the existing general-ledger flow.
- Preserve audit fields and existing transaction semantics. No schema change is expected for branch selection.

## Architecture and data flow

Use the existing Android app conventions for Gradle, Compose navigation, API client, authenticated session, and secure token storage. Keep UI state in ViewModels and put HTTP/data mapping in repositories. Separate report, branch-list, and capital repositories so each can be tested and changed independently.

On login, fetch the authenticated profile and permitted branches, then show only role-authorized destinations. Each query sends the selected branch filter when the endpoint supports it. Each mutation sends the required branch ID or explicit `null` for an authorized org-wide transaction. The API independently resolves the role, tenant, and branch scope before returning or changing data.

Use the established API report routes for monthly income, performance cash flow, and their CSV/XLSX exports. Use the existing GL cash-flow report for the GL section. Capital state comes from the capital endpoints, not a locally calculated ledger. Refresh report and capital queries after submission, approval, or rejection.

## Security and error handling

- Use HTTPS, existing access/refresh token handling, encrypted Android token storage, and logout/session expiry behavior consistent with the other Android clients.
- Never put credentials, bearer tokens, or sensitive report payloads in logs.
- Treat 401 as an expired session, 403 as a permissions/scope denial, validation errors as actionable form feedback, and network/server errors as retryable where safe.
- Disable duplicate submission while a request is in flight. Do not optimistically mark a capital transaction approved or rejected; use the server response.
- Exported files use app-private temporary storage and Android's content-sharing mechanism; do not expose raw filesystem paths.

## Verification criteria

- Android debug build succeeds; repository/ViewModel tests cover role-gated navigation, branch selection, form validation, API errors, and transaction refresh.
- Backend regression tests prove: investor missing branch is rejected; assigned investor branch succeeds; unassigned, inactive, cross-tenant, and out-of-scope branches are rejected; investor org-wide is rejected; CEO/finance/admin branch and org-wide submissions succeed; partner is locked to the assigned branch; finance can submit and approve; non-approvers cannot approve/reject.
- Existing approval, cash-flow override, rejection-reason, audit, and GL posting tests remain green.
- Report responses and exports remain the same server-generated data as the web app, scoped to the authenticated tenant and hierarchy.
- Manual checks cover one investor, one partner, one area manager, a CEO, finance, and admin account against a local/staging API, including branch-limited and org-wide capital submissions.

## Out of scope

- New stakeholder/accounting business rules, capital instruments, or a new GL model.
- Cross-tenant super-admin functions.
- Replacing or embedding the customer or loan-officer apps.
- Mockups; implementation will follow the existing Afriserve mobile application style.
