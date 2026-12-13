/**
 * Capital submissions and branch scope (stakeholder app design, 2026-12-10):
 *   investor: must name an assigned, active, in-scope branch; never org-wide;
 *   partner: locked to the assigned branch;
 *   CEO / finance / admin: an in-scope branch or org-wide;
 *   a malformed branchId is rejected, never treated as org-wide;
 *   finance submits and approves; investors cannot approve.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { api, loginAsAdmin, startServer } from "./integration-helpers.js";

type Session = { token: string; headers: Record<string, string> };

test("capital submissions respect role and branch scope", async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const platformAdmin = await loginAsAdmin(baseUrl);
    const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const tenantId = `cap_${suffix}`;
    const headers = { "X-Tenant-ID": tenantId };
    const tenant = await api(baseUrl, "/api/admin/tenants", { method: "POST", token: platformAdmin, body: { id: tenantId, name: `Capital MFI ${suffix}` } });
    assert.equal(tenant.status, 201, JSON.stringify(tenant.data));

    const login = async (email: string): Promise<Session> => {
      const res = await api(baseUrl, "/api/auth/login", { method: "POST", body: { email, password: "CapStaff@12345" } });
      assert.equal(res.status, 200, `login ${email}: ${JSON.stringify(res.data)}`);
      return { token: res.data.token, headers };
    };
    const as = (session: Session, extra: Record<string, unknown> = {}) => ({ token: session.token, headers: session.headers, ...extra });
    const createUser = async (creator: string | Session, role: string, label: string, extra: Record<string, unknown> = {}) => {
      const email = `${label}.${suffix}@example.com`;
      const options = { method: "POST", body: { fullName: `Cap ${label}`, email, password: "CapStaff@12345", role, ...extra } };
      const created = typeof creator === "string"
        ? await api(baseUrl, "/api/users", { ...options, token: creator, headers })
        : await api(baseUrl, "/api/users", as(creator, options));
      assert.equal(created.status, 201, `${label}: ${JSON.stringify(created.data)}`);
      return login(email);
    };

    const admin = await createUser(platformAdmin, "admin", "admin");
    const tree = await api(baseUrl, "/api/hierarchy/tree", as(admin));
    const regionId = Number(tree.data.regions?.[0]?.id || 0);
    const makeBranch = async (label: string) => {
      const code = `${label}${suffix.slice(-5)}`;
      const branch = await api(baseUrl, "/api/branches", as(admin, {
        method: "POST", body: { name: `Cap ${code}`, locationAddress: "1 Main St", county: "Nairobi", town: "Nairobi", regionId, branchCode: code },
      }));
      assert.equal(branch.status, 201, JSON.stringify(branch.data));
      return Number(branch.data.id);
    };
    const branchA = await makeBranch("CA");
    const branchB = await makeBranch("CB");

    const investor = await createUser(admin, "investor", "investor", { branchIds: [branchA] });
    const partner = await createUser(admin, "partner", "partner", { branchId: branchA });
    const ceo = await createUser(admin, "ceo", "ceo");
    const finance = await createUser(admin, "finance", "finance");

    const deposit = (session: Session, body: Record<string, unknown>) =>
      api(baseUrl, "/api/capital/deposits", as(session, { method: "POST", body: { amount: 1000, ...body } }));

    // Investor
    assert.equal((await deposit(investor, {})).status, 400, "investor must name a branch");
    assert.equal((await deposit(investor, { branchId: "abc" })).status, 400, "malformed branch is not org-wide");
    assert.equal((await deposit(investor, { branchId: branchB })).status, 403, "unassigned branch is refused");
    assert.equal((await deposit(investor, { branchId: 999999 })).status, 400, "unknown branch is refused");
    const investorOk = await deposit(investor, { branchId: branchA, reference: "INV-1" });
    assert.equal(investorOk.status, 201, JSON.stringify(investorOk.data));
    assert.equal(Number(investorOk.data.branch_id), branchA);

    // Partner
    assert.equal((await deposit(partner, { branchId: branchB })).status, 403, "partner is locked to own branch");
    const partnerOk = await deposit(partner, {});
    assert.equal(partnerOk.status, 201, JSON.stringify(partnerOk.data));
    assert.equal(Number(partnerOk.data.branch_id), branchA);

    // CEO and finance: branch or org-wide
    const ceoOrgWide = await deposit(ceo, {});
    assert.equal(ceoOrgWide.status, 201, JSON.stringify(ceoOrgWide.data));
    assert.equal(ceoOrgWide.data.branch_id ?? null, null);
    assert.equal((await deposit(ceo, { branchId: branchB })).status, 201);
    const financeDeposit = await deposit(finance, { branchId: branchA });
    assert.equal(financeDeposit.status, 201, `finance can submit: ${JSON.stringify(financeDeposit.data)}`);

    const withdrawal = await api(baseUrl, "/api/capital/withdrawals", as(investor, { method: "POST", body: { amount: 10, branchId: branchB } }));
    assert.equal(withdrawal.status, 403, "withdrawals use the same branch rules");

    // Approval
    const txId = Number(investorOk.data.id);
    const denied = await api(baseUrl, `/api/capital/transactions/${txId}/approve`, as(investor, { method: "POST", body: {} }));
    assert.equal(denied.status, 403, "investors cannot approve");
    const approved = await api(baseUrl, `/api/capital/transactions/${txId}/approve`, as(finance, { method: "POST", body: {} }));
    assert.equal(approved.status, 200, JSON.stringify(approved.data));

    const financeId = Number(financeDeposit.data.id);
    const selfApproval = await api(baseUrl, `/api/capital/transactions/${financeId}/approve`, as(finance, { method: "POST", body: {} }));
    assert.equal(selfApproval.status, 403, "nobody approves their own submission");
    const adminApproval = await api(baseUrl, `/api/capital/transactions/${financeId}/approve`, as(admin, { method: "POST", body: {} }));
    assert.equal(adminApproval.status, 200, JSON.stringify(adminApproval.data));

    const listed = await api(baseUrl, "/api/capital/transactions", as(investor));
    assert.equal(listed.status, 200);
  } finally {
    await stop();
  }
});
