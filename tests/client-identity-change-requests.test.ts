/**
 * Client identity corrections (business decisions, user, 2026-12-12), tested end to end
 * in a fresh tenant:
 *  - loan officers, branch managers and admins can request a correction of a client's
 *    National ID, phone number or KRA PIN; cashiers, finance and IT cannot;
 *  - only an admin approves, and never the person who made the request;
 *  - direct edits of those fields are refused for everyone, admins included;
 *  - duplicates and stale requests are refused; KYC status is not touched;
 *  - the audit log keeps the old and new values;
 *  - role audit fixes: cashiers can open client records, IT can read audit logs.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { api, loginAsAdmin, startServer } from "./integration-helpers.js";

type Session = { token: string; headers: Record<string, string> };

test("client identity corrections use admin maker-checker and keep old values", async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const platformAdmin = await loginAsAdmin(baseUrl);
    const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const tenantId = `idc_${suffix}`;
    const tenant = await api(baseUrl, "/api/admin/tenants", { method: "POST", token: platformAdmin, body: { id: tenantId, name: `Identity MFI ${suffix}` } });
    assert.equal(tenant.status, 201, JSON.stringify(tenant.data));

    const login = async (email: string, password: string): Promise<Session> => {
      const res = await api(baseUrl, "/api/auth/login", { method: "POST", body: { email, password } });
      assert.equal(res.status, 200, `login ${email}: ${JSON.stringify(res.data)}`);
      return { token: res.data.token, headers: { "X-Tenant-ID": tenantId } };
    };
    const as = (session: Session, extra: Record<string, unknown> = {}) => ({ token: session.token, headers: session.headers, ...extra });
    const createUser = async (creator: string | Session, role: string, label: string, extra: Record<string, unknown> = {}) => {
      const email = `idc.${label}.${suffix}@example.com`;
      const options = { method: "POST", body: { fullName: `Idc ${label}`, email, password: "IdcStaff@12345", role, ...extra } };
      const created = typeof creator === "string"
        ? await api(baseUrl, "/api/users", { ...options, token: creator, headers: { "X-Tenant-ID": tenantId } })
        : await api(baseUrl, "/api/users", as(creator, options));
      assert.equal(created.status, 201, `${label}: ${JSON.stringify(created.data)}`);
      return { session: await login(email, "IdcStaff@12345"), id: Number(created.data.id || created.data.user?.id || 0) };
    };

    const hq = await createUser(platformAdmin, "admin", "hq_admin");
    const hq2 = await createUser(hq.session, "admin", "hq_admin_two");

    const tree = await api(baseUrl, "/api/hierarchy/tree", as(hq.session));
    const regionId = Number(tree.data.regions?.[0]?.id || 0);
    const code = suffix.slice(-6);
    const branch = await api(baseUrl, "/api/branches", as(hq.session, {
      method: "POST", body: { name: `Idc Branch ${code}`, locationAddress: "3 Market St", county: "Nairobi", town: "Nairobi", regionId, branchCode: `IC-${code}` },
    }));
    assert.equal(branch.status, 201, JSON.stringify(branch.data));
    const branchId = Number(branch.data.id);

    const officer = await createUser(hq.session, "loan_officer", "officer", { branchId });
    const manager = await createUser(hq.session, "branch_manager", "manager", { branchId });
    const cashier = await createUser(hq.session, "cashier", "cashier", { branchId });
    const finance = await createUser(hq.session, "finance", "finance");
    const it = await createUser(hq.session, "it", "it");

    const digits = suffix.slice(-7);
    const makeClient = async (label: string, phonePrefix: string, nationalId: string) => {
      const res = await api(baseUrl, "/api/clients", as(officer.session, {
        method: "POST",
        body: { fullName: `Idc ${label} ${suffix}`, phone: `+2547${phonePrefix}${digits}`, nationalId, branchId },
      }));
      assert.equal(res.status, 201, `client ${label}: ${JSON.stringify(res.data)}`);
      return Number(res.data.id);
    };
    const clientA = await makeClient("Alpha", "1", `A${digits}`);
    const clientB = await makeClient("Beta", "2", `B${digits}`);

    const kycBefore = await api(baseUrl, `/api/clients/${clientA}`, as(hq.session));
    assert.equal(kycBefore.status, 200);
    const kycStatusBefore = kycBefore.data.kyc_status;

    // Role audit fix: cashiers open client records (they take repayments).
    const cashierList = await api(baseUrl, "/api/clients", as(cashier.session));
    assert.equal(cashierList.status, 200, JSON.stringify(cashierList.data));
    const cashierRead = await api(baseUrl, `/api/clients/${clientA}`, as(cashier.session));
    assert.equal(cashierRead.status, 200, JSON.stringify(cashierRead.data));

    // Direct edits of identity fields are refused, even for admins.
    const directEdit = await api(baseUrl, `/api/clients/${clientA}`, as(hq.session, {
      method: "PATCH", body: { nationalId: `C${digits}`, piiOverrideReason: "Trying the old direct path" },
    }));
    assert.equal(directEdit.status, 409, JSON.stringify(directEdit.data));
    assert.equal(directEdit.data.code, "IDENTITY_CHANGE_REQUIRES_APPROVAL");
    const directKra = await api(baseUrl, `/api/clients/${clientA}`, as(officer.session, { method: "PATCH", body: { kraPin: "A123456789Z" } }));
    assert.equal(directKra.status, 409, JSON.stringify(directKra.data));

    const requestPath = (clientId: number) => `/api/clients/${clientId}/identity-change-requests`;

    // Roles without the request permission cannot ask.
    for (const outsider of [cashier, finance, it]) {
      const denied = await api(baseUrl, requestPath(clientA), as(outsider.session, {
        method: "POST", body: { phone: "+254711000111", reason: "Customer changed their line" },
      }));
      assert.equal(denied.status, 403, `outsider request: ${JSON.stringify(denied.data)}`);
    }

    // Validation: reason, a real change, formats.
    const noReason = await api(baseUrl, requestPath(clientA), as(officer.session, { method: "POST", body: { phone: "+254711000111", reason: "short" } }));
    assert.equal(noReason.status, 400);
    const sameValue = await api(baseUrl, requestPath(clientA), as(officer.session, {
      method: "POST", body: { nationalId: `A${digits}`, reason: "Customer asked to confirm their ID" },
    }));
    assert.equal(sameValue.status, 400, JSON.stringify(sameValue.data));
    const badKra = await api(baseUrl, requestPath(clientA), as(officer.session, { method: "POST", body: { kraPin: "BAD", reason: "Customer brought the KRA certificate" } }));
    assert.equal(badKra.status, 400);

    // Duplicate national ID against another client: refused at request time.
    const duplicate = await api(baseUrl, requestPath(clientA), as(officer.session, {
      method: "POST", body: { nationalId: `B${digits}`, reason: "Typo at onboarding, customer ID card checked" },
    }));
    assert.equal(duplicate.status, 409, JSON.stringify(duplicate.data));
    assert.equal(duplicate.data.duplicateClientId, clientB);

    // Officer requests a correction of ID and KRA PIN.
    const newNationalId = `N${digits}`;
    const created = await api(baseUrl, requestPath(clientA), as(officer.session, {
      method: "POST",
      body: { nationalId: newNationalId, kraPin: "a123456789b", reason: "Typo at onboarding, customer ID card checked", evidenceUrl: "https://files.example.com/id-card.jpg" },
    }));
    assert.equal(created.status, 201, JSON.stringify(created.data));
    const requestId = Number(created.data.request.id);
    assert.equal(created.data.request.status, "pending");
    const changes = created.data.request.changes;
    assert.deepEqual(changes.map((change: any) => change.field).sort(), ["kraPin", "nationalId"]);
    assert.equal(changes.find((change: any) => change.field === "nationalId").from, `A${digits}`);
    assert.equal(changes.find((change: any) => change.field === "kraPin").to, "A123456789B");

    // Nothing changes until approval; one pending request per client.
    const unchanged = await api(baseUrl, `/api/clients/${clientA}`, as(hq.session));
    assert.equal(unchanged.data.national_id, `A${digits}`);
    const second = await api(baseUrl, requestPath(clientA), as(manager.session, {
      method: "POST", body: { phone: "+254711000222", reason: "Customer changed their line" },
    }));
    assert.equal(second.status, 409, JSON.stringify(second.data));
    assert.equal(second.data.pendingRequestId, requestId);

    // Listing: the officer and branch manager see it; cashiers can see the queue read-only.
    const pendingList = await api(baseUrl, `/api/client-identity-change-requests?status=pending&clientId=${clientA}`, as(manager.session));
    assert.equal(pendingList.status, 200, JSON.stringify(pendingList.data));
    assert.equal(pendingList.data.data.length, 1);

    // Only admins approve: branch manager and the requesting officer are refused.
    const managerApprove = await api(baseUrl, `/api/client-identity-change-requests/${requestId}/approve`, as(manager.session, { method: "POST", body: {} }));
    assert.equal(managerApprove.status, 403);
    const officerApprove = await api(baseUrl, `/api/client-identity-change-requests/${requestId}/approve`, as(officer.session, { method: "POST", body: {} }));
    assert.equal(officerApprove.status, 403);

    // Cross-tenant: the default tenant's admin cannot see or approve it.
    const crossTenant = await api(baseUrl, `/api/client-identity-change-requests/${requestId}/approve`, { method: "POST", token: platformAdmin, body: {} });
    assert.equal(crossTenant.status, 404, JSON.stringify(crossTenant.data));

    const approved = await api(baseUrl, `/api/client-identity-change-requests/${requestId}/approve`, as(hq.session, { method: "POST", body: { note: "ID card seen" } }));
    assert.equal(approved.status, 200, JSON.stringify(approved.data));
    assert.equal(approved.data.request.status, "approved");
    const again = await api(baseUrl, `/api/client-identity-change-requests/${requestId}/approve`, as(hq2.session, { method: "POST", body: {} }));
    assert.equal(again.status, 409);

    const after = await api(baseUrl, `/api/clients/${clientA}`, as(hq.session));
    assert.equal(after.data.national_id, newNationalId);
    assert.equal(after.data.kra_pin, "A123456789B");
    assert.equal(after.data.kyc_status, kycStatusBefore, "KYC status stays as it was");

    // Maker-checker: an admin's own request needs a different admin.
    const adminRequest = await api(baseUrl, requestPath(clientB), as(hq.session, {
      method: "POST", body: { phone: `+2547${"1"}${digits}`, reason: "Customer moved to the line on file for Alpha" },
    }));
    assert.equal(adminRequest.status, 201, JSON.stringify(adminRequest.data));
    assert.ok(adminRequest.data.warnings.length >= 1, "a phone already used by another client is flagged");
    const adminRequestId = Number(adminRequest.data.request.id);
    const selfApprove = await api(baseUrl, `/api/client-identity-change-requests/${adminRequestId}/approve`, as(hq.session, { method: "POST", body: {} }));
    assert.equal(selfApprove.status, 403);
    const rejectNoNote = await api(baseUrl, `/api/client-identity-change-requests/${adminRequestId}/reject`, as(hq2.session, { method: "POST", body: {} }));
    assert.equal(rejectNoNote.status, 400);
    const rejected = await api(baseUrl, `/api/client-identity-change-requests/${adminRequestId}/reject`, as(hq2.session, {
      method: "POST", body: { note: "Number belongs to another borrower" },
    }));
    assert.equal(rejected.status, 200, JSON.stringify(rejected.data));
    assert.equal(rejected.data.request.status, "rejected");

    // Stale request: the stored value changes after the request was made.
    const staleRequest = await api(baseUrl, requestPath(clientB), as(officer.session, {
      method: "POST", body: { nationalId: `S${digits}`, reason: "Second typo found at branch visit" },
    }));
    assert.equal(staleRequest.status, 201, JSON.stringify(staleRequest.data));
    const staleId = Number(staleRequest.data.request.id);
    const cancelByOther = await api(baseUrl, `/api/client-identity-change-requests/${staleId}/cancel`, as(manager.session, { method: "POST", body: {} }));
    assert.equal(cancelByOther.status, 403);

    // Meanwhile the National ID changes through an approved profile refresh, which now
    // follows the same rule: admin approver, not the person who drafted it.
    const refresh = await api(baseUrl, `/api/clients/${clientB}/profile-refreshes`, as(hq.session, { method: "POST", body: { note: "Branch visit" } }));
    assert.equal(refresh.status, 201, JSON.stringify(refresh.data));
    const refreshId = Number(refresh.data.refresh.id);
    const draft = await api(baseUrl, `/api/client-profile-refreshes/${refreshId}`, as(hq.session, {
      method: "PATCH", body: { nationalId: `R${digits}`, piiOverrideReason: "Customer produced a replacement ID card" },
    }));
    assert.equal(draft.status, 200, JSON.stringify(draft.data));
    const submitted = await api(baseUrl, `/api/client-profile-refreshes/${refreshId}/submit`, as(hq.session, { method: "POST", body: { note: "Ready" } }));
    assert.equal(submitted.status, 200, JSON.stringify(submitted.data));
    const managerRefreshApprove = await api(baseUrl, `/api/client-profile-refreshes/${refreshId}/review`, as(manager.session, { method: "POST", body: { decision: "approve", note: "ok" } }));
    assert.equal(managerRefreshApprove.status, 403, JSON.stringify(managerRefreshApprove.data));
    const makerRefreshApprove = await api(baseUrl, `/api/client-profile-refreshes/${refreshId}/review`, as(hq.session, { method: "POST", body: { decision: "approve", note: "ok" } }));
    assert.equal(makerRefreshApprove.status, 403, JSON.stringify(makerRefreshApprove.data));
    const refreshApproved = await api(baseUrl, `/api/client-profile-refreshes/${refreshId}/review`, as(hq2.session, { method: "POST", body: { decision: "approve", note: "ID card seen" } }));
    assert.equal(refreshApproved.status, 200, JSON.stringify(refreshApproved.data));

    const stale = await api(baseUrl, `/api/client-identity-change-requests/${staleId}/approve`, as(hq2.session, { method: "POST", body: {} }));
    assert.equal(stale.status, 409, JSON.stringify(stale.data));
    assert.equal(stale.data.field, "nationalId");
    const stillPending = await api(baseUrl, `/api/client-identity-change-requests?status=pending&clientId=${clientB}`, as(hq.session));
    assert.equal(stillPending.data.data.length, 1, "a refused approval rolls back and leaves the request pending");
    const clientBAfter = await api(baseUrl, `/api/clients/${clientB}`, as(hq.session));
    assert.equal(clientBAfter.data.national_id, `R${digits}`);

    const cancelled = await api(baseUrl, `/api/client-identity-change-requests/${staleId}/cancel`, as(officer.session, { method: "POST", body: {} }));
    assert.equal(cancelled.status, 200, JSON.stringify(cancelled.data));
    assert.equal(cancelled.data.request.status, "cancelled");

    // Audit log keeps old and new values; IT can read audit logs (role audit fix).
    const logs = await api(baseUrl, `/api/audit-logs?action=client.identity_change.approved&targetType=client&limit=10`, as(it.session));
    assert.equal(logs.status, 200, JSON.stringify(logs.data));
    const entry = logs.data.data.find((row: any) => Number(row.target_id) === clientA);
    assert.ok(entry, "approved correction is in the audit log");
    const details = typeof entry.details === "string" ? JSON.parse(entry.details) : entry.details;
    assert.equal(details.requestId, requestId);
    assert.equal(details.requestedByUserId, officer.id);
    assert.equal(details.approvedByUserId, hq.id);
    const idChange = details.changes.find((change: any) => change.field === "nationalId");
    assert.deepEqual({ from: idChange.from, to: idChange.to }, { from: `A${digits}`, to: newNationalId });
    const trail = await api(baseUrl, "/api/system/audit-trail?limit=5", as(it.session));
    assert.equal(trail.status, 200, JSON.stringify(trail.data).slice(0, 300));
  } finally {
    await stop();
  }
});
