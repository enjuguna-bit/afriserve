import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { startServer, api, loginAsAdmin, approveLoan, createHighRiskReviewerToken, isPostgresTestMode } from "./integration-helpers.js";
test("collection actions support create, update lifecycle, and status filtering", async () => {
  const { baseUrl, stop } = await startServer();

  try {
    const adminToken = await loginAsAdmin(baseUrl);

    const createClient = await api(baseUrl, "/api/clients", {
      method: "POST",
      token: adminToken,
      body: {
        fullName: "Collection Workflow Client",
        phone: "+254700002101",
      },
    });
    assert.equal(createClient.status, 201);

    const createLoan = await api(baseUrl, "/api/loans", {
      method: "POST",
      token: adminToken,
      body: {
        clientId: Number(createClient.data.id),
        principal: 1100,
        termWeeks: 12,
      },
    });
    assert.equal(createLoan.status, 201);
    const loanId = Number(createLoan.data.id);

    const checkerToken = await createHighRiskReviewerToken(baseUrl, adminToken);
    const approveCreatedLoan = await approveLoan(baseUrl, loanId, checkerToken, {
      notes: "Approve collection workflow loan",
    });
    assert.equal(approveCreatedLoan.status, 200);

    for (const actionType of ["field_visit", "demand_notice"] as const) {
      const recordedAction = await api(baseUrl, "/api/collections/actions", {
        method: "POST",
        token: adminToken,
        body: { loanId, actionType, actionNote: `Recorded ${actionType}` },
      });
      assert.equal(recordedAction.status, 201);
      assert.equal(recordedAction.data.action_type, actionType);
    }

    const loanSchedule = await api(baseUrl, `/api/loans/${loanId}/schedule`, {
      token: adminToken,
    });
    assert.equal(loanSchedule.status, 200);
    const installmentId = Number(loanSchedule.data.installments[0].id);
    const promiseDate = new Date(Date.now() + 2 * 24 * 60 * 60 * 1000).toISOString();

    const missingPromiseAmount = await api(baseUrl, "/api/collections/actions", {
      method: "POST",
      token: adminToken,
      body: {
        loanId,
        actionType: "promise_to_pay",
        promiseDate,
      },
    });
    assert.equal(missingPromiseAmount.status, 400);

    const createAction = await api(baseUrl, "/api/collections/actions", {
      method: "POST",
      token: adminToken,
      body: {
        loanId,
        installmentId,
        actionType: "promise_to_pay",
        actionNote: "Client promised to pay",
        promiseDate,
        promiseAmount: 450,
        actionStatus: "open",
      },
    });
    assert.equal(createAction.status, 201);
    const actionId = Number(createAction.data.id);
    assert.equal(createAction.data.action_status, "open");
    assert.equal(createAction.data.promise_amount, 450);

    const clearPromiseDate = await api(baseUrl, `/api/collections/actions/${actionId}`, {
      method: "PATCH",
      token: adminToken,
      body: { promiseDate: null },
    });
    assert.equal(clearPromiseDate.status, 400);

    const markCompleted = await api(baseUrl, `/api/collections/actions/${actionId}`, {
      method: "PATCH",
      token: adminToken,
      body: {
        actionStatus: "completed",
        actionNote: "Client paid as promised",
      },
    });
    assert.equal(markCompleted.status, 200);
    assert.equal(markCompleted.data.action.action_status, "completed");
    assert.equal(markCompleted.data.action.action_note, "Client paid as promised");

    const markCancelled = await api(baseUrl, `/api/collections/actions/${actionId}`, {
      method: "PATCH",
      token: adminToken,
      body: {
        actionStatus: "cancelled",
      },
    });
    assert.equal(markCancelled.status, 200);
    assert.equal(markCancelled.data.action.action_status, "cancelled");

    const cancelledActions = await api(baseUrl, `/api/collections/actions?loanId=${loanId}&status=cancelled`, {
      token: adminToken,
    });
    assert.equal(cancelledActions.status, 200);
    assert.ok(
      cancelledActions.data.data.some((action) => Number(action.id) === actionId),
      "Expected cancelled actions filter to return updated action",
    );
  } finally {
    await stop();
  }
});

test("collection action updates cannot cross tenant boundaries", { skip: isPostgresTestMode }, async () => {
  const { baseUrl, stop, dbFilePath } = await startServer();

  try {
    const adminToken = await loginAsAdmin(baseUrl);
    const client = await api(baseUrl, "/api/clients", {
      method: "POST",
      token: adminToken,
      body: { fullName: "Collection Tenant Boundary Client", phone: "+254700002109" },
    });
    assert.equal(client.status, 201);

    const loan = await api(baseUrl, "/api/loans", {
      method: "POST",
      token: adminToken,
      body: { clientId: Number(client.data.id), principal: 900, termWeeks: 8 },
    });
    assert.equal(loan.status, 201);

    const action = await api(baseUrl, "/api/collections/actions", {
      method: "POST",
      token: adminToken,
      body: { loanId: Number(loan.data.id), actionType: "note", actionNote: "Tenant-owned note" },
    });
    assert.equal(action.status, 201);
    const actionId = Number(action.data.id);

    const database = new Database(dbFilePath);
    try {
      database.prepare("UPDATE collection_actions SET tenant_id = ? WHERE id = ?").run("tenant-other", actionId);
    } finally {
      database.close();
    }

    const update = await api(baseUrl, `/api/collections/actions/${actionId}`, {
      method: "PATCH",
      token: adminToken,
      body: { actionStatus: "completed" },
    });
    assert.equal(update.status, 404);

    const verify = new Database(dbFilePath, { readonly: true });
    try {
      const stored = verify.prepare("SELECT action_status FROM collection_actions WHERE id = ?").get(actionId) as { action_status: string };
      assert.equal(stored.action_status, "open");
    } finally {
      verify.close();
    }
  } finally {
    await stop();
  }
});

test("collection actions cannot link an installment from another tenant", { skip: isPostgresTestMode }, async () => {
  const { baseUrl, stop, dbFilePath } = await startServer();

  try {
    const adminToken = await loginAsAdmin(baseUrl);
    const client = await api(baseUrl, "/api/clients", {
      method: "POST",
      token: adminToken,
      body: { fullName: "Collection Installment Tenant Client", phone: "+254700002111" },
    });
    assert.equal(client.status, 201);

    const loan = await api(baseUrl, "/api/loans", {
      method: "POST",
      token: adminToken,
      body: { clientId: Number(client.data.id), principal: 900, termWeeks: 8 },
    });
    assert.equal(loan.status, 201);
    const loanId = Number(loan.data.id);

    const checkerToken = await createHighRiskReviewerToken(baseUrl, adminToken);
    const approvedLoan = await approveLoan(baseUrl, loanId, checkerToken, {
      notes: "Approve installment tenant regression loan",
    });
    assert.equal(approvedLoan.status, 200);

    const schedule = await api(baseUrl, `/api/loans/${loanId}/schedule`, { token: adminToken });
    assert.equal(schedule.status, 200);
    const installmentId = Number(schedule.data.installments[0].id);

    const database = new Database(dbFilePath);
    try {
      database.prepare("UPDATE loan_installments SET tenant_id = ? WHERE id = ?").run("tenant-other", installmentId);
    } finally {
      database.close();
    }

    const action = await api(baseUrl, "/api/collections/actions", {
      method: "POST",
      token: adminToken,
      body: { loanId, installmentId, actionType: "contact_attempt", actionNote: "Cross-tenant installment" },
    });
    assert.equal(action.status, 400);
  } finally {
    await stop();
  }
});

test("recovery assignments are tenant and branch scoped and audited", { skip: isPostgresTestMode }, async () => {
  const { baseUrl, stop, dbFilePath } = await startServer();

  try {
    const adminToken = await loginAsAdmin(baseUrl);
    const branches = await api(baseUrl, "/api/branches?limit=200&sortBy=id&sortOrder=asc", { token: adminToken });
    assert.equal(branches.status, 200);
    const branchId = Number(branches.data.data[0].id);
    const client = await api(baseUrl, "/api/clients", {
      method: "POST",
      token: adminToken,
      body: { fullName: "Recovery Assignment Client", phone: "+254700002121", branchId },
    });
    assert.equal(client.status, 201);

    const loan = await api(baseUrl, "/api/loans", {
      method: "POST",
      token: adminToken,
      body: { clientId: Number(client.data.id), principal: 900, termWeeks: 8 },
    });
    assert.equal(loan.status, 201);
    const loanId = Number(loan.data.id);
    const checkerToken = await createHighRiskReviewerToken(baseUrl, adminToken);
    const approved = await approveLoan(baseUrl, loanId, checkerToken, { notes: "Approve recovery assignment loan" });
    assert.equal(approved.status, 200);
    const disbursed = await api(baseUrl, `/api/loans/${loanId}/disburse`, {
      method: "POST",
      token: adminToken,
      body: { notes: "Activate for recovery assignment" },
    });
    assert.equal(disbursed.status, 200);

    const database = new Database(dbFilePath);
    let officerId: number;
    let otherOfficerId: number;
    try {
      const loanRow = database.prepare("SELECT branch_id FROM loans WHERE id = ?").get(loanId) as { branch_id: number };
      const created = database.prepare(`
        INSERT INTO users (full_name, email, password_hash, role, is_active, branch_id, tenant_id, created_at)
        VALUES (?, ?, ?, 'loan_officer', 1, ?, 'default', ?)
      `).run("Recovery Officer", `recovery-${loanId}@example.com`, "unused-test-hash", loanRow.branch_id, new Date().toISOString());
      officerId = Number(created.lastInsertRowid);
      const otherCreated = database.prepare(`
        INSERT INTO users (full_name, email, password_hash, role, is_active, branch_id, tenant_id, created_at)
        VALUES (?, ?, ?, 'loan_officer', 1, ?, 'tenant-other', ?)
      `).run("Other Tenant Officer", `other-recovery-${loanId}@example.com`, "unused-test-hash", loanRow.branch_id, new Date().toISOString());
      otherOfficerId = Number(otherCreated.lastInsertRowid);
    } finally {
      database.close();
    }

    const officers = await api(baseUrl, "/api/collections/recovery-officers", { token: adminToken });
    assert.equal(officers.status, 200);
    assert.ok(officers.data.data.some((officer: { id: number }) => Number(officer.id) === officerId));
    assert.ok(!officers.data.data.some((officer: { id: number }) => Number(officer.id) === otherOfficerId));

    const crossTenantAssign = await api(baseUrl, `/api/collections/loans/${loanId}/recovery-officer`, {
      method: "PATCH",
      token: adminToken,
      body: { officerId: otherOfficerId },
    });
    assert.equal(crossTenantAssign.status, 400);

    const assign = await api(baseUrl, `/api/collections/loans/${loanId}/recovery-officer`, {
      method: "PATCH",
      token: adminToken,
      body: { officerId },
    });
    assert.equal(assign.status, 200);
    assert.equal(Number(assign.data.recoveryOfficerId), officerId);

    const databaseAfterAssign = new Database(dbFilePath, { readonly: true });
    try {
      const stored = databaseAfterAssign.prepare("SELECT recovery_officer_id FROM loans WHERE id = ?").get(loanId) as { recovery_officer_id: number | null };
      assert.equal(Number(stored.recovery_officer_id), officerId);
      const auditCount = databaseAfterAssign.prepare(`
        SELECT COUNT(*) AS total FROM audit_logs
        WHERE action = 'collections.loan.assigned' AND target_id = ?
      `).get(String(loanId)) as { total: number };
      assert.ok(Number(auditCount.total) >= 1);
    } finally {
      databaseAfterAssign.close();
    }

    const overdueSetup = new Database(dbFilePath);
    try {
      overdueSetup.prepare("UPDATE loans SET status = 'overdue' WHERE id = ? AND tenant_id = 'default'").run(loanId);
      overdueSetup.prepare(`
        UPDATE loan_installments
        SET status = 'overdue', due_date = '2020-01-01'
        WHERE loan_id = ? AND tenant_id = 'default'
      `).run(loanId);
    } finally {
      overdueSetup.close();
    }

    const officerQueue = await api(baseUrl, `/api/collections/overdue?officerId=${officerId}`, { token: adminToken });
    assert.equal(officerQueue.status, 200);
    assert.ok(officerQueue.data.data.some((row: { loan_id: number; officer_id: number; officer_name: string }) => (
      Number(row.loan_id) === loanId && Number(row.officer_id) === officerId && row.officer_name === "Recovery Officer"
    )));

    const clear = await api(baseUrl, `/api/collections/loans/${loanId}/recovery-officer`, {
      method: "PATCH",
      token: adminToken,
      body: { officerId: null },
    });
    assert.equal(clear.status, 200);
    assert.equal(clear.data.recoveryOfficerId, null);
  } finally {
    await stop();
  }
});

test("collection routes enforce role boundaries for manage vs view capabilities", async () => {
  const { baseUrl, stop } = await startServer();

  try {
    const adminToken = await loginAsAdmin(baseUrl);

    const branches = await api(baseUrl, "/api/branches?limit=200&sortBy=id&sortOrder=asc", {
      token: adminToken,
    });
    assert.equal(branches.status, 200);
    const branchId = Number(branches.data.data[0].id);

    const createFinanceUser = await api(baseUrl, "/api/users", {
      method: "POST",
      token: adminToken,
      body: {
        fullName: "Collection Finance User",
        email: "collection.finance.user@example.com",
        password: "Password@123",
        role: "finance",
      },
    });
    assert.equal(createFinanceUser.status, 201);

    const createOpsManager = await api(baseUrl, "/api/users", {
      method: "POST",
      token: adminToken,
      body: {
        fullName: "Collection Ops Manager",
        email: "collection.ops.manager@example.com",
        password: "Password@123",
        role: "operations_manager",
        branchId,
      },
    });
    assert.equal(createOpsManager.status, 201);

    const financeLogin = await api(baseUrl, "/api/auth/login", {
      method: "POST",
      body: {
        email: "collection.finance.user@example.com",
        password: "Password@123",
      },
    });
    assert.equal(financeLogin.status, 200);
    const financeToken = financeLogin.data.token;

    const financeOfficerDirectory = await api(baseUrl, "/api/collections/recovery-officers", { token: financeToken });
    assert.equal(financeOfficerDirectory.status, 403);

    const opsLogin = await api(baseUrl, "/api/auth/login", {
      method: "POST",
      body: {
        email: "collection.ops.manager@example.com",
        password: "Password@123",
      },
    });
    assert.equal(opsLogin.status, 200);
    const opsToken = opsLogin.data.token;

    const createClient = await api(baseUrl, "/api/clients", {
      method: "POST",
      token: adminToken,
      body: {
        fullName: "Collection Role Client",
        phone: "+254700002102",
        branchId,
      },
    });
    assert.equal(createClient.status, 201);

    const createLoan = await api(baseUrl, "/api/loans", {
      method: "POST",
      token: adminToken,
      body: {
        clientId: Number(createClient.data.id),
        principal: 1300,
        termWeeks: 12,
      },
    });
    assert.equal(createLoan.status, 201);
    const loanId = Number(createLoan.data.id);

    const checkerToken = await createHighRiskReviewerToken(baseUrl, adminToken);
    const approveCreatedLoan = await approveLoan(baseUrl, loanId, checkerToken, {
      notes: "Approve collection role-boundary loan",
    });
    assert.equal(approveCreatedLoan.status, 200);

    const financeCreateAction = await api(baseUrl, "/api/collections/actions", {
      method: "POST",
      token: financeToken,
      body: {
        loanId,
        actionType: "note",
        actionNote: "Finance should not manage actions",
      },
    });
    assert.equal(financeCreateAction.status, 403);

    const financeViewActions = await api(baseUrl, `/api/collections/actions?loanId=${loanId}`, {
      token: financeToken,
    });
    assert.equal(financeViewActions.status, 200);

    const opsCreateAction = await api(baseUrl, "/api/collections/actions", {
      method: "POST",
      token: opsToken,
      body: {
        loanId,
        actionType: "note",
        actionNote: "Operations manager follow-up",
      },
    });
    assert.equal(opsCreateAction.status, 201);
  } finally {
    await stop();
  }
});
