/**
 * Business decisions (user, 2026-12-12):
 *   - Investors approve loans of any amount (never limited). Admins stay unlimited.
 *   - Admins, area managers and investors set one tenant-wide maximum principal
 *     that branch managers may approve.
 *   - Admins and IT can grant or revoke one permission for every user in a role in
 *     one action across the tenant; the change applies to existing sessions at once.
 *
 * The server also gets LOAN_APPROVAL_LIMITS_JSON capping admins and investors at
 * 100, to prove those roles ignore any configured cap.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { api, ensureClientLoanOnboarding, loginAsAdmin, startServer } from "./integration-helpers.js";

type Session = { token: string; headers: Record<string, string> };

test("approval limits and bulk role permissions", async () => {
  const { baseUrl, stop } = await startServer({
    envOverrides: {
      MAKER_CHECKER_ADMIN_OVERRIDE: "false",
      LOAN_APPROVAL_LIMITS_JSON: JSON.stringify({ admin: 100, investor: 100 }),
    },
  });
  try {
    const platformAdmin = await loginAsAdmin(baseUrl);
    const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const tenantId = `lim_${suffix}`;
    assert.equal((await api(baseUrl, "/api/admin/tenants", { method: "POST", token: platformAdmin, body: { id: tenantId, name: `Limits MFI ${suffix}` } })).status, 201);

    const login = async (email: string): Promise<Session> => {
      const res = await api(baseUrl, "/api/auth/login", { method: "POST", body: { email, password: "LimStaff@12345" } });
      assert.equal(res.status, 200, `login ${email}: ${JSON.stringify(res.data)}`);
      return { token: res.data.token, headers: { "X-Tenant-ID": tenantId } };
    };
    const as = (session: Session, extra: Record<string, unknown> = {}) => ({ token: session.token, headers: session.headers, ...extra });
    const createUser = async (creator: string | Session, role: string, label: string, extra: Record<string, unknown> = {}) => {
      const email = `${label}.${suffix}@example.com`;
      const options = { method: "POST", body: { fullName: `Lim ${label}`, email, password: "LimStaff@12345", role, ...extra } };
      const created = typeof creator === "string"
        ? await api(baseUrl, "/api/users", { ...options, token: creator, headers: { "X-Tenant-ID": tenantId } })
        : await api(baseUrl, "/api/users", as(creator, options));
      assert.equal(created.status, 201, `${label}: ${JSON.stringify(created.data)}`);
      return login(email);
    };

    const hq = await createUser(platformAdmin, "admin", "hq_admin");
    const tree = await api(baseUrl, "/api/hierarchy/tree", as(hq));
    const regionId = Number(tree.data.regions?.[0]?.id || 0);
    const branchIds: number[] = [];
    for (const n of [1, 2]) {
      const code = `${suffix.slice(-5)}${n}`;
      const branch = await api(baseUrl, "/api/branches", as(hq, {
        method: "POST", body: { name: `Lim Branch ${code}`, locationAddress: "3 Market St", county: "Nairobi", town: "Nairobi", regionId, branchCode: `LB-${code}` },
      }));
      assert.equal(branch.status, 201, JSON.stringify(branch.data));
      branchIds.push(Number(branch.data.id));
    }
    const [branchA, branchB] = branchIds as [number, number];
    const officer = await createUser(hq, "loan_officer", "officer", { branchId: branchA });
    const managerA = await createUser(hq, "branch_manager", "manager_a", { branchId: branchA });
    const managerB = await createUser(hq, "branch_manager", "manager_b", { branchId: branchB });
    const areaManager = await createUser(hq, "area_manager", "area", { branchIds: [branchA, branchB] });
    // Ownership rule (2026-12-13): an investor sees and approves only the branches it
    // is linked to or assigned; it no longer inherits tenant-wide access.
    const investor = await createUser(hq, "investor", "investor", { branchIds });
    const finance = await createUser(hq, "finance", "finance");
    const itUser = await createUser(hq, "it", "it_admin");

    let seq = 0;
    const pendingLoan = async (principal: number) => {
      seq += 1;
      const client = await api(baseUrl, "/api/clients", as(officer, { method: "POST", body: { fullName: `Lim Borrower ${seq} ${suffix}`, phone: `+2547${seq}${suffix.slice(-7)}`, branchId: branchA } }));
      assert.equal(client.status, 201, JSON.stringify(client.data));
      await ensureClientLoanOnboarding(baseUrl, Number(client.data.id), hq.token, { tenantId, adminToken: hq.token });
      const loan = await api(baseUrl, "/api/loans", as(officer, { method: "POST", body: { clientId: Number(client.data.id), principal, termWeeks: 4, branchId: branchA } }));
      assert.equal(loan.status, 201, `loan ${principal}: ${JSON.stringify(loan.data)}`);
      return Number(loan.data.id);
    };
    const approve = (session: Session, loanId: number) => api(baseUrl, `/api/loans/${loanId}/approve`, as(session, { method: "POST", body: { notes: "ok" } }));
    const setLimit = (session: Session, maxPrincipal: unknown) => api(baseUrl, "/api/loan-approval-limits/branch-manager", as(session, { method: "PUT", body: { maxPrincipal } }));

    // ── Approval limits ──────────────────────────────────────────────────────
    const initial = await api(baseUrl, "/api/loan-approval-limits", as(managerA));
    assert.equal(initial.status, 200, JSON.stringify(initial.data));
    assert.equal(initial.data.branchManagerMaxPrincipal, null);
    assert.deepEqual(initial.data.unlimitedRoles, ["admin", "investor"]);

    assert.equal((await setLimit(managerA, 1000)).status, 403, "branch managers cannot set their own limit");
    assert.equal((await setLimit(finance, 1000)).status, 403, "finance cannot set approval limits");
    assert.equal((await setLimit(areaManager, -5)).status, 400, "limit must be positive");
    const byArea = await setLimit(areaManager, 5000);
    assert.equal(byArea.status, 200, `area manager sets limit: ${JSON.stringify(byArea.data)}`);
    assert.equal(byArea.data.branchManagerMaxPrincipal, 5000);
    assert.equal(byArea.data.source, "tenant");
    const byInvestor = await setLimit(investor, 6000);
    assert.equal(byInvestor.status, 200, `investor sets limit: ${JSON.stringify(byInvestor.data)}`);
    assert.equal(byInvestor.data.branchManagerMaxPrincipal, 6000);

    const overLimit = await pendingLoan(8000);
    const refused = await approve(managerA, overLimit);
    assert.equal(refused.status, 403, `over-limit approval refused: ${JSON.stringify(refused.data)}`);
    assert.match(String(refused.data?.message || ""), /approval limit exceeded/i);
    const investorBig = await approve(investor, overLimit);
    assert.equal(investorBig.status, 200, `investor approves any amount despite a configured cap: ${JSON.stringify(investorBig.data)}`);

    const underLimit = await pendingLoan(6000);
    assert.equal((await approve(managerA, underLimit)).status, 200, "branch manager approves within the limit");
    const adminBig = await pendingLoan(50000);
    assert.equal((await approve(hq, adminBig)).status, 200, "admins are unlimited despite a configured cap");

    assert.equal((await setLimit(hq, null)).status, 200, "admin removes the limit");
    const afterRemoval = await pendingLoan(9000);
    assert.equal((await approve(managerA, afterRemoval)).status, 200, "no limit once removed");

    // ── Bulk role permissions ────────────────────────────────────────────────
    const permissionsOf = async (session: Session) => {
      const me = await api(baseUrl, "/api/auth/me", as(session));
      assert.equal(me.status, 200, JSON.stringify(me.data));
      return (me.data.permissions || []) as string[];
    };
    const grant = (session: Session, role: string, permission: string) =>
      api(baseUrl, `/api/access/roles/${role}/permissions/${permission}`, as(session, { method: "POST" }));
    const revoke = (session: Session, role: string, permission: string) =>
      api(baseUrl, `/api/access/roles/${role}/permissions/${permission}`, as(session, { method: "DELETE" }));

    assert.ok((await permissionsOf(managerA)).includes("loan.approve"));
    assert.equal((await revoke(areaManager, "branch_manager", "loan.approve")).status, 403, "area managers cannot run bulk role changes");
    assert.equal((await revoke(hq, "branch_manager", "not.a.permission")).status, 400);
    assert.equal((await grant(hq, "admin", "report.view")).status, 403, "protected roles cannot be changed");

    const revoked = await revoke(hq, "branch_manager", "loan.approve");
    assert.equal(revoked.status, 200, JSON.stringify(revoked.data));
    assert.equal(revoked.data.changed, true);
    assert.equal(revoked.data.role, "operations_manager", "branch_manager alias resolves to the role key");
    assert.equal(revoked.data.affectedUserCount, 2, "both branch managers are affected");
    // Existing sessions see the change immediately (no new login).
    assert.ok(!(await permissionsOf(managerA)).includes("loan.approve"), "manager A lost loan.approve");
    assert.ok(!(await permissionsOf(managerB)).includes("loan.approve"), "manager B lost loan.approve");
    const blocked = await pendingLoan(1000);
    assert.equal((await approve(managerA, blocked)).status, 403, "the revoked permission is enforced");
    assert.equal((await revoke(hq, "branch_manager", "loan.approve")).data.changed, false, "revoking again is a no-op");

    const granted = await grant(itUser, "operations_manager", "loan.approve");
    assert.equal(granted.status, 200, `IT grants back: ${JSON.stringify(granted.data)}`);
    assert.equal(granted.data.changed, true);
    assert.ok((await permissionsOf(managerB)).includes("loan.approve"));
    assert.equal((await approve(managerA, blocked)).status, 200, "granted permission works again");

    const areaGrant = await grant(hq, "area_manager", "report.export");
    assert.equal(areaGrant.status, 200, JSON.stringify(areaGrant.data));
    assert.ok((await permissionsOf(areaManager)).includes("report.export"), "grant applies to all area managers");
    assert.equal((await revoke(hq, "area_manager", "report.export")).data.changed, true);
    assert.ok(!(await permissionsOf(areaManager)).includes("report.export"));
  } finally {
    await stop();
  }
});
