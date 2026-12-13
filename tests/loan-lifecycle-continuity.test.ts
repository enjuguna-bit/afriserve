import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { api, loginAsAdmin, startServer } from "./integration-helpers.js";

const isPostgresTestMode = String(
  process.env.TEST_DB_CLIENT
    || process.env.DB_CLIENT
    || "sqlite",
).toLowerCase() === "postgres";

test("customer onboarding flows through selected security, loan arrears, and idempotent repayment", { skip: isPostgresTestMode }, async () => {
  const { baseUrl, stop, dbFilePath } = await startServer({
    envOverrides: { OVERDUE_SYNC_INTERVAL_MS: "1000" },
  });

  try {
    assert.ok(dbFilePath, "Expected sqlite database path");
    const adminToken = await loginAsAdmin(baseUrl);

    const createClient = await api(baseUrl, "/api/clients", {
      method: "POST",
      token: adminToken,
      body: {
        fullName: "Lifecycle Continuity Client",
        phone: "+254700003001",
        photoUrl: "https://example.com/uploads/lifecycle-continuity-client.jpg",
        latitude: -1.286389,
        longitude: 36.817223,
        locationAccuracyMeters: 8,
        locationCapturedAt: "2026-04-26T14:00:00.000Z",
      },
    });
    assert.equal(createClient.status, 201);
    const clientId = Number(createClient.data.id);
    assert.ok(clientId > 0);

    const initialOnboarding = await api(baseUrl, `/api/clients/${clientId}/onboarding-status`, {
      token: adminToken,
    });
    assert.equal(initialOnboarding.status, 200);
    assert.equal(String(initialOnboarding.data.onboardingStatus), "registered");
    assert.equal(Boolean(initialOnboarding.data.checklist.complete), false);

    const blockedLoanCreate = await api(baseUrl, "/api/loans", {
      method: "POST",
      token: adminToken,
      skipLoanOnboardingAutomation: true,
      body: {
        clientId,
        principal: 3200,
        termWeeks: 8,
      },
    });
    assert.equal(blockedLoanCreate.status, 400);
    assert.match(String(blockedLoanCreate.data?.message || ""), /onboarding is incomplete/i);

    const addGuarantor = await api(baseUrl, `/api/clients/${clientId}/guarantors`, {
      method: "POST",
      token: adminToken,
      body: {
        fullName: "Lifecycle Guarantor",
        phone: "+254711003001",
        nationalId: "LCG-3001",
        monthlyIncome: 52000,
        guaranteeAmount: 30000,
        idDocumentUrl: "https://example.com/uploads/lifecycle-guarantor-id.jpg",
      },
    });
    assert.equal(addGuarantor.status, 201);
    const guarantorId = Number(addGuarantor.data?.guarantor?.id || 0);
    assert.ok(guarantorId > 0);

    const addCollateral = await api(baseUrl, `/api/clients/${clientId}/collaterals`, {
      method: "POST",
      token: adminToken,
      body: {
        assetType: "vehicle",
        description: "Lifecycle workflow van",
        estimatedValue: 780000,
        registrationNumber: "KCY3001",
        logbookNumber: "LC-3001",
        documentUrl: "https://example.com/uploads/lifecycle-collateral-vehicle.jpg",
      },
    });
    assert.equal(addCollateral.status, 201);
    const collateralId = Number(addCollateral.data?.collateral?.id || 0);
    assert.ok(collateralId > 0);

    const addCollateralTwo = await api(baseUrl, `/api/clients/${clientId}/collaterals`, {
      method: "POST",
      token: adminToken,
      body: {
        assetType: "equipment",
        description: "Lifecycle workflow milling machine",
        estimatedValue: 420000,
        registrationNumber: "KCY3001EQ",
        logbookNumber: "LC-3001-EQ",
        documentUrl: "https://example.com/uploads/lifecycle-collateral-equipment.jpg",
      },
    });
    assert.equal(addCollateralTwo.status, 201);
    const collateralTwoId = Number(addCollateralTwo.data?.collateral?.id || 0);
    assert.ok(collateralTwoId > 0);

    const recordFees = await api(baseUrl, `/api/clients/${clientId}/fees`, {
      method: "POST",
      token: adminToken,
      body: {
        amount: 500,
        note: "Lifecycle onboarding fees",
      },
    });
    assert.equal(recordFees.status, 200);

    const readyOnboarding = await api(baseUrl, `/api/clients/${clientId}/onboarding-status`, {
      token: adminToken,
    });
    assert.equal(readyOnboarding.status, 200);
    assert.equal(String(readyOnboarding.data.onboardingStatus), "registered");
    assert.equal(Boolean(readyOnboarding.data.checklist.complete), false);
    assert.equal(Boolean(readyOnboarding.data.readyForLoanApplication), false);
    assert.equal(String(readyOnboarding.data.nextStep), "start_kyc");

    // KYC verification needs the photo, GPS pin and ID document on file (audit item 24).
    const kycEvidence = await api(baseUrl, `/api/clients/${clientId}`, {
      method: "PATCH",
      token: adminToken,
      body: {
        photoUrl: "https://example.com/uploads/kyc-photo.jpg",
        idDocumentUrl: "https://example.com/uploads/kyc-id.jpg",
        latitude: -1.286389,
        longitude: 36.817223,
      },
    });
    assert.equal(kycEvidence.status, 200);

    const verifyKyc = await api(baseUrl, `/api/clients/${clientId}/kyc`, {
      method: "PATCH",
      token: adminToken,
      body: {
        status: "verified",
        note: "Lifecycle continuity verification",
      },
    });
    assert.equal(verifyKyc.status, 200);

    const completedOnboarding = await api(baseUrl, `/api/clients/${clientId}/onboarding-status`, {
      token: adminToken,
    });
    assert.equal(completedOnboarding.status, 200);
    assert.equal(String(completedOnboarding.data.onboardingStatus), "complete");
    assert.equal(String(completedOnboarding.data.kycStatus), "verified");

    const createLoan = await api(baseUrl, "/api/loans", {
      method: "POST",
      token: adminToken,
      skipLoanOnboardingAutomation: true,
      body: {
        clientId,
        principal: 3200,
        termWeeks: 8,
      },
    });
    assert.equal(createLoan.status, 201);
    const loanId = Number(createLoan.data.id);
    assert.ok(loanId > 0);

    const linkGuarantor = await api(baseUrl, `/api/loans/${loanId}/guarantors`, {
      method: "POST",
      token: adminToken,
      body: {
        guarantorId,
        guaranteeAmount: 30000,
      },
    });
    assert.equal(linkGuarantor.status, 201);

    for (const collateralAssetId of [collateralId, collateralTwoId]) {
      const linkCollateral = await api(baseUrl, `/api/loans/${loanId}/collaterals`, {
        method: "POST",
        token: adminToken,
        body: { collateralAssetId },
      });
      assert.equal(linkCollateral.status, 201);
    }

    const createdLoanDetail = await api(baseUrl, `/api/loans/${loanId}`, {
      token: adminToken,
    });
    assert.equal(createdLoanDetail.status, 200);
    assert.equal(String(createdLoanDetail.data.workflow.lifecycle_stage), "loan_application");
    assert.equal(Number(createdLoanDetail.data.workflow.guarantor_count || 0), 1);
    assert.equal(Number(createdLoanDetail.data.workflow.collateral_count || 0), 2);

    const linkedGuarantors = await api(baseUrl, `/api/loans/${loanId}/guarantors`, {
      token: adminToken,
    });
    assert.equal(linkedGuarantors.status, 200);
    assert.ok(Array.isArray(linkedGuarantors.data));
    assert.equal(Number(linkedGuarantors.data[0]?.guarantee_amount || 0), 30000);

    const pendingApprovalQueue = await api(baseUrl, "/api/loans/pending-approval?limit=10", {
      token: adminToken,
    });
    assert.equal(pendingApprovalQueue.status, 200);
    const queuedLoan = pendingApprovalQueue.data.data.find((row) => Number(row.loan_id) === loanId);
    assert.ok(queuedLoan, "Expected loan to appear in pending approval queue");
    assert.equal(Number(queuedLoan.approval_ready || 0), 1);
    assert.deepEqual(queuedLoan.approval_blockers || [], []);

    const suspendKyc = await api(baseUrl, `/api/clients/${clientId}/kyc`, {
      method: "PATCH",
      token: adminToken,
      body: {
        status: "suspended",
        note: "Pause approval while compliance reviews the file",
      },
    });
    assert.equal(suspendKyc.status, 200);

    const blockedApprovalQueue = await api(baseUrl, "/api/loans/pending-approval?limit=10", {
      token: adminToken,
    });
    assert.equal(blockedApprovalQueue.status, 200);
    const blockedQueuedLoan = blockedApprovalQueue.data.data.find((row) => Number(row.loan_id) === loanId);
    assert.ok(blockedQueuedLoan, "Expected loan to remain in pending approval queue while blocked");
    assert.equal(Number(blockedQueuedLoan.approval_ready || 0), 0);
    assert.ok(
      Array.isArray(blockedQueuedLoan.approval_blockers)
      && blockedQueuedLoan.approval_blockers.some((blocker) => /verify client kyc/i.test(String(blocker))),
      "Expected pending approval queue to expose the shared KYC blocker",
    );

    const blockedApproval = await api(baseUrl, `/api/loans/${loanId}/approve`, {
      method: "POST",
      token: adminToken,
      body: {
        notes: "This approval should stay blocked until KYC is re-verified",
      },
    });
    assert.equal(blockedApproval.status, 409);
    assert.match(String(blockedApproval.data?.message || ""), /not ready for approval/i);

    const restoreKyc = await api(baseUrl, `/api/clients/${clientId}/kyc`, {
      method: "PATCH",
      token: adminToken,
      body: {
        status: "verified",
        note: "Compliance hold cleared",
      },
    });
    assert.equal(restoreKyc.status, 200);

    const approval = await api(baseUrl, `/api/loans/${loanId}/approve`, {
      method: "POST",
      token: adminToken,
      body: {
        notes: "Approve lifecycle continuity loan",
      },
    });
    assert.equal(approval.status, 200);
    assert.equal(String(approval.data.status), "approved");

    const approvedStatement = await api(baseUrl, `/api/loans/${loanId}/statement`, {
      token: adminToken,
    });
    assert.equal(approvedStatement.status, 200);
    assert.equal(String(approvedStatement.data.workflow.lifecycle_stage), "approved_waiting_disbursement");
    assert.equal(Boolean(approvedStatement.data.workflow.can_disburse), true);

    const disbursement = await api(baseUrl, `/api/loans/${loanId}/disburse`, {
      method: "POST",
      token: adminToken,
      body: {
        notes: "Disburse lifecycle continuity loan",
      },
    });
    assert.equal(disbursement.status, 200);
    assert.equal(String(disbursement.data.loan.status), "active");

    const activeStatement = await api(baseUrl, `/api/loans/${loanId}/statement`, {
      token: adminToken,
    });
    assert.equal(activeStatement.status, 200);
    assert.equal(String(activeStatement.data.workflow.lifecycle_stage), "waiting_for_dues");
    assert.equal(Boolean(activeStatement.data.workflow.can_record_repayment), true);

    const db = new Database(String(dbFilePath));
    try {
      db.prepare(`
        UPDATE loan_installments
        SET due_date = datetime('now', '-5 days'),
            status = 'pending',
            amount_paid = 0,
            paid_at = NULL
        WHERE loan_id = ?
          AND installment_number = 1
      `).run(loanId);
    } finally {
      db.close();
    }

    // The overdue sync runs on a 1s interval; poll instead of a fixed sleep so a
    // slow CI tick does not fail the test. Assertions below are unchanged.
    for (let attempt = 0; attempt < 40; attempt += 1) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      const probeDb = new Database(String(dbFilePath), { readonly: true });
      try {
        const probe = probeDb.prepare("SELECT status FROM loans WHERE id = ?").get(loanId) as Record<string, unknown> | undefined;
        if (String(probe?.status) === "overdue") break;
      } finally {
        probeDb.close();
      }
    }
    const overdueDb = new Database(String(dbFilePath), { readonly: true });
    try {
      const overdueLoan = overdueDb.prepare(
        "SELECT status FROM loans WHERE id = ? AND tenant_id = 'default'",
      ).get(loanId) as Record<string, unknown> | undefined;
      const overdueInstallment = overdueDb.prepare(
        "SELECT status FROM loan_installments WHERE loan_id = ? AND installment_number = 1",
      ).get(loanId) as Record<string, unknown> | undefined;
      assert.equal(String(overdueLoan?.status), "overdue");
      assert.equal(String(overdueInstallment?.status), "overdue");
    } finally {
      overdueDb.close();
    }

    const arrearsListBeforeSchedule = await api(baseUrl, "/api/loans?limit=20&sortBy=id&sortOrder=desc", {
      token: adminToken,
    });
    assert.equal(arrearsListBeforeSchedule.status, 200);
    const listedLoanBeforeSchedule = arrearsListBeforeSchedule.data.data.find((row) => Number(row.id) === loanId);
    assert.ok(listedLoanBeforeSchedule, "Expected loan to appear in portfolio list before schedule lookup");
    assert.equal(String(listedLoanBeforeSchedule.workflow_stage), "overdue");

    const arrearsSchedule = await api(baseUrl, `/api/loans/${loanId}/schedule`, {
      token: adminToken,
    });
    assert.equal(arrearsSchedule.status, 200);
    assert.ok(Number(arrearsSchedule.data.workflow.installment_summary.overdue_installments || 0) >= 1);
    assert.equal(String(arrearsSchedule.data.workflow.lifecycle_stage), "overdue");

    const arrearsList = await api(baseUrl, "/api/loans?limit=20&sortBy=id&sortOrder=desc", {
      token: adminToken,
    });
    assert.equal(arrearsList.status, 200);
    const listedLoan = arrearsList.data.data.find((row) => Number(row.id) === loanId);
    assert.ok(listedLoan, "Expected loan to appear in portfolio list");
    assert.equal(String(listedLoan.workflow_stage), "overdue");

    const idempotencyKey = `lifecycle-repayment-${loanId}`;
    const repayment = await api(baseUrl, `/api/loans/${loanId}/repayments`, {
      method: "POST",
      token: adminToken,
      body: {
        amount: 50,
        note: "Partial repayment while in arrears",
        clientIdempotencyKey: idempotencyKey,
      },
    });
    assert.equal(repayment.status, 201);
    const repaymentId = Number(repayment.data?.repayment?.id || 0);
    assert.ok(repaymentId > 0);
    assert.equal(String(repayment.data?.loan?.status), "overdue");

    const repaymentReplay = await api(baseUrl, `/api/loans/${loanId}/repayments`, {
      method: "POST",
      token: adminToken,
      body: {
        amount: 50,
        note: "Partial repayment while in arrears",
        clientIdempotencyKey: idempotencyKey,
      },
    });
    assert.equal(repaymentReplay.status, 201);
    assert.equal(Number(repaymentReplay.data?.repayment?.id || 0), repaymentId);

    const repaymentHistory = await api(baseUrl, `/api/loans/${loanId}/repayments`, {
      token: adminToken,
    });
    assert.equal(repaymentHistory.status, 200);
    assert.equal(
      repaymentHistory.data.filter((row) => Number(row.id) === repaymentId).length,
      1,
    );

    const loanJournals = await api(baseUrl, `/api/loans/${loanId}/gl-journals`, {
      token: adminToken,
    });
    assert.equal(loanJournals.status, 200);
    const repaymentJournal = loanJournals.data.journals.find(
      (row) => Number(row.reference_id) === repaymentId && row.reference_type === "loan_repayment",
    );
    assert.ok(repaymentJournal, "Expected a ledger journal for the repayment");
    assert.equal(Number(repaymentJournal.total_debit), Number(repaymentJournal.total_credit));

    const finalDb = new Database(String(dbFilePath), { readonly: true });
    try {
      const finalLoan = finalDb.prepare(
        "SELECT status, balance, repaid_total FROM loans WHERE id = ? AND tenant_id = 'default'",
      ).get(loanId) as Record<string, unknown> | undefined;
      const finalInstallment = finalDb.prepare(
        "SELECT status, amount_paid FROM loan_installments WHERE loan_id = ? AND installment_number = 1",
      ).get(loanId) as Record<string, unknown> | undefined;
      const repaymentCount = finalDb.prepare(
        "SELECT COUNT(*) AS total FROM repayments WHERE loan_id = ? AND tenant_id = 'default'",
      ).get(loanId) as Record<string, unknown> | undefined;

      assert.equal(String(finalLoan?.status), "overdue");
      assert.equal(Number(finalLoan?.repaid_total || 0), 50);
      assert.equal(String(finalInstallment?.status), "overdue");
      assert.equal(Number(finalInstallment?.amount_paid || 0), 50);
      assert.equal(Number(repaymentCount?.total || 0), 1);
    } finally {
      finalDb.close();
    }

    const arrearsCurePayment = await api(baseUrl, `/api/loans/${loanId}/repayments`, {
      method: "POST",
      token: adminToken,
      body: {
        amount: 1000,
        note: "Clear the overdue installment and restore the loan to current",
        clientIdempotencyKey: `lifecycle-arrears-cure-${loanId}`,
      },
    });
    assert.equal(arrearsCurePayment.status, 201);
    assert.equal(String(arrearsCurePayment.data?.loan?.status), "active");

    const recoveredSchedule = await api(baseUrl, `/api/loans/${loanId}/schedule`, {
      token: adminToken,
    });
    assert.equal(recoveredSchedule.status, 200);
    assert.equal(Number(recoveredSchedule.data.workflow.installment_summary.overdue_installments || 0), 0);
    assert.equal(String(recoveredSchedule.data.workflow.lifecycle_stage), "waiting_for_dues");

    const recoveredDb = new Database(String(dbFilePath), { readonly: true });
    try {
      const recoveredLoan = recoveredDb.prepare(
        "SELECT status FROM loans WHERE id = ? AND tenant_id = 'default'",
      ).get(loanId) as Record<string, unknown> | undefined;
      const recoveredInstallment = recoveredDb.prepare(
        "SELECT status FROM loan_installments WHERE loan_id = ? AND installment_number = 1",
      ).get(loanId) as Record<string, unknown> | undefined;
      assert.equal(String(recoveredLoan?.status), "active");
      assert.equal(String(recoveredInstallment?.status), "paid");
    } finally {
      recoveredDb.close();
    }
  } finally {
    await stop();
  }
});
