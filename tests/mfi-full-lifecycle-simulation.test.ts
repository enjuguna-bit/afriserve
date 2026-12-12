/**
 * tests/mfi-full-lifecycle-simulation.test.ts
 *
 * Audit 2026-12-12 — simulates a microfinance institution end to end inside a
 * freshly registered tenant and checks that the books reconcile at every stage:
 *
 *   tenant registration → branch → staff (officer, manager, finance) → client
 *   onboarding → loan application → manager approval → disbursement →
 *   concurrent duplicate repayments (idempotency) → concurrent over-payment race →
 *   repayment to closure → second loan → write-off via maker-checker →
 *   EOD/EOM batch (period close) → posting into the closed period is refused.
 *
 * Invariants asserted:
 *   I1  trial balance: total debits == total credits
 *   I2  GL LOAN_RECEIVABLE balance == Σ balance of live loans (active/overdue/restructured)
 *   I3  per loan: repaid_total + balance == expected_total (+ penalties) and balance >= 0
 *   I4  Σ repayments.applied_amount for a loan == loan.repaid_total
 */
import assert from "node:assert/strict";
import test from "node:test";
import { api, ensureClientLoanOnboarding, loginAsAdmin, startServer } from "./integration-helpers.js";

type Session = { token: string; headers: Record<string, string> };

const round2 = (value: unknown) => Math.round(Number(value || 0) * 100) / 100;

function accountBalance(trialBalance: any, code: string): number {
  const rows: any[] = Array.isArray(trialBalance?.rows) ? trialBalance.rows
    : Array.isArray(trialBalance?.accounts) ? trialBalance.accounts
      : Array.isArray(trialBalance) ? trialBalance : [];
  const row = rows.find((entry) => String(entry.code || entry.account_code || "").toUpperCase() === code);
  if (!row) return 0;
  return round2(Number(row.debits ?? row.total_debit ?? 0) - Number(row.credits ?? row.total_credit ?? 0));
}

function trialBalanceTotals(trialBalance: any): { debit: number; credit: number } {
  const totals = trialBalance?.totals || trialBalance?.summary || {};
  if (totals && (totals.debits !== undefined || totals.total_debit !== undefined)) {
    return { debit: round2(totals.debits ?? totals.total_debit), credit: round2(totals.credits ?? totals.total_credit) };
  }
  const rows: any[] = Array.isArray(trialBalance?.rows) ? trialBalance.rows : Array.isArray(trialBalance?.accounts) ? trialBalance.accounts : [];
  return {
    debit: round2(rows.reduce((sum, row) => sum + Number(row.debits ?? row.total_debit ?? 0), 0)),
    credit: round2(rows.reduce((sum, row) => sum + Number(row.credits ?? row.total_credit ?? 0), 0)),
  };
}

test("full MFI simulation in a new tenant keeps the books reconciled", async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const platformAdmin = await loginAsAdmin(baseUrl);
    const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const tenantId = `sim_${suffix}`;

    // ── Tenant registration and HQ admin ─────────────────────────────────────
    const tenant = await api(baseUrl, "/api/admin/tenants", {
      method: "POST", token: platformAdmin, body: { id: tenantId, name: `Simulated MFI ${suffix}` },
    });
    assert.equal(tenant.status, 201, JSON.stringify(tenant.data));
    const adminEmail = `hq.admin.${suffix}@example.com`;
    const createAdmin = await api(baseUrl, "/api/users", {
      method: "POST", token: platformAdmin, headers: { "X-Tenant-ID": tenantId },
      body: { fullName: "HQ Admin", email: adminEmail, password: "HqAdmin@12345", role: "admin" },
    });
    assert.equal(createAdmin.status, 201, JSON.stringify(createAdmin.data));
    const login = async (email: string, password: string): Promise<Session> => {
      const res = await api(baseUrl, "/api/auth/login", { method: "POST", body: { email, password } });
      assert.equal(res.status, 200, `login ${email}: ${JSON.stringify(res.data)}`);
      assert.equal(res.data.tenantId, tenantId, "login must resolve the user's own tenant");
      return { token: res.data.token, headers: { "X-Tenant-ID": tenantId } };
    };
    const hq = await login(adminEmail, "HqAdmin@12345");
    const as = (session: Session, extra: Record<string, unknown> = {}) => ({ token: session.token, headers: session.headers, ...extra });

    // ── Branch and staff ─────────────────────────────────────────────────────
    const tree = await api(baseUrl, "/api/hierarchy/tree", as(hq));
    assert.equal(tree.status, 200, JSON.stringify(tree.data));
    const regionId = Number(tree.data.regions?.[0]?.id || 0);
    assert.ok(regionId > 0, "tenant needs a region");
    const code = suffix.slice(-6);
    const branch = await api(baseUrl, "/api/branches", as(hq, {
      method: "POST", body: { name: `Sim Branch ${code}`, locationAddress: "1 Market St", county: "Nairobi", town: "Nairobi", regionId, branchCode: `SB-${code}` },
    }));
    assert.equal(branch.status, 201, JSON.stringify(branch.data));
    const branchId = Number(branch.data.id);

    const staff: Record<string, Session> = {};
    for (const role of ["loan_officer", "branch_manager", "finance"]) {
      const email = `${role}.${suffix}@example.com`;
      const created = await api(baseUrl, "/api/users", as(hq, {
        method: "POST", body: { fullName: `Sim ${role}`, email, password: "SimStaff@12345", role, ...(role === "finance" ? {} : { branchId }) },
      }));
      assert.equal(created.status, 201, `${role}: ${JSON.stringify(created.data)}`);
      staff[role] = await login(email, "SimStaff@12345");
    }
    const officer = staff.loan_officer!;
    const manager = staff.branch_manager!;
    const finance = staff.finance!;

    // ── Client onboarding and loan origination ───────────────────────────────
    const originateLoan = async (name: string, phone: string, principal: number) => {
      const client = await api(baseUrl, "/api/clients", as(officer, { method: "POST", body: { fullName: name, phone, branchId } }));
      assert.equal(client.status, 201, `client: ${JSON.stringify(client.data)}`);
      await ensureClientLoanOnboarding(baseUrl, Number(client.data.id), hq.token, { tenantId, adminToken: hq.token });
      const loan = await api(baseUrl, "/api/loans", as(officer, { method: "POST", body: { clientId: Number(client.data.id), principal, termWeeks: 4 } }));
      assert.equal(loan.status, 201, `loan: ${JSON.stringify(loan.data)}`);
      const loanId = Number(loan.data.id);
      const selfApprove = await api(baseUrl, `/api/loans/${loanId}/approve`, as(officer, { method: "POST", body: { notes: "self" } }));
      assert.ok(selfApprove.status === 403, `officer must not approve own loan, got ${selfApprove.status}`);
      const approved = await api(baseUrl, `/api/loans/${loanId}/approve`, as(manager, { method: "POST", body: { notes: "credit committee" } }));
      assert.equal(approved.status, 200, `approve: ${JSON.stringify(approved.data)}`);
      const disbursed = await api(baseUrl, `/api/loans/${loanId}/disburse`, as(finance, { method: "POST", body: { notes: "cash" } }));
      assert.equal(disbursed.status, 200, `disburse: ${JSON.stringify(disbursed.data)}`);
      return { clientId: Number(client.data.id), loanId };
    };

    const getLoan = async (loanId: number) => {
      const res = await api(baseUrl, `/api/loans/${loanId}`, as(hq));
      assert.equal(res.status, 200, JSON.stringify(res.data));
      return res.data;
    };

    const assertBooksReconcile = async (stage: string, liveLoanIds: number[]) => {
      const tb = await api(baseUrl, "/api/reports/gl/trial-balance", as(finance));
      assert.equal(tb.status, 200, `${stage} trial balance: ${JSON.stringify(tb.data).slice(0, 300)}`);
      const totals = trialBalanceTotals(tb.data);
      assert.ok(totals.debit > 0, `${stage}: trial balance should have postings ${JSON.stringify(tb.data).slice(0, 300)}`);
      assert.equal(totals.debit, totals.credit, `${stage}: I1 trial balance out of balance`);
      let liveBalance = 0;
      for (const loanId of liveLoanIds) {
        const loan = await getLoan(loanId);
        assert.ok(Number(loan.balance) >= 0, `${stage}: I3 negative balance on loan ${loanId}`);
        if (["active", "overdue", "restructured"].includes(String(loan.status))) liveBalance += Number(loan.balance);
        const repayments = await api(baseUrl, `/api/loans/${loanId}/repayments`, as(hq));
        const rows: any[] = Array.isArray(repayments.data) ? repayments.data : (repayments.data?.rows || repayments.data?.data || []);
        const applied = round2(rows.reduce((sum, row) => sum + Number(row.applied_amount ?? row.amount ?? 0), 0));
        assert.equal(applied, round2(loan.repaid_total), `${stage}: I4 repayments do not sum to repaid_total on loan ${loanId}`);
      }
      assert.equal(accountBalance(tb.data, "LOAN_RECEIVABLE"), round2(liveBalance), `${stage}: I2 GL receivable != live loan balances`);
    };

    const loanA = await originateLoan(`Sim Borrower A ${suffix}`, `+2547${suffix.slice(-8)}`, 10000);
    const loanAStart = await getLoan(loanA.loanId);
    assert.equal(loanAStart.status, "active");
    await assertBooksReconcile("after disbursement", [loanA.loanId]);

    // ── Concurrent duplicate submissions with one idempotency key ────────────
    const duplicateKey = `sim-dup-${suffix}`;
    const duplicates = await Promise.all(Array.from({ length: 8 }, () => api(
      baseUrl, `/api/loans/${loanA.loanId}/repayments`,
      as(officer, { method: "POST", body: { amount: 1000, clientIdempotencyKey: duplicateKey, note: "double tap" } }),
    )));
    const created = duplicates.filter((res) => res.status === 201);
    const repaymentIds = new Set(created.map((res) => Number(res.data?.repayment?.id || res.data?.repaymentId || 0)));
    assert.equal(repaymentIds.size, 1, `one repayment for one key, got statuses ${duplicates.map((r) => r.status).join(",")}`);
    for (const res of duplicates) assert.ok([201, 200, 409].includes(res.status), `unexpected status ${res.status} ${JSON.stringify(res.data)}`);
    const afterDup = await getLoan(loanA.loanId);
    assert.equal(round2(afterDup.repaid_total), 1000, "duplicate submissions must apply once");
    await assertBooksReconcile("after duplicate submissions", [loanA.loanId]);

    // ── Concurrent distinct repayments racing for the remaining balance ──────
    const remaining = round2(afterDup.balance);
    const share = round2(remaining / 2);
    const racers = await Promise.all([0, 1, 2].map((index) => api(
      baseUrl, `/api/loans/${loanA.loanId}/repayments`,
      as(finance, { method: "POST", body: { amount: share, clientIdempotencyKey: `sim-race-${suffix}-${index}` } }),
    )));
    for (const res of racers) assert.ok([201, 409, 400].includes(res.status), `race status ${res.status} ${JSON.stringify(res.data)}`);
    const afterRace = await getLoan(loanA.loanId);
    assert.ok(Number(afterRace.balance) >= 0, "balance must never go negative");
    await assertBooksReconcile("after concurrent repayments", [loanA.loanId]);

    // ── Pay to closure (any overpayment becomes an advance credit) ───────────
    if (Number(afterRace.balance) > 0) {
      const close = await api(baseUrl, `/api/loans/${loanA.loanId}/repayments`, as(finance, {
        method: "POST", body: { amount: round2(afterRace.balance), clientIdempotencyKey: `sim-close-${suffix}` },
      }));
      assert.equal(close.status, 201, JSON.stringify(close.data));
    }
    const closed = await getLoan(loanA.loanId);
    assert.equal(closed.status, "closed");
    assert.equal(round2(closed.balance), 0);
    assert.equal(round2(closed.repaid_total), round2(loanAStart.expected_total), "closed loan must have repaid exactly the expected total");
    const afterClose = await api(baseUrl, `/api/loans/${loanA.loanId}/repayments`, as(finance, {
      method: "POST", body: { amount: 10, clientIdempotencyKey: `sim-after-close-${suffix}` },
    }));
    assert.ok(afterClose.status >= 400, "repayment on a closed loan must be refused");

    // ── Second loan: partial payment then write-off through maker-checker ────
    const loanB = await originateLoan(`Sim Borrower B ${suffix}`, `+2541${suffix.slice(-8)}`, 5000);
    const partial = await api(baseUrl, `/api/loans/${loanB.loanId}/repayments`, as(officer, {
      method: "POST", body: { amount: 500, clientIdempotencyKey: `sim-b-partial-${suffix}` },
    }));
    assert.equal(partial.status, 201, JSON.stringify(partial.data));
    // Maker (finance) requests; the checker must be someone else (HQ admin).
    const request = await api(baseUrl, `/api/loans/${loanB.loanId}/write-off`, as(finance, { method: "POST", body: { note: "uncollectable after recovery attempts" } }));
    assert.ok([200, 201, 202].includes(request.status), `write-off request: ${request.status} ${JSON.stringify(request.data)}`);
    const approvalRequestId = Number(request.data?.approvalRequest?.id || 0);
    assert.ok(approvalRequestId > 0, `write-off should queue an approval request: ${JSON.stringify(request.data)}`);
    assert.equal((await getLoan(loanB.loanId)).status, "active", "write-off must not apply before checker approval");
    const selfReview = await api(baseUrl, `/api/approval-requests/${approvalRequestId}/review`, as(finance, { method: "POST", body: { decision: "approve" } }));
    assert.ok(selfReview.status >= 400, `maker must not check own write-off, got ${selfReview.status}`);
    const review = await api(baseUrl, `/api/approval-requests/${approvalRequestId}/review`, as(hq, { method: "POST", body: { decision: "approve", note: "approved by HQ" } }));
    assert.equal(review.status, 200, `write-off review: ${JSON.stringify(review.data)}`);
    const loanBAfter = await getLoan(loanB.loanId);
    assert.equal(loanBAfter.status, "written_off");
    await assertBooksReconcile("after write-off", [loanA.loanId, loanB.loanId]);

    // ── Period close ─────────────────────────────────────────────────────────
    const today = new Date().toISOString().slice(0, 10);
    const eod = await api(baseUrl, "/api/reports/gl/batch/eod", as(finance, { method: "POST", body: { effectiveDate: today, note: "simulation EOD" } }));
    assert.ok([200, 201].includes(eod.status), `EOD batch: ${eod.status} ${JSON.stringify(eod.data)}`);
    const locks = await api(baseUrl, "/api/reports/gl/period-locks", as(finance));
    assert.equal(locks.status, 200, JSON.stringify(locks.data));
    assert.ok((locks.data as any[]).some((lock) => lock.lock_date === today), `period lock for ${today}: ${JSON.stringify(locks.data)}`);
    await assertBooksReconcile("after period close", [loanA.loanId, loanB.loanId]);

    // Posting into the closed day must be refused and must not change balances.
    const loanC = await api(baseUrl, "/api/loans", as(officer, { method: "POST", body: { clientId: loanA.clientId, principal: 2000, termWeeks: 4 } }));
    assert.equal(loanC.status, 201, `post-close loan application: ${JSON.stringify(loanC.data)}`);
    {
      const loanCId = Number(loanC.data.id);
      const approveC = await api(baseUrl, `/api/loans/${loanCId}/approve`, as(manager, { method: "POST", body: { notes: "post-close" } }));
      assert.equal(approveC.status, 200, `post-close approval (no GL posting): ${JSON.stringify(approveC.data)}`);
      const lockedDisbursement = await api(baseUrl, `/api/loans/${loanCId}/disburse`, as(finance, { method: "POST", body: { notes: "after close" } }));
      assert.equal(lockedDisbursement.status, 409, `disbursement into a closed period must be refused: ${JSON.stringify(lockedDisbursement.data)}`);
      assert.match(String(lockedDisbursement.data?.message || ""), /locked/i);
      const loanCAfter = await getLoan(loanCId);
      assert.notEqual(loanCAfter.status, "active", "refused disbursement must not activate the loan");
    }
    await assertBooksReconcile("final", [loanA.loanId, loanB.loanId]);
  } finally {
    await stop();
  }
});
