/**
 * Business decisions (user, 2026-12-12), tested end to end in a fresh tenant with the
 * production default MAKER_CHECKER_ADMIN_OVERRIDE=false:
 *
 *   Loan approval: branch managers, admins and investors approve (and decline) loans;
 *   finance and area managers no longer can. Nobody approves a loan they created.
 *
 *   Repayment reversal: finance requests, a different finance user approves; nobody
 *   reverses a repayment they recorded. Open periods only; a closed loan that owes
 *   money again is reopened. Compensating entries only; last-in-first-out.
 *
 * Books invariants after every reversal:
 *   trial balance debits == credits; GL LOAN_RECEIVABLE == Σ live loan balances;
 *   Σ applied_amount of unreversed repayments == loan.repaid_total.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { api, ensureClientLoanOnboarding, loginAsAdmin, startServer } from "./integration-helpers.js";

type Session = { token: string; headers: Record<string, string> };
const round2 = (value: unknown) => Math.round(Number(value || 0) * 100) / 100;

function rowsOf(data: any): any[] {
  return Array.isArray(data) ? data : (data?.rows || data?.data || data?.accounts || []);
}

function trialBalance(data: any) {
  const rows = rowsOf(data);
  const balance = (code: string) => {
    const row = rows.find((entry: any) => String(entry.code || entry.account_code || "").toUpperCase() === code);
    return row ? round2(Number(row.debits ?? row.total_debit ?? 0) - Number(row.credits ?? row.total_credit ?? 0)) : 0;
  };
  const totals = data?.totals || data?.summary || {};
  const debit = totals.debits !== undefined || totals.total_debit !== undefined
    ? round2(totals.debits ?? totals.total_debit)
    : round2(rows.reduce((sum: number, row: any) => sum + Number(row.debits ?? row.total_debit ?? 0), 0));
  const credit = totals.credits !== undefined || totals.total_credit !== undefined
    ? round2(totals.credits ?? totals.total_credit)
    : round2(rows.reduce((sum: number, row: any) => sum + Number(row.credits ?? row.total_credit ?? 0), 0));
  return { debit, credit, balance };
}

test("loan approval roles and finance maker-checker repayment reversals", async () => {
  const { baseUrl, stop } = await startServer({ envOverrides: { MAKER_CHECKER_ADMIN_OVERRIDE: "false" } });
  try {
    const platformAdmin = await loginAsAdmin(baseUrl);
    const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const tenantId = `rev_${suffix}`;
    const tenant = await api(baseUrl, "/api/admin/tenants", { method: "POST", token: platformAdmin, body: { id: tenantId, name: `Reversal MFI ${suffix}` } });
    assert.equal(tenant.status, 201, JSON.stringify(tenant.data));

    const login = async (email: string, password: string): Promise<Session> => {
      const res = await api(baseUrl, "/api/auth/login", { method: "POST", body: { email, password } });
      assert.equal(res.status, 200, `login ${email}: ${JSON.stringify(res.data)}`);
      return { token: res.data.token, headers: { "X-Tenant-ID": tenantId } };
    };
    const as = (session: Session, extra: Record<string, unknown> = {}) => ({ token: session.token, headers: session.headers, ...extra });

    const createUser = async (creator: string | Session, role: string, label: string, extra: Record<string, unknown> = {}) => {
      const email = `${label}.${suffix}@example.com`;
      const options = { method: "POST", body: { fullName: `Rev ${label}`, email, password: "RevStaff@12345", role, ...extra } };
      const created = typeof creator === "string"
        ? await api(baseUrl, "/api/users", { ...options, token: creator, headers: { "X-Tenant-ID": tenantId } })
        : await api(baseUrl, "/api/users", as(creator, options));
      assert.equal(created.status, 201, `${label}: ${JSON.stringify(created.data)}`);
      return { session: await login(email, "RevStaff@12345"), id: Number(created.data.id || created.data.user?.id || 0) };
    };

    const hq = (await createUser(platformAdmin, "admin", "hq_admin")).session;
    const hq2 = (await createUser(hq, "admin", "hq_admin_two")).session;

    const tree = await api(baseUrl, "/api/hierarchy/tree", as(hq));
    const regionId = Number(tree.data.regions?.[0]?.id || 0);
    const code = suffix.slice(-6);
    const branch = await api(baseUrl, "/api/branches", as(hq, {
      method: "POST", body: { name: `Rev Branch ${code}`, locationAddress: "2 Market St", county: "Nairobi", town: "Nairobi", regionId, branchCode: `RB-${code}` },
    }));
    assert.equal(branch.status, 201, JSON.stringify(branch.data));
    const branchId = Number(branch.data.id);

    const officer = (await createUser(hq, "loan_officer", "officer", { branchId })).session;
    const manager = (await createUser(hq, "branch_manager", "manager", { branchId })).session;
    const areaManager = (await createUser(hq, "area_manager", "area", { branchIds: [branchId] })).session;
    // Ownership rule (2026-12-13): investors are given their branches explicitly.
    const investor = (await createUser(hq, "investor", "investor", { branchIds: [branchId] })).session;
    const finance1 = (await createUser(hq, "finance", "finance_one")).session;
    const finance2 = (await createUser(hq, "finance", "finance_two")).session;
    const finance3 = (await createUser(hq, "finance", "finance_three")).session;

    let phoneSeq = 0;
    const createPendingLoan = async (creator: Session, principal: number) => {
      phoneSeq += 1;
      const client = await api(baseUrl, "/api/clients", as(officer, {
        method: "POST", body: { fullName: `Rev Borrower ${phoneSeq} ${suffix}`, phone: `+2547${String(phoneSeq)}${suffix.slice(-7)}`, branchId },
      }));
      assert.equal(client.status, 201, `client: ${JSON.stringify(client.data)}`);
      await ensureClientLoanOnboarding(baseUrl, Number(client.data.id), hq.token, { tenantId, adminToken: hq.token });
      const loan = await api(baseUrl, "/api/loans", as(creator, { method: "POST", body: { clientId: Number(client.data.id), principal, termWeeks: 4, branchId } }));
      assert.equal(loan.status, 201, `loan: ${JSON.stringify(loan.data)}`);
      return Number(loan.data.id);
    };
    const approve = (session: Session, loanId: number) => api(baseUrl, `/api/loans/${loanId}/approve`, as(session, { method: "POST", body: { notes: "review" } }));
    const disburse = async (loanId: number) => {
      const res = await api(baseUrl, `/api/loans/${loanId}/disburse`, as(finance1, { method: "POST", body: { notes: "cash" } }));
      assert.equal(res.status, 200, `disburse: ${JSON.stringify(res.data)}`);
    };
    const getLoan = async (loanId: number) => {
      const res = await api(baseUrl, `/api/loans/${loanId}`, as(hq));
      assert.equal(res.status, 200, JSON.stringify(res.data));
      return res.data;
    };
    const pay = async (session: Session, loanId: number, amount: number, key: string) => {
      const res = await api(baseUrl, `/api/loans/${loanId}/repayments`, as(session, { method: "POST", body: { amount, clientIdempotencyKey: `${key}-${suffix}` } }));
      assert.equal(res.status, 201, `repayment: ${JSON.stringify(res.data)}`);
      return Number(res.data?.repayment?.id || 0);
    };
    const requestReversal = (session: Session, repaymentId: number, reason = "Posted to the wrong loan") =>
      api(baseUrl, `/api/repayments/${repaymentId}/reversal-requests`, as(session, { method: "POST", body: { reason } }));
    const reviewReversal = (session: Session, requestId: number, decision: "approve" | "reject") =>
      api(baseUrl, `/api/repayment-reversals/${requestId}/${decision}`, as(session, { method: "POST", body: { note: decision } }));

    const assertBooks = async (stage: string, loanIds: number[]) => {
      const tb = await api(baseUrl, "/api/reports/gl/trial-balance", as(finance1));
      assert.equal(tb.status, 200, `${stage}: ${JSON.stringify(tb.data).slice(0, 200)}`);
      const totals = trialBalance(tb.data);
      assert.equal(totals.debit, totals.credit, `${stage}: trial balance out of balance`);
      let live = 0;
      for (const loanId of loanIds) {
        const loan = await getLoan(loanId);
        if (["active", "overdue", "restructured"].includes(String(loan.status))) live += Number(loan.balance);
        const list = await api(baseUrl, `/api/loans/${loanId}/repayments`, as(hq));
        const applied = round2(rowsOf(list.data)
          .filter((row: any) => !row.reversal_id)
          .reduce((sum: number, row: any) => sum + Number(row.applied_amount ?? row.amount ?? 0), 0));
        assert.equal(applied, round2(loan.repaid_total), `${stage}: unreversed repayments != repaid_total on loan ${loanId}`);
      }
      assert.equal(totals.balance("LOAN_RECEIVABLE"), round2(live), `${stage}: GL receivable != live loan balances`);
    };

    // ── Loan approval roles ──────────────────────────────────────────────────
    const loan1 = await createPendingLoan(officer, 8000);
    assert.equal((await approve(finance1, loan1)).status, 403, "finance must no longer approve loans");
    assert.equal((await approve(areaManager, loan1)).status, 403, "area managers must no longer approve loans");
    assert.equal((await approve(officer, loan1)).status, 403, "loan officers cannot approve");
    const investorApproval = await approve(investor, loan1);
    assert.equal(investorApproval.status, 200, `investor approves: ${JSON.stringify(investorApproval.data)}`);
    await disburse(loan1);

    const adminLoan = await createPendingLoan(hq, 3000);
    const adminSelf = await approve(hq, adminLoan);
    assert.equal(adminSelf.status, 403, `admin must not approve own loan: ${JSON.stringify(adminSelf.data)}`);
    assert.match(String(adminSelf.data?.message || ""), /maker-checker/i);
    assert.equal((await approve(hq2, adminLoan)).status, 200, "a different admin approves");

    const managerLoan = await createPendingLoan(officer, 3000);
    assert.equal((await approve(manager, managerLoan)).status, 200, "branch manager approves");

    const declinedLoan = await createPendingLoan(officer, 2000);
    const decline = await api(baseUrl, `/api/loans/${declinedLoan}/reject`, as(investor, { method: "POST", body: { reason: "insufficient cash flow evidence" } }));
    assert.equal(decline.status, 200, `investor declines: ${JSON.stringify(decline.data)}`);
    const financeDecline = await api(baseUrl, `/api/loans/${managerLoan}/reject`, as(finance1, { method: "POST", body: { reason: "x" } }));
    assert.equal(financeDecline.status, 403, "finance must no longer decline loans");

    // ── Reversal maker-checker ───────────────────────────────────────────────
    const r1 = await pay(officer, loan1, 1000, "r1");
    const r2 = await pay(officer, loan1, 1500, "r2");
    await assertBooks("before reversals", [loan1]);

    assert.equal((await requestReversal(officer, r2)).status, 403, "loan officers cannot request reversals");
    assert.equal((await requestReversal(hq, r2)).status, 403, "admins cannot request reversals (finance only)");
    assert.equal((await requestReversal(finance1, r2, "no")).status, 400, "a reason is required");
    const lifo = await requestReversal(finance1, r1);
    assert.equal(lifo.status, 409, `only the latest repayment can be reversed: ${JSON.stringify(lifo.data)}`);

    const req2 = await requestReversal(finance1, r2);
    assert.equal(req2.status, 201, `finance requests reversal: ${JSON.stringify(req2.data)}`);
    const req2Id = Number(req2.data.requestId);
    assert.equal((await requestReversal(finance2, r2)).status, 409, "only one pending request per repayment");
    assert.equal((await reviewReversal(finance1, req2Id, "approve")).status, 403, "requester cannot approve own reversal");
    assert.equal((await reviewReversal(manager, req2Id, "approve")).status, 403, "branch managers cannot approve reversals");
    assert.equal((await reviewReversal(hq, req2Id, "approve")).status, 403, "admins cannot approve reversals");
    const generic = await api(baseUrl, `/api/approval-requests/${req2Id}/review`, as(hq, { method: "POST", body: { decision: "reject" } }));
    assert.equal(generic.status, 403, `generic high-risk review must not touch reversals: ${JSON.stringify(generic.data)}`);
    const pending = await api(baseUrl, "/api/repayment-reversals?status=pending", as(finance2));
    assert.equal(pending.status, 200, JSON.stringify(pending.data));
    assert.ok(pending.data.data.some((row: any) => Number(row.id) === req2Id), "pending list shows the request");

    const before = await getLoan(loan1);
    const approved = await reviewReversal(finance2, req2Id, "approve");
    assert.equal(approved.status, 200, `second finance user approves: ${JSON.stringify(approved.data)}`);
    const after = await getLoan(loan1);
    assert.equal(round2(after.balance), round2(Number(before.balance) + 1500), "balance restored by the reversed amount");
    assert.equal(round2(after.repaid_total), round2(Number(before.repaid_total) - 1500), "repaid_total reduced");
    const list = rowsOf((await api(baseUrl, `/api/loans/${loan1}/repayments`, as(hq))).data);
    assert.ok(list.find((row: any) => Number(row.id) === r2)?.reversal_id, "reversed repayment stays listed, flagged");
    assert.ok(!list.find((row: any) => Number(row.id) === r1)?.reversal_id, "earlier repayment untouched");
    await assertBooks("after reversal", [loan1]);

    const again = await requestReversal(finance1, r2);
    assert.equal(again.status, 409, "a repayment can be reversed only once");
    // r1 is now the latest unreversed repayment, so it becomes reversible (LIFO).
    const req1 = await requestReversal(finance1, r1);
    assert.equal(req1.status, 201, JSON.stringify(req1.data));
    assert.equal((await reviewReversal(finance2, Number(req1.data.requestId), "reject")).status, 200, "finance can decline a reversal");
    assert.equal((await getLoan(loan1)).repaid_total, after.repaid_total, "declined reversal changes nothing");

    // Nobody reverses a repayment they recorded.
    const r3 = await pay(finance1, loan1, 700, "r3");
    assert.equal((await requestReversal(finance1, r3)).status, 403, "recorder cannot request reversal of own repayment");
    const req3 = await requestReversal(finance2, r3);
    assert.equal(req3.status, 201, JSON.stringify(req3.data));
    assert.equal((await reviewReversal(finance1, Number(req3.data.requestId), "approve")).status, 403, "recorder cannot approve reversal of own repayment");
    assert.equal((await reviewReversal(finance3, Number(req3.data.requestId), "approve")).status, 200, "an uninvolved finance user approves");
    await assertBooks("after recorder-guarded reversal", [loan1]);

    // ── A closed loan reopens ────────────────────────────────────────────────
    const balance = round2((await getLoan(managerLoan)).balance);
    await api(baseUrl, `/api/loans/${managerLoan}/disburse`, as(finance1, { method: "POST", body: { notes: "cash" } }));
    const disbursedManagerLoan = await getLoan(managerLoan);
    const full = round2(disbursedManagerLoan.balance || balance);
    const closing = await pay(officer, managerLoan, full, "close");
    assert.equal((await getLoan(managerLoan)).status, "closed");
    const reqClose = await requestReversal(finance1, closing, "Cheque bounced");
    assert.equal(reqClose.status, 201, JSON.stringify(reqClose.data));
    const reopened = await reviewReversal(finance2, Number(reqClose.data.requestId), "approve");
    assert.equal(reopened.status, 200, JSON.stringify(reopened.data));
    assert.equal(reopened.data.loanStatusBefore, "closed");
    assert.ok(["active", "overdue"].includes(reopened.data.loanStatusAfter), `reopened status: ${reopened.data.loanStatusAfter}`);
    const reopenedLoan = await getLoan(managerLoan);
    assert.equal(round2(reopenedLoan.balance), full, "full balance owed again");
    await assertBooks("after reopening", [loan1, managerLoan]);

    // ── Reports exclude reversed repayments ──────────────────────────────────
    // Only r1 (1000) is unreversed: r2, r3 and the closing payment were reversed.
    const dayStart = `${new Date().toISOString().slice(0, 10)}T00:00:00.000Z`;
    const dayEnd = `${new Date().toISOString().slice(0, 10)}T23:59:59.999Z`;
    const collections = await api(baseUrl, `/api/reports/collections?dateFrom=${dayStart}&dateTo=${dayEnd}`, as(finance1));
    assert.equal(collections.status, 200, JSON.stringify(collections.data).slice(0, 300));
    const summary = collections.data?.summary ?? collections.data;
    assert.equal(round2(summary.total_collected), 1000, `collections must exclude reversed repayments: ${JSON.stringify(summary).slice(0, 300)}`);
    assert.equal(Number(summary.repayment_count), 1, "reversed repayments are not counted");

    // ── Closed periods cannot be reversed ────────────────────────────────────
    const r4 = await pay(officer, loan1, 300, "r4");
    const today = new Date().toISOString().slice(0, 10);
    const eod = await api(baseUrl, "/api/reports/gl/batch/eod", as(finance1, { method: "POST", body: { effectiveDate: today, note: "close" } }));
    assert.ok([200, 201].includes(eod.status), `EOD: ${eod.status} ${JSON.stringify(eod.data)}`);
    const locked = await requestReversal(finance1, r4);
    assert.equal(locked.status, 409, `reversal into a closed period must be refused: ${JSON.stringify(locked.data)}`);
    assert.match(String(locked.data?.message || ""), /closed period/i);
    await assertBooks("final", [loan1, managerLoan]);

    // ── Tenant isolation: another tenant cannot see or act on these ──────────
    const otherTenant = `rev_other_${suffix}`;
    assert.equal((await api(baseUrl, "/api/admin/tenants", { method: "POST", token: platformAdmin, body: { id: otherTenant, name: `Other ${suffix}` } })).status, 201);
    const otherEmail = `other.fin.${suffix}@example.com`;
    const otherAdmin = await api(baseUrl, "/api/users", { method: "POST", token: platformAdmin, headers: { "X-Tenant-ID": otherTenant }, body: { fullName: "Other finance", email: otherEmail, password: "RevStaff@12345", role: "finance" } });
    assert.equal(otherAdmin.status, 201, JSON.stringify(otherAdmin.data));
    const otherLogin = await api(baseUrl, "/api/auth/login", { method: "POST", body: { email: otherEmail, password: "RevStaff@12345" } });
    const other = { token: otherLogin.data.token, headers: { "X-Tenant-ID": otherTenant } };
    const crossRequest = await api(baseUrl, `/api/repayments/${r4}/reversal-requests`, { ...other, method: "POST", body: { reason: "cross tenant attempt" } });
    assert.equal(crossRequest.status, 404, `cross-tenant reversal request: ${JSON.stringify(crossRequest.data)}`);
    const crossList = await api(baseUrl, "/api/repayment-reversals?status=all", other);
    assert.equal(crossList.status, 200);
    assert.equal(crossList.data.data.length, 0, "other tenant sees no reversal requests");
    const crossApprove = await api(baseUrl, `/api/repayment-reversals/${req2Id}/approve`, { ...other, method: "POST", body: {} });
    assert.equal(crossApprove.status, 404, `cross-tenant approve: ${JSON.stringify(crossApprove.data)}`);
  } finally {
    await stop();
  }
});
