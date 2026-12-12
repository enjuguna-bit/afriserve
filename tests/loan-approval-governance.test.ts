/**
 * tests/loan-approval-governance.test.ts
 *
 * Audit 2026-12-12:
 *   - opt-in per-role approval limits (LOAN_APPROVAL_LIMITS_JSON)
 *   - admin maker-checker override is off by default (MAKER_CHECKER_ADMIN_OVERRIDE)
 *   - concurrent approve/reject cannot overwrite each other
 */
import assert from "node:assert/strict";
import test from "node:test";
import { getLoanApprovalLimits, resolveLoanApprovalLimit } from "../src/utils/env.js";
import { api, createHighRiskReviewerToken, ensureClientLoanOnboarding, loginAsAdmin, startServer } from "./integration-helpers.js";

test("approval limit resolution is a no-op unless configured and never blocks unlisted roles", () => {
  assert.equal(resolveLoanApprovalLimit(["branch_manager"], new Map()), null);
  const limits = getLoanApprovalLimits({ LOAN_APPROVAL_LIMITS_JSON: '{"branch_manager": 1000, "area_manager": 5000, "bad": -1, "x": "nope"}' } as any);
  assert.deepEqual([...limits.entries()], [["branch_manager", 1000], ["area_manager", 5000]]);
  assert.equal(resolveLoanApprovalLimit(["branch_manager"], limits), 1000);
  assert.equal(resolveLoanApprovalLimit(["branch_manager", "area_manager"], limits), 5000);
  assert.equal(resolveLoanApprovalLimit(["branch_manager", "admin"], limits), null, "an unlisted role is unlimited");
  assert.equal(getLoanApprovalLimits({ LOAN_APPROVAL_LIMITS_JSON: "{not json" } as any).size, 0, "invalid JSON must not block lending");
});

async function createPendingLoan(baseUrl: string, token: string, principal: number) {
  const suffix = `${Date.now()}${Math.floor(Math.random() * 100000)}`;
  const client = await api(baseUrl, "/api/clients", {
    method: "POST", token, body: { fullName: `Governance Client ${suffix}`, phone: `+2547${suffix.slice(-8)}` },
  });
  assert.equal(client.status, 201, JSON.stringify(client.data));
  await ensureClientLoanOnboarding(baseUrl, Number(client.data.id), token);
  const loan = await api(baseUrl, "/api/loans", {
    method: "POST", token, body: { clientId: Number(client.data.id), principal, termWeeks: 4 },
  });
  assert.equal(loan.status, 201, JSON.stringify(loan.data));
  return Number(loan.data.id);
}

test("configured approval limit blocks branch-manager approvals above the ceiling; admins stay unlimited", async () => {
  // Business decision 2026-12-12: limits apply to branch managers; admins and investors are
  // never limited, so an "admin" entry in LOAN_APPROVAL_LIMITS_JSON is ignored.
  const { baseUrl, stop } = await startServer({
    envOverrides: { LOAN_APPROVAL_LIMITS_JSON: '{"operations_manager": 1500, "admin": 1500}' },
  });
  try {
    const admin = await loginAsAdmin(baseUrl);
    const branchManager = await createHighRiskReviewerToken(baseUrl, admin, { role: "operations_manager", branchId: 1 });

    const overLimit = await createPendingLoan(baseUrl, admin, 2000);
    const denied = await api(baseUrl, `/api/loans/${overLimit}/approve`, { method: "POST", token: branchManager, body: { notes: "over limit" } });
    assert.equal(denied.status, 403, JSON.stringify(denied.data));
    assert.match(String(denied.data.message), /Approval limit exceeded/);
    const stillPending = await api(baseUrl, `/api/loans/${overLimit}`, { token: admin });
    assert.equal(stillPending.data.status, "pending_approval");

    const withinLimit = await createPendingLoan(baseUrl, admin, 1000);
    const allowed = await api(baseUrl, `/api/loans/${withinLimit}/approve`, { method: "POST", token: branchManager, body: { notes: "within limit" } });
    assert.equal(allowed.status, 200, JSON.stringify(allowed.data));

    const secondAdmin = await createHighRiskReviewerToken(baseUrl, admin, { role: "admin" });
    const adminOverLimit = await api(baseUrl, `/api/loans/${overLimit}/approve`, { method: "POST", token: secondAdmin, body: { notes: "admins are unlimited" } });
    assert.equal(adminOverLimit.status, 200, JSON.stringify(adminOverLimit.data));
  } finally {
    await stop();
  }
});

test("MAKER_CHECKER_ADMIN_OVERRIDE=false stops admins approving loans they created", async () => {
  const { baseUrl, stop } = await startServer({ envOverrides: { MAKER_CHECKER_ADMIN_OVERRIDE: "false" } });
  try {
    const admin = await loginAsAdmin(baseUrl);
    const loanId = await createPendingLoan(baseUrl, admin, 1000);
    const selfApproval = await api(baseUrl, `/api/loans/${loanId}/approve`, { method: "POST", token: admin, body: { notes: "self" } });
    assert.equal(selfApproval.status, 403, JSON.stringify(selfApproval.data));
    assert.match(String(selfApproval.data.message), /Maker-Checker/);
  } finally {
    await stop();
  }
});

test("concurrent approve and reject resolve to exactly one outcome", async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const admin = await loginAsAdmin(baseUrl);
    for (let round = 0; round < 3; round += 1) {
      const loanId = await createPendingLoan(baseUrl, admin, 1000);
      const [approve, reject] = await Promise.all([
        api(baseUrl, `/api/loans/${loanId}/approve`, { method: "POST", token: admin, body: { notes: "race approve" } }),
        api(baseUrl, `/api/loans/${loanId}/reject`, { method: "POST", token: admin, body: { reason: "race reject outcome" } }),
      ]);
      const winners = [approve, reject].filter((res) => res.status === 200);
      assert.equal(winners.length, 1, `round ${round}: approve=${approve.status} reject=${reject.status}`);
      const finalLoan = await api(baseUrl, `/api/loans/${loanId}`, { token: admin });
      assert.equal(finalLoan.data.status, approve.status === 200 ? "approved" : "rejected");
      const loser = approve.status === 200 ? reject : approve;
      assert.ok([400, 409].includes(loser.status), `loser should be a state conflict, got ${loser.status} ${JSON.stringify(loser.data)}`);
    }
  } finally {
    await stop();
  }
});
