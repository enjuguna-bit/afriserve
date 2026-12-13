/**
 * HQ / franchise branch ownership and the Monitor Tool perspectives (requirement
 * 2026-12-13), end to end in a fresh tenant:
 *  - HQ creation yields HQ branches; organization creation yields franchise branches;
 *    ownership cannot be set or changed through ordinary create/edit requests;
 *  - transfers are admin-only, need a reason and are recorded in history + audit;
 *  - investors see only their organization; an unlinked investor sees nothing;
 *    investors cannot be assigned another organization's branches;
 *  - Monitor access needs monitor.view (investors and loan officers do not have it);
 *  - HQ-only, franchise-only, single-organization and network figures, combined with
 *    branch and date filters, reconcile with each other and with the source loans.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { api, ensureClientLoanOnboarding, loginAsAdmin, startServer } from "./integration-helpers.js";

type Session = { token: string; headers: Record<string, string> };
const round2 = (value: unknown) => Math.round(Number(value || 0) * 100) / 100;

test("HQ and franchise ownership drives scope, monitor access and monitor figures", async () => {
  const { baseUrl, stop } = await startServer({ envOverrides: { MAKER_CHECKER_ADMIN_OVERRIDE: "false" } });
  try {
    const platformAdmin = await loginAsAdmin(baseUrl);
    const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const tenantId = `own_${suffix}`;
    const tenant = await api(baseUrl, "/api/admin/tenants", { method: "POST", token: platformAdmin, body: { id: tenantId, name: `Ownership MFI ${suffix}` } });
    assert.equal(tenant.status, 201, JSON.stringify(tenant.data));

    const login = async (email: string, password: string): Promise<Session> => {
      const res = await api(baseUrl, "/api/auth/login", { method: "POST", body: { email, password } });
      assert.equal(res.status, 200, `login ${email}: ${JSON.stringify(res.data)}`);
      return { token: res.data.token, headers: { "X-Tenant-ID": tenantId } };
    };
    const as = (session: Session, extra: Record<string, unknown> = {}) => ({ token: session.token, headers: session.headers, ...extra });
    const createUser = async (creator: string | Session, role: string, label: string, extra: Record<string, unknown> = {}) => {
      const email = `own.${label}.${suffix}@example.com`;
      const options = { method: "POST", body: { fullName: `Own ${label}`, email, password: "OwnStaff@12345", role, ...extra } };
      const created = typeof creator === "string"
        ? await api(baseUrl, "/api/users", { ...options, token: creator, headers: { "X-Tenant-ID": tenantId } })
        : await api(baseUrl, "/api/users", as(creator, options));
      assert.equal(created.status, 201, `${label}: ${JSON.stringify(created.data)}`);
      return { session: await login(email, "OwnStaff@12345"), id: Number(created.data.id || created.data.user?.id || 0), email };
    };

    const hq = (await createUser(platformAdmin, "admin", "hq_admin")).session;
    const tree = await api(baseUrl, "/api/hierarchy/tree", as(hq));
    const regionId = Number(tree.data.regions?.[0]?.id || 0);
    const code = suffix.slice(-5);
    const branchBody = (name: string, prefix: string) => ({
      name: `${name} ${code}`, locationAddress: "1 Market St", county: "Nakuru", town: name, regionId, branchCode: `${prefix}-${code}`,
    });

    // 1. HQ creation workflow -> HQ branch, automatically.
    const molo = await api(baseUrl, "/api/branches", as(hq, { method: "POST", body: branchBody("Molo", "MO") }));
    assert.equal(molo.status, 201, JSON.stringify(molo.data));
    assert.equal(molo.data.ownership_type, "hq");
    assert.equal(molo.data.ownership_source, "hq_workflow");
    const moloId = Number(molo.data.id);
    const hqOrgId = Number(molo.data.organization_id);
    assert.ok(hqOrgId > 0);

    // Ownership cannot be injected into ordinary create / edit requests.
    const injected = await api(baseUrl, "/api/branches", as(hq, { method: "POST", body: { ...branchBody("Fake", "FK"), organizationId: hqOrgId } }));
    assert.equal(injected.status, 400, JSON.stringify(injected.data));

    // 2. Franchise organizations (admin only).
    const finance = (await createUser(hq, "finance", "finance")).session;
    const financeOrg = await api(baseUrl, "/api/organizations", as(finance, { method: "POST", body: { name: "Nope", code: "NOPE" } }));
    assert.equal(financeOrg.status, 403, JSON.stringify(financeOrg.data));
    const orgA = await api(baseUrl, "/api/organizations", as(hq, { method: "POST", body: { name: "Nakuru Ventures", code: `NV${code}`, investorName: "Investor A" } }));
    assert.equal(orgA.status, 201, JSON.stringify(orgA.data));
    assert.equal(orgA.data.org_type, "franchise");
    const orgB = await api(baseUrl, "/api/organizations", as(hq, { method: "POST", body: { name: "Eldoret Capital", code: `EC${code}` } }));
    assert.equal(orgB.status, 201, JSON.stringify(orgB.data));
    const orgAId = Number(orgA.data.id);
    const orgBId = Number(orgB.data.id);
    const hqCode = await api(baseUrl, "/api/organizations", as(hq, { method: "POST", body: { name: "Second HQ", code: "HQ" } }));
    assert.equal(hqCode.status, 400, "HQ code is reserved");
    const typeChange = await api(baseUrl, `/api/organizations/${orgAId}`, as(hq, { method: "PATCH", body: { org_type: "hq" } }));
    assert.equal(typeChange.status, 400, "organization type is immutable");

    // 3. Organization workflow -> franchise branch of that organization.
    const nakuru = await api(baseUrl, `/api/organizations/${orgAId}/branches`, as(hq, { method: "POST", body: branchBody("Nakuru", "NK") }));
    assert.equal(nakuru.status, 201, JSON.stringify(nakuru.data));
    assert.equal(nakuru.data.ownership_type, "franchise");
    assert.equal(Number(nakuru.data.organization_id), orgAId);
    const nakuruId = Number(nakuru.data.id);
    const eldoret = await api(baseUrl, `/api/organizations/${orgBId}/branches`, as(hq, { method: "POST", body: branchBody("Eldoret", "EL") }));
    assert.equal(eldoret.status, 201, JSON.stringify(eldoret.data));
    const eldoretId = Number(eldoret.data.id);

    // 4. Investors: linked to their organization; creating a branch needs a grant and
    //    only works inside their own organization.
    let investorA = await createUser(hq, "investor", "investor_a");
    // Changing a user's permissions revokes their sessions (existing security rule).
    const relogin = async (user: typeof investorA) => ({ ...user, session: await login(user.email, "OwnStaff@12345") });
    const investorB = await createUser(hq, "investor", "investor_b");
    const unlinkedInvestor = await createUser(hq, "investor", "investor_unlinked");
    for (const [investor, orgId] of [[investorA, orgAId], [investorB, orgBId]] as const) {
      const link = await api(baseUrl, `/api/users/${investor.id}/organization`, as(hq, { method: "PUT", body: { organizationId: orgId, reason: "Franchise owner" } }));
      assert.equal(link.status, 200, JSON.stringify(link.data));
    }
    const noGrant = await api(baseUrl, `/api/organizations/${orgAId}/branches`, as(investorA.session, { method: "POST", body: branchBody("Naivasha", "NA") }));
    assert.equal(noGrant.status, 403, JSON.stringify(noGrant.data));
    const grant = await api(baseUrl, `/api/users/${investorA.id}/permissions`, as(hq, { method: "POST", body: { permissionId: "organization.branch.create" } }));
    assert.ok([200, 201].includes(grant.status), JSON.stringify(grant.data));
    investorA = await relogin(investorA);
    const ownCreate = await api(baseUrl, `/api/organizations/${orgAId}/branches`, as(investorA.session, { method: "POST", body: branchBody("Naivasha", "NA") }));
    assert.equal(ownCreate.status, 201, JSON.stringify(ownCreate.data));
    assert.equal(ownCreate.data.ownership_type, "franchise");
    assert.equal(Number(ownCreate.data.organization_id), orgAId);
    const naivashaId = Number(ownCreate.data.id);
    const otherCreate = await api(baseUrl, `/api/organizations/${orgBId}/branches`, as(investorA.session, { method: "POST", body: branchBody("Iten", "IT") }));
    assert.equal(otherCreate.status, 403, JSON.stringify(otherCreate.data));

    // 5. Editing a branch never changes ownership.
    const patchOwner = await api(baseUrl, `/api/branches/${nakuruId}`, as(hq, { method: "PATCH", body: { organizationId: hqOrgId } }));
    assert.equal(patchOwner.status, 400, JSON.stringify(patchOwner.data));
    const rename = await api(baseUrl, `/api/branches/${nakuruId}`, as(hq, { method: "PATCH", body: { name: `Nakuru Town ${code}` } }));
    assert.equal(rename.status, 200, JSON.stringify(rename.data));
    const afterRename = await api(baseUrl, `/api/branches/${nakuruId}`, as(hq));
    assert.equal(afterRename.data.ownership_type, "franchise");
    assert.equal(Number(afterRename.data.organization_id), orgAId);

    // 6. Transfers: admin only, reason required, recorded.
    const naivashaTransferByFinance = await api(baseUrl, `/api/branches/${naivashaId}/ownership`, as(finance, { method: "POST", body: { organizationId: orgBId, reason: "Sold to investor B" } }));
    assert.equal(naivashaTransferByFinance.status, 403);
    const noReason = await api(baseUrl, `/api/branches/${naivashaId}/ownership`, as(hq, { method: "POST", body: { organizationId: orgBId } }));
    assert.equal(noReason.status, 400);
    const transfer = await api(baseUrl, `/api/branches/${naivashaId}/ownership`, as(hq, { method: "POST", body: { organizationId: orgBId, reason: "Sold to investor B" } }));
    assert.equal(transfer.status, 200, JSON.stringify(transfer.data));
    assert.equal(transfer.data.to.organizationId, orgBId);
    const sameOwner = await api(baseUrl, `/api/branches/${naivashaId}/ownership`, as(hq, { method: "POST", body: { organizationId: orgBId, reason: "Again" } }));
    assert.equal(sameOwner.status, 409);
    const history = await api(baseUrl, `/api/branches/${naivashaId}/ownership-history`, as(hq));
    assert.equal(history.status, 200, JSON.stringify(history.data));
    assert.equal(history.data.events.length, 2, "creation + transfer");
    assert.equal(history.data.events[0].reason, "Sold to investor B");
    // Move it back so investor A keeps two branches for the scope checks below.
    const back = await api(baseUrl, `/api/branches/${naivashaId}/ownership`, as(hq, { method: "POST", body: { organizationId: orgAId, reason: "Sale cancelled" } }));
    assert.equal(back.status, 200, JSON.stringify(back.data));
    // A branch with ownership decisions on record cannot be permanently deleted;
    // an unused branch with only its creation row can (tests/admin-deletion.test.ts).
    const deleteTransferred = await api(baseUrl, `/api/branches/${naivashaId}/permanent`, as(hq, { method: "DELETE" }));
    assert.equal(deleteTransferred.status, 409, JSON.stringify(deleteTransferred.data));
    assert.equal(deleteTransferred.data.dependencies.ownershipChanges, 2);

    // 7. Scope: investors see only their organization's branches.
    const idsOf = (data: any) => (data?.data || data?.rows || data || []).map((row: any) => Number(row.id)).sort((a: number, b: number) => a - b);
    const listA = await api(baseUrl, "/api/branches?limit=100", as(investorA.session));
    assert.equal(listA.status, 200, JSON.stringify(listA.data));
    assert.deepEqual(idsOf(listA.data), [nakuruId, naivashaId].sort((a, b) => a - b));
    const listB = await api(baseUrl, "/api/branches?limit=100", as(investorB.session));
    assert.deepEqual(idsOf(listB.data), [eldoretId]);
    const crossRead = await api(baseUrl, `/api/branches/${moloId}`, as(investorA.session));
    assert.ok([403, 404].includes(crossRead.status), `investor A must not read the HQ branch: ${crossRead.status}`);
    const crossRead2 = await api(baseUrl, `/api/branches/${eldoretId}`, as(investorA.session));
    assert.ok([403, 404].includes(crossRead2.status), `investor A must not read investor B's branch: ${crossRead2.status}`);
    const orgsForA = await api(baseUrl, "/api/organizations", as(investorA.session));
    assert.deepEqual(orgsForA.data.organizations.map((row: any) => Number(row.id)), [orgAId]);
    const orgBForA = await api(baseUrl, `/api/organizations/${orgBId}`, as(investorA.session));
    assert.equal(orgBForA.status, 403);
    const unlinked = await api(baseUrl, "/api/branches?limit=100", as(unlinkedInvestor.session));
    assert.equal(unlinked.status, 403, `unlinked investor must not inherit tenant-wide access: ${JSON.stringify(unlinked.data)}`);
    const wrongAssignment = await api(baseUrl, `/api/users/${investorA.id}`, as(hq, { method: "PUT", body: { branchIds: [moloId] } }));
    assert.ok([400, 403, 409].includes(wrongAssignment.status), `investor A cannot be assigned an HQ branch: ${wrongAssignment.status} ${JSON.stringify(wrongAssignment.data)}`);
    const branchIdsForA = await api(baseUrl, "/api/branches?limit=100", as(investorA.session));
    assert.deepEqual(idsOf(branchIdsForA.data), [nakuruId, naivashaId].sort((a, b) => a - b));

    // HQ filters on the branch list.
    const hqOnly = await api(baseUrl, "/api/branches?limit=100&ownership=hq", as(hq));
    assert.deepEqual(idsOf(hqOnly.data), [moloId]);
    const franchiseOnly = await api(baseUrl, "/api/branches?limit=100&ownership=franchise", as(hq));
    assert.deepEqual(idsOf(franchiseOnly.data), [nakuruId, eldoretId, naivashaId].sort((a, b) => a - b));

    // 8. Loans in three ownership groups.
    const officers = new Map<number, Session>();
    for (const [branchId, label] of [[moloId, "molo"], [nakuruId, "nakuru"], [eldoretId, "eldoret"]] as const) {
      officers.set(branchId, (await createUser(hq, "loan_officer", `officer_${label}`, { branchId })).session);
    }
    const manager = (await createUser(hq, "branch_manager", "manager_molo", { branchId: moloId })).session;
    let phoneSeq = 0;
    const disbursedLoan = async (branchId: number, principal: number, repay: number) => {
      phoneSeq += 1;
      const officer = officers.get(branchId)!;
      const client = await api(baseUrl, "/api/clients", as(officer, {
        method: "POST", body: { fullName: `Own Borrower ${phoneSeq} ${suffix}`, phone: `+2547${phoneSeq}${suffix.slice(-7)}`, branchId },
      }));
      assert.equal(client.status, 201, `client: ${JSON.stringify(client.data)}`);
      await ensureClientLoanOnboarding(baseUrl, Number(client.data.id), hq.token, { tenantId, adminToken: hq.token });
      const loan = await api(baseUrl, "/api/loans", as(officer, { method: "POST", body: { clientId: Number(client.data.id), principal, termWeeks: 4, branchId } }));
      assert.equal(loan.status, 201, `loan: ${JSON.stringify(loan.data)}`);
      const loanId = Number(loan.data.id);
      const approved = await api(baseUrl, `/api/loans/${loanId}/approve`, as(hq, { method: "POST", body: { notes: "ok" } }));
      assert.equal(approved.status, 200, `approve: ${JSON.stringify(approved.data)}`);
      const disbursed = await api(baseUrl, `/api/loans/${loanId}/disburse`, as(finance, { method: "POST", body: { notes: "cash" } }));
      assert.equal(disbursed.status, 200, `disburse: ${JSON.stringify(disbursed.data)}`);
      if (repay > 0) {
        const paid = await api(baseUrl, `/api/loans/${loanId}/repayments`, as(finance, { method: "POST", body: { amount: repay, clientIdempotencyKey: `own-${loanId}-${suffix}` } }));
        assert.equal(paid.status, 201, `repay: ${JSON.stringify(paid.data)}`);
      }
      return loanId;
    };
    await disbursedLoan(moloId, 5000, 1000);
    await disbursedLoan(moloId, 3000, 0);
    await disbursedLoan(nakuruId, 7000, 2000);
    await disbursedLoan(eldoretId, 9000, 500);
    const expected = {
      hqDisbursed: 8000,
      franchiseDisbursed: 16000,
      hqCollected: 1000,
      franchiseCollected: 2500,
      orgADisbursed: 7000,
      orgBDisbursed: 9000,
    };

    // 9. Monitor access.
    const ceo = (await createUser(hq, "ceo", "ceo")).session;
    const officerMolo = officers.get(moloId)!;
    const unauthenticated = await api(baseUrl, "/api/reports/monitor/access", { headers: { "X-Tenant-ID": tenantId } });
    assert.equal(unauthenticated.status, 401);
    assert.equal((await api(baseUrl, "/api/reports/monitor/access", as(investorA.session))).status, 403, "investors have no Monitor access by default");
    assert.equal((await api(baseUrl, "/api/reports/monitor/access", as(officerMolo))).status, 403, "loan officers have no Monitor access by default");
    assert.equal((await api(baseUrl, "/api/reports/monitor/disbursements?period=monthly", as(investorA.session))).status, 403);
    const ceoAccess = await api(baseUrl, "/api/reports/monitor/access", as(ceo));
    assert.equal(ceoAccess.status, 200, JSON.stringify(ceoAccess.data));
    assert.deepEqual(ceoAccess.data.perspectives, ["network", "hq", "franchise"]);
    assert.equal((await api(baseUrl, "/api/reports/monitor/access", as(manager))).status, 200, "branch managers keep Monitor access");

    // 10. Perspectives reconcile.
    const overview = async (session: Session, query = "") => {
      const res = await api(baseUrl, `/api/reports/monitor/ownership-overview?period=monthly${query}`, as(session));
      assert.equal(res.status, 200, `overview ${query}: ${JSON.stringify(res.data)}`);
      return res.data;
    };
    const network = await overview(ceo);
    const totals = network.summary.totals;
    assert.equal(round2(totals.hq.disbursed_amount), expected.hqDisbursed);
    assert.equal(round2(totals.franchise.disbursed_amount), expected.franchiseDisbursed);
    assert.equal(round2(totals.network.disbursed_amount), expected.hqDisbursed + expected.franchiseDisbursed);
    assert.equal(round2(totals.hq.collected_amount), expected.hqCollected);
    assert.equal(round2(totals.franchise.collected_amount), expected.franchiseCollected);
    assert.equal(round2(totals.unclassified.disbursed_amount), 0);
    assert.equal(network.summary.reconciliation.ok, true, JSON.stringify(network.summary.reconciliation));
    assert.equal(round2(totals.network.outstanding_balance), round2(Number(totals.hq.outstanding_balance) + Number(totals.franchise.outstanding_balance)));
    const byOrg = new Map(network.summary.organizations.map((row: any) => [Number(row.organization_id), row]));
    assert.equal(round2((byOrg.get(orgAId) as any).disbursed_amount), expected.orgADisbursed);
    assert.equal(round2((byOrg.get(orgBId) as any).disbursed_amount), expected.orgBDisbursed);
    assert.equal(round2((byOrg.get(hqOrgId) as any).disbursed_amount), expected.hqDisbursed);
    // Names and types must survive rounding: the Monitor ranks organizations by name.
    assert.equal((byOrg.get(orgAId) as any).organization_name, "Nakuru Ventures");
    assert.equal((byOrg.get(orgAId) as any).ownership_type, "franchise");
    assert.equal((byOrg.get(hqOrgId) as any).ownership_type, "hq");
    assert.equal(Number((byOrg.get(orgBId) as any).organization_id), orgBId);

    const hqView = await overview(ceo, "&ownership=hq");
    assert.deepEqual(hqView.rows.map((row: any) => Number(row.branch_id)), [moloId], "HQ view lists only HQ branches");
    assert.equal(round2(hqView.summary.totals.network.disbursed_amount), expected.hqDisbursed);
    assert.equal(round2(hqView.summary.totals.franchise.disbursed_amount), 0, "no franchise figures in HQ view");
    assert.equal(round2(hqView.summary.totals.network.outstanding_balance), round2(totals.hq.outstanding_balance));

    const franchiseView = await overview(ceo, "&ownership=franchise");
    assert.ok(franchiseView.rows.every((row: any) => row.ownership_type === "franchise"), "franchise view lists only franchise branches");
    assert.equal(round2(franchiseView.summary.totals.network.disbursed_amount), expected.franchiseDisbursed);
    assert.equal(round2(franchiseView.summary.totals.hq.disbursed_amount), 0, "no HQ figures in franchise view");

    const orgAView = await overview(ceo, `&organizationId=${orgAId}`);
    assert.ok(orgAView.rows.every((row: any) => Number(row.organization_id) === orgAId));
    assert.equal(round2(orgAView.summary.totals.network.disbursed_amount), expected.orgADisbursed);
    const badCombination = await api(baseUrl, `/api/reports/monitor/ownership-overview?ownership=hq&organizationId=${orgAId}`, as(ceo));
    assert.equal(badCombination.status, 400);
    const badPerspective = await api(baseUrl, "/api/reports/monitor/ownership-overview?ownership=everything", as(ceo));
    assert.equal(badPerspective.status, 400);

    // Branch and ownership filters combine without leaking: HQ branch + franchise view = nothing.
    const moloAsFranchise = await overview(ceo, `&ownership=franchise&branchId=${moloId}`);
    assert.equal(moloAsFranchise.rows.length, 0);
    assert.equal(round2(moloAsFranchise.summary.totals.network.disbursed_amount), 0);
    const moloAsHq = await overview(ceo, `&ownership=hq&branchId=${moloId}`);
    assert.equal(round2(moloAsHq.summary.totals.network.disbursed_amount), expected.hqDisbursed);
    // A window with no activity returns zero flows.
    const oldWindow = await overview(ceo, "&dateFrom=2020-01-01T00:00:00.000Z&dateTo=2020-01-31T23:59:59.999Z");
    assert.equal(round2(oldWindow.summary.totals.network.disbursed_amount), 0);

    // Existing Monitor endpoints honour the ownership filter and expose contributions.
    const disbHq = await api(baseUrl, "/api/reports/monitor/disbursements?period=monthly&groupBy=branch&ownership=hq", as(ceo));
    assert.equal(disbHq.status, 200, JSON.stringify(disbHq.data));
    assert.deepEqual(disbHq.data.rows.map((row: any) => Number(row.branch_id)), [moloId]);
    assert.equal(round2(disbHq.data.summary.total_amount), expected.hqDisbursed);
    assert.equal(disbHq.data.ownership.perspective, "hq");
    const disbNetwork = await api(baseUrl, "/api/reports/monitor/disbursements?period=monthly&groupBy=branch", as(ceo));
    const contributions = disbNetwork.data.summary.contributions;
    assert.equal(round2(contributions.hq.total_disbursed), expected.hqDisbursed);
    assert.equal(round2(contributions.franchise.total_disbursed), expected.franchiseDisbursed);
    assert.equal(round2(contributions.network.total_disbursed), round2(disbNetwork.data.summary.total_amount));
    const collFranchise = await api(baseUrl, "/api/reports/monitor/collection-rate?period=monthly&groupBy=branch&ownership=franchise", as(ceo));
    assert.equal(collFranchise.status, 200, JSON.stringify(collFranchise.data));
    assert.equal(round2(collFranchise.data.summary.total_collected), expected.franchiseCollected);
    const officerView = await api(baseUrl, "/api/reports/monitor/disbursements?period=monthly&groupBy=officer&ownership=hq", as(ceo));
    assert.equal(officerView.status, 200);
    assert.equal(round2(officerView.data.summary.total_amount), expected.hqDisbursed, "officer grouping respects ownership");

    // Branch manager: own branch only, whatever perspective is asked for.
    const managerView = await overview(manager, "&ownership=franchise");
    assert.equal(managerView.rows.length, 0, "a branch manager of an HQ branch sees nothing under the franchise perspective");
    const managerNetwork = await overview(manager);
    assert.deepEqual(managerNetwork.rows.map((row: any) => Number(row.branch_id)), [moloId]);
    const managerOther = await api(baseUrl, `/api/reports/monitor/ownership-overview?branchId=${nakuruId}`, as(manager));
    assert.equal(managerOther.status, 403);

    // An investor granted monitor.view sees only their own organization.
    const grantMonitor = await api(baseUrl, `/api/users/${investorA.id}/permissions`, as(hq, { method: "POST", body: { permissionId: "monitor.view" } }));
    assert.ok([200, 201].includes(grantMonitor.status), JSON.stringify(grantMonitor.data));
    investorA = await relogin(investorA);
    const investorAccess = await api(baseUrl, "/api/reports/monitor/access", as(investorA.session));
    assert.equal(investorAccess.status, 200, JSON.stringify(investorAccess.data));
    assert.deepEqual(investorAccess.data.perspectives, ["network"]);
    const investorView = await overview(investorA.session);
    assert.ok(investorView.rows.length > 0 && investorView.rows.every((row: any) => Number(row.organization_id) === orgAId));
    assert.equal(round2(investorView.summary.totals.network.disbursed_amount), expected.orgADisbursed);
    const investorCross = await api(baseUrl, `/api/reports/monitor/ownership-overview?organizationId=${orgBId}`, as(investorA.session));
    assert.equal(investorCross.status, 403, "cross-investor Monitor access is refused");
    const investorHqBranch = await api(baseUrl, `/api/reports/monitor/disbursements?branchId=${moloId}`, as(investorA.session));
    assert.equal(investorHqBranch.status, 403, "investor cannot reach an HQ branch through the Monitor");

    // Logout revokes the Monitor session.
    const logout = await api(baseUrl, "/api/auth/logout", as(ceo, { method: "POST" }));
    assert.ok([200, 204].includes(logout.status), JSON.stringify(logout.data));
    assert.equal((await api(baseUrl, "/api/reports/monitor/access", as(ceo))).status, 401);

    // Cross-tenant: another tenant cannot see this tenant's organizations.
    const otherTenant = `own2_${suffix}`;
    assert.equal((await api(baseUrl, "/api/admin/tenants", { method: "POST", token: platformAdmin, body: { id: otherTenant, name: `Other ${suffix}` } })).status, 201);
    const otherAdminEmail = `own.other.${suffix}@example.com`;
    const otherAdmin = await api(baseUrl, "/api/users", {
      method: "POST", token: platformAdmin, headers: { "X-Tenant-ID": otherTenant },
      body: { fullName: "Other admin", email: otherAdminEmail, password: "OwnStaff@12345", role: "admin" },
    });
    assert.equal(otherAdmin.status, 201, JSON.stringify(otherAdmin.data));
    const otherLogin = await api(baseUrl, "/api/auth/login", { method: "POST", body: { email: otherAdminEmail, password: "OwnStaff@12345" } });
    const otherSession = { token: otherLogin.data.token, headers: { "X-Tenant-ID": otherTenant } };
    assert.equal((await api(baseUrl, `/api/organizations/${orgAId}`, as(otherSession))).status, 404);
    const otherTransfer = await api(baseUrl, `/api/branches/${moloId}/ownership`, as(otherSession, { method: "POST", body: { organizationId: orgAId, reason: "cross tenant" } }));
    assert.equal(otherTransfer.status, 404);
  } finally {
    await stop();
  }
});
