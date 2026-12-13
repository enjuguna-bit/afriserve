/**
 * Repayment reversals (audit 2026-12-12).
 *
 * Business decisions (user, 2026-12-12):
 *   - Reversals are requested and approved by the finance role, with maker-checker:
 *     the approver must differ from the requester, and neither may be the user who
 *     recorded the repayment ("nobody reverses their own entry"). There is no
 *     admin override.
 *   - A repayment can be reversed only while its posting date is in an open
 *     period (no EOD/EOM/EOY lock). The compensating journal posts today, so
 *     today must be open too.
 *   - If the reversal leaves a closed loan owing money, the loan is reopened
 *     (active, or overdue when an instalment is past due); restructured loans
 *     stay restructured.
 *
 * Integrity rules (technical, so the books stay exact):
 *   - Compensating entries only: the repayment row is never changed or deleted.
 *     A repayment_reversals row records the reversal, a mirror GL journal is
 *     posted, and reports exclude repayments that have a reversal row.
 *   - Last-in-first-out: only the most recent unreversed repayment on a loan can
 *     be reversed. Repayments are allocated to the schedule in order, so undoing
 *     the latest one restores the schedule exactly; reversing an older one first
 *     would leave later repayments' stored interest/principal split wrong.
 *   - Written-off loans cannot have repayments reversed (the write-off already
 *     settled the receivable). An overpayment credit must still be unused.
 */
import { Decimal } from "decimal.js";
import { prisma, sqlTimestamp, type PrismaTransactionClient } from "../db/prismaClient.js";
import {
  DomainConflictError,
  DomainValidationError,
  ForbiddenActionError,
  ForbiddenScopeError,
  LoanNotFoundError,
  LoanStateConflictError,
  ResourceNotFoundError,
} from "../domain/errors.js";
import { getCurrentTenantId } from "../utils/tenantStore.js";
import { getSafeErrorType } from "../utils/logRedaction.js";
import type { HierarchyServiceLike } from "../types/serviceContracts.js";
import type { LoggerLike } from "../types/runtime.js";
import { createApprovalWorkflowService } from "./approvalWorkflowService.js";

const REQUEST_TYPE = "repayment_reversal";
const REVERSIBLE_LOAN_STATUSES = new Set(["active", "overdue", "restructured", "closed"]);
const MIN_REASON_LENGTH = 5;

type ReversalUser = { sub?: number | null; role?: string | null } | undefined;

interface RepaymentReversalServiceDeps {
  hierarchyService: HierarchyServiceLike;
  writeAuditLog: (payload: {
    userId?: number | null;
    action: string;
    targetType?: string | null;
    targetId?: number | null;
    details?: string | null;
    ipAddress?: string | null;
    transactionClient?: PrismaTransactionClient;
  }) => Promise<void> | void;
  invalidateReportCaches: () => Promise<void>;
  logger?: LoggerLike | null;
  generalLedgerService: {
    ACCOUNT_CODES: Record<string, string>;
    postJournal: (options: {
      tx?: PrismaTransactionClient;
      referenceType: string;
      referenceId: number | null | undefined;
      loanId: number | null | undefined;
      clientId: number | null | undefined;
      branchId: number | null | undefined;
      description: string;
      note: string | null | undefined;
      postedByUserId: number | null | undefined;
      lines: Array<{ accountCode: string; side: "debit" | "credit"; amount: number; memo?: string | null | undefined }>;
    }) => Promise<number>;
    findActivePeriodLock: (
      db: { $queryRaw: <T>(query: TemplateStringsArray, ...values: unknown[]) => Promise<T> },
      postingDateOnly: string,
    ) => Promise<{ id: number; lock_type: string } | null>;
  };
}

function money(value: Decimal.Value | null | undefined): Decimal {
  return new Decimal(value ?? 0).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
}

function toDateOnly(value: unknown): string {
  const parsed = value instanceof Date ? value : new Date(String(value || ""));
  if (Number.isNaN(parsed.getTime())) {
    throw new DomainValidationError("Repayment has an invalid posting date");
  }
  return parsed.toISOString().slice(0, 10);
}

function createRepaymentReversalService(deps: RepaymentReversalServiceDeps) {
  const { hierarchyService, writeAuditLog, invalidateReportCaches, generalLedgerService, logger = null } = deps;
  const approvalWorkflow = createApprovalWorkflowService({ checkerRoles: ["finance"] });

  function requireUserId(user: ReversalUser): number {
    const userId = Number(user?.sub || 0);
    if (!Number.isInteger(userId) || userId <= 0) {
      throw new ForbiddenActionError("An authenticated user is required");
    }
    return userId;
  }

  /**
   * Checks every rule that makes a repayment reversible. Runs at request time
   * and again inside the approval transaction, because state can change between.
   */
  async function loadReversibleRepayment(
    db: PrismaTransactionClient | typeof prisma,
    repaymentId: number,
    user: ReversalUser,
  ) {
    const repayment = await db.repayments.findFirst({ where: { id: repaymentId } });
    if (!repayment) {
      throw new ResourceNotFoundError("Repayment not found");
    }
    const loan = await db.loans.findFirst({ where: { id: repayment.loan_id } });
    if (!loan) {
      throw new LoanNotFoundError();
    }
    const scope = await hierarchyService.resolveHierarchyScope(user);
    if (!hierarchyService.isBranchInScope(scope, loan.branch_id)) {
      throw new ForbiddenScopeError("Forbidden: repayment is outside your scope");
    }

    const existingReversal = await db.repayment_reversals.findFirst({
      where: { repayment_id: repaymentId },
      select: { id: true },
    });
    if (existingReversal) {
      throw new DomainConflictError("Repayment has already been reversed");
    }

    const loanStatus = String(loan.status || "").toLowerCase();
    if (!REVERSIBLE_LOAN_STATUSES.has(loanStatus)) {
      throw new LoanStateConflictError(
        `Repayments on a ${loanStatus || "unknown"} loan cannot be reversed`,
        { currentStatus: loan.status, action: "repayment_reversal" },
      );
    }

    // Last-in-first-out: the latest unreversed repayment on the loan only.
    const latestUnreversed = await db.repayments.findFirst({
      where: { loan_id: loan.id, reversal: { is: null } },
      orderBy: [{ paid_at: "desc" }, { id: "desc" }],
      select: { id: true },
    });
    if (Number(latestUnreversed?.id || 0) !== repaymentId) {
      throw new DomainConflictError(
        "Only the most recent repayment on a loan can be reversed. Reverse later repayments first.",
      );
    }

    // Open periods only: the repayment's own posting date must not be closed.
    const postingDate = toDateOnly(repayment.paid_at);
    const lock = await generalLedgerService.findActivePeriodLock(db as any, postingDate);
    if (lock) {
      throw new DomainConflictError(
        `Repayment posted on ${postingDate} is in a closed period (${String(lock.lock_type || "period").toUpperCase()}); it can no longer be reversed`,
      );
    }

    const overpayment = money(repayment.overpayment_amount);
    if (overpayment.greaterThan(0)) {
      const credit = await db.loan_overpayment_credits.findFirst({
        where: { repayment_id: repaymentId },
        select: { id: true, status: true },
      });
      if (credit && String(credit.status || "").toLowerCase() !== "open") {
        throw new DomainConflictError("The overpayment credit from this repayment has already been used");
      }
    }

    return { repayment, loan };
  }

  async function requestReversal({
    repaymentId,
    reason,
    user,
    ipAddress,
  }: {
    repaymentId: number;
    reason: string;
    user: ReversalUser;
    ipAddress?: string | null;
  }) {
    const requesterId = requireUserId(user);
    const trimmedReason = String(reason || "").trim();
    if (trimmedReason.length < MIN_REASON_LENGTH) {
      throw new DomainValidationError(`A reason of at least ${MIN_REASON_LENGTH} characters is required`);
    }

    const { repayment, loan } = await loadReversibleRepayment(prisma, repaymentId, user);
    if (Number(repayment.recorded_by_user_id || 0) === requesterId) {
      throw new ForbiddenActionError("Maker-Checker violation: you cannot reverse a repayment you recorded");
    }

    const requestId = await approvalWorkflow.createPendingRequest({
      requestType: REQUEST_TYPE,
      targetType: "repayment",
      targetId: repaymentId,
      loanId: loan.id,
      branchId: loan.branch_id,
      requestedByUserId: requesterId,
      requestPayload: {
        repaymentId,
        amount: Number(repayment.amount),
        appliedAmount: Number(repayment.applied_amount),
        reason: trimmedReason,
      },
      requestNote: trimmedReason,
    });

    await writeAuditLog({
      userId: requesterId,
      action: "repayment.reversal.requested",
      targetType: "repayment",
      targetId: repaymentId,
      details: JSON.stringify({ requestId, loanId: loan.id, amount: Number(repayment.amount), reason: trimmedReason }),
      ipAddress: ipAddress || null,
    });

    return { requestId, status: "pending", repaymentId, loanId: loan.id };
  }

  async function listReversalRequests({ status, user }: { status?: string; user: ReversalUser }) {
    const normalizedStatus = String(status || "pending").trim().toLowerCase();
    const allowed = new Set(["pending", "approved", "rejected", "expired", "cancelled", "all"]);
    if (!allowed.has(normalizedStatus)) {
      throw new DomainValidationError("status must be pending, approved, rejected, expired, cancelled or all");
    }
    const scope = await hierarchyService.resolveHierarchyScope(user);
    const rows = await prisma.approval_requests.findMany({
      where: {
        request_type: REQUEST_TYPE,
        ...(normalizedStatus === "all" ? {} : { status: normalizedStatus }),
      },
      orderBy: { id: "desc" },
      take: 200,
    });
    const visible = rows.filter((row: any) => hierarchyService.isBranchInScope(scope, row.branch_id));
    const repaymentIds = visible.map((row: any) => Number(row.target_id)).filter((id: number) => id > 0);
    const repayments = repaymentIds.length > 0
      ? await prisma.repayments.findMany({
        where: { id: { in: repaymentIds } },
        select: { id: true, loan_id: true, amount: true, paid_at: true, recorded_by_user_id: true },
      })
      : [];
    const byId = new Map(repayments.map((row: any) => [Number(row.id), row]));
    return visible.map((row: any) => {
      const repayment: any = byId.get(Number(row.target_id));
      return {
        id: row.id,
        status: row.status,
        repayment_id: row.target_id,
        loan_id: row.loan_id,
        branch_id: row.branch_id,
        amount: repayment ? Number(repayment.amount) : null,
        repayment_paid_at: repayment?.paid_at ?? null,
        repayment_recorded_by_user_id: repayment?.recorded_by_user_id ?? null,
        reason: row.request_note,
        requested_by_user_id: row.requested_by_user_id,
        requested_at: row.requested_at,
        checker_user_id: row.checker_user_id,
        review_note: row.review_note,
        reviewed_at: row.reviewed_at,
        expires_at: row.expires_at,
      };
    });
  }

  async function approveReversal({
    requestId,
    note,
    user,
    ipAddress,
  }: {
    requestId: number;
    note?: string | null;
    user: ReversalUser;
    ipAddress?: string | null;
  }) {
    const checkerId = requireUserId(user);
    const reviewNote = String(note || "").trim() || null;

    const result = await prisma.$transaction(async (tx: PrismaTransactionClient) => {
      const request = await tx.approval_requests.findFirst({
        where: { id: requestId, request_type: REQUEST_TYPE },
      });
      if (!request) {
        throw new ResourceNotFoundError("Reversal request not found");
      }
      if (String(request.status || "") !== "pending") {
        throw new DomainConflictError(`Reversal request is ${request.status}, not pending`);
      }
      if (Number(request.requested_by_user_id) === checkerId) {
        throw new ForbiddenActionError("Maker-Checker violation: you cannot approve a reversal you requested");
      }

      const repaymentId = Number(request.target_id);
      const { repayment, loan } = await loadReversibleRepayment(tx, repaymentId, user);
      if (Number(repayment.recorded_by_user_id || 0) === checkerId) {
        throw new ForbiddenActionError("Maker-Checker violation: you cannot reverse a repayment you recorded");
      }

      const reviewedAt = new Date().toISOString();
      const claimed = await tx.approval_requests.updateMany({
        where: {
          id: requestId,
          status: "pending",
          OR: [{ expires_at: null }, { expires_at: { gt: reviewedAt } }],
        },
        data: {
          status: "approved",
          checker_user_id: checkerId,
          review_note: reviewNote,
          reviewed_at: reviewedAt,
          approved_at: reviewedAt,
          executed_at: reviewedAt,
          updated_at: reviewedAt,
        },
      });
      if (Number(claimed.count || 0) !== 1) {
        throw new DomainConflictError("Reversal request could not be approved. It may have expired or been reviewed already");
      }

      const tenantId = getCurrentTenantId();
      const amount = money(repayment.amount);
      const applied = money(repayment.applied_amount);
      const penalty = money(repayment.penalty_amount);
      const overpayment = money(repayment.overpayment_amount);
      const scheduled = Decimal.max(0, applied.minus(penalty)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      const statusBefore = String(loan.status || "");

      // 1. Loan balance back up by the applied amount (conditional, tenant-scoped).
      if (applied.greaterThan(0)) {
        const appliedNumber = applied.toNumber();
        const updated = await tx.$executeRaw`
          UPDATE loans
          SET balance = ROUND(balance + ${appliedNumber}, 2),
              repaid_total = ROUND(repaid_total - ${appliedNumber}, 2)
          WHERE id = ${loan.id}
            AND tenant_id = ${tenantId}
            AND status IN ('active', 'overdue', 'restructured', 'closed')
            AND ROUND(repaid_total, 2) >= ${appliedNumber}
        `;
        if (Number(updated || 0) !== 1) {
          throw new LoanStateConflictError("Loan changed while reversing the repayment. Refresh and retry.");
        }
      }

      // 2. Undo the schedule allocation, newest instalment first (inverse of in-order allocation).
      const installments = await tx.loan_installments.findMany({
        where: { loan_id: loan.id },
        select: { id: true, installment_number: true, amount_due: true, amount_paid: true, due_date: true, paid_at: true, penalty_amount_accrued: true },
        orderBy: { installment_number: "asc" },
      });
      const paidAfter = new Map<number, Decimal>(installments.map((row: any) => [Number(row.id), money(row.amount_paid)]));
      let remaining = scheduled;
      for (const row of [...installments].reverse()) {
        if (remaining.lte(0)) break;
        const paid = paidAfter.get(Number(row.id)) ?? money(0);
        if (paid.lte(0)) continue;
        const take = Decimal.min(paid, remaining).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        paidAfter.set(Number(row.id), paid.minus(take).toDecimalPlaces(2, Decimal.ROUND_HALF_UP));
        remaining = remaining.minus(take).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
      }
      // Any remainder had been absorbed beyond the schedule at payment time (see
      // repaymentService FIX #12); the loan balance above already accounts for it.

      // 3. Restore the penalty portion to the earliest instalment left unpaid (else the last).
      let penaltyTargetId: number | null = null;
      if (penalty.greaterThan(0) && installments.length > 0) {
        const firstUnpaid = installments.find((row: any) => (paidAfter.get(Number(row.id)) ?? money(0)).lessThan(money(row.amount_due)));
        const target = firstUnpaid ?? installments[installments.length - 1];
        penaltyTargetId = target ? Number(target.id) : null;
      }

      const nowMs = Date.now();
      let anyOverdue = false;
      for (const row of installments) {
        const id = Number(row.id);
        const due = money(row.amount_due);
        const paid = Decimal.min(due, paidAfter.get(id) ?? money(0)).toDecimalPlaces(2, Decimal.ROUND_HALF_UP);
        const isPaid = paid.greaterThanOrEqualTo(due);
        const dueMs = new Date(String(row.due_date || "")).getTime();
        const overdue = !isPaid && Number.isFinite(dueMs) && dueMs < nowMs;
        if (overdue) anyOverdue = true;
        await tx.loan_installments.update({
          where: { id },
          data: {
            amount_paid: paid.toNumber(),
            status: isPaid ? "paid" : (overdue ? "overdue" : "pending"),
            paid_at: isPaid ? (row.paid_at || reviewedAt) : null,
            ...(penaltyTargetId === id
              ? { penalty_amount_accrued: money(row.penalty_amount_accrued).plus(penalty).toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toNumber() }
              : {}),
          },
        });
      }

      // 4. Loan status: reopen a closed loan that owes money again.
      const refreshedLoan = await tx.loans.findFirst({ where: { id: loan.id } });
      if (!refreshedLoan) throw new LoanNotFoundError();
      const owes = money(refreshedLoan.balance).greaterThan(0);
      let statusAfter = String(refreshedLoan.status || "");
      if (owes) {
        if (statusBefore === "restructured") statusAfter = "restructured";
        else statusAfter = anyOverdue ? "overdue" : "active";
      }
      if (statusAfter !== String(refreshedLoan.status || "")) {
        await tx.loans.updateMany({ where: { id: loan.id }, data: { status: statusAfter } });
      }

      // 5. Void an unused overpayment credit.
      if (overpayment.greaterThan(0)) {
        await tx.$executeRaw`
          UPDATE loan_overpayment_credits
          SET status = 'reversed', updated_at = ${sqlTimestamp(reviewedAt)}
          WHERE repayment_id = ${repaymentId}
            AND tenant_id = ${tenantId}
            AND status = 'open'
        `;
      }

      // 6. Compensating record and operational transaction rows.
      const reversal = await tx.repayment_reversals.create({
        data: {
          repayment_id: repaymentId,
          loan_id: loan.id,
          approval_request_id: requestId,
          amount: amount.toNumber(),
          applied_amount: applied.toNumber(),
          penalty_amount: penalty.toNumber(),
          interest_amount: money(repayment.interest_amount).toNumber(),
          principal_amount: money(repayment.principal_amount).toNumber(),
          overpayment_amount: overpayment.toNumber(),
          reason: String(request.request_note || "").trim() || "Repayment reversal",
          requested_by_user_id: Number(request.requested_by_user_id),
          approved_by_user_id: checkerId,
          journal_id: null,
          loan_status_before: statusBefore,
          loan_status_after: statusAfter,
          reversed_at: reviewedAt,
          created_at: reviewedAt,
        },
      });
      if (applied.greaterThan(0)) {
        await tx.transactions.create({
          data: {
            loan_id: loan.id,
            client_id: loan.client_id,
            branch_id: loan.branch_id,
            tx_type: "repayment_reversal",
            amount: applied.toNumber(),
            note: `Reversal of repayment ${repaymentId}`,
            occurred_at: reviewedAt,
          },
        });
      }

      // 7. Mirror GL journal posted today (refused with 409 if today is closed).
      const lines: Array<{ accountCode: string; side: "debit" | "credit"; amount: number; memo?: string }> = [];
      if (applied.greaterThan(0)) {
        lines.push({ accountCode: generalLedgerService.ACCOUNT_CODES.LOAN_RECEIVABLE ?? "", side: "debit", amount: applied.toNumber(), memo: "Restore loan receivable" });
      }
      if (overpayment.greaterThan(0)) {
        lines.push({ accountCode: generalLedgerService.ACCOUNT_CODES.SUSPENSE_FUNDS ?? "", side: "debit", amount: overpayment.toNumber(), memo: "Void borrower advance credit" });
      }
      lines.push({ accountCode: generalLedgerService.ACCOUNT_CODES.CASH ?? "", side: "credit", amount: amount.toNumber(), memo: "Reverse cash received" });
      const journalId = await generalLedgerService.postJournal({
        tx,
        referenceType: "loan_repayment_reversal",
        referenceId: Number(reversal.id),
        loanId: loan.id,
        clientId: loan.client_id,
        branchId: loan.branch_id,
        description: `Reversal of repayment ${repaymentId}`,
        note: reversal.reason,
        postedByUserId: checkerId,
        lines,
      });
      await tx.repayment_reversals.updateMany({ where: { id: reversal.id }, data: { journal_id: journalId } });

      await writeAuditLog({
        userId: checkerId,
        action: "repayment.reversal.approved",
        targetType: "repayment",
        targetId: repaymentId,
        details: JSON.stringify({
          requestId,
          reversalId: reversal.id,
          loanId: loan.id,
          journalId,
          amount: amount.toNumber(),
          appliedAmount: applied.toNumber(),
          loanStatusBefore: statusBefore,
          loanStatusAfter: statusAfter,
          requestedByUserId: Number(request.requested_by_user_id),
        }),
        ipAddress: ipAddress || null,
        transactionClient: tx,
      });

      return {
        reversalId: Number(reversal.id),
        journalId,
        repaymentId,
        loanId: loan.id,
        loanStatusBefore: statusBefore,
        loanStatusAfter: statusAfter,
        loan: await tx.loans.findFirst({ where: { id: loan.id } }),
      };
    }, { maxWait: 10000, timeout: 20000 });

    try {
      await invalidateReportCaches();
    } catch (error) {
      logger?.warn?.("repayment.reversal.report_cache_invalidation_failed", {
        repaymentId: result.repaymentId,
        errorType: getSafeErrorType(error),
      });
    }
    return result;
  }

  async function rejectReversal({
    requestId,
    note,
    user,
    ipAddress,
  }: {
    requestId: number;
    note?: string | null;
    user: ReversalUser;
    ipAddress?: string | null;
  }) {
    const checkerId = requireUserId(user);
    const request = await prisma.approval_requests.findFirst({ where: { id: requestId, request_type: REQUEST_TYPE } });
    if (!request) {
      throw new ResourceNotFoundError("Reversal request not found");
    }
    const scope = await hierarchyService.resolveHierarchyScope(user);
    if (!hierarchyService.isBranchInScope(scope, request.branch_id)) {
      throw new ForbiddenScopeError("Forbidden: reversal request is outside your scope");
    }
    if (Number(request.requested_by_user_id) === checkerId) {
      throw new ForbiddenActionError("Maker-Checker violation: you cannot review a reversal you requested");
    }
    await approvalWorkflow.rejectPendingRequest({
      requestId,
      checkerUserId: checkerId,
      checkerRole: "finance",
      reviewNote: String(note || "").trim() || null,
    });
    await writeAuditLog({
      userId: checkerId,
      action: "repayment.reversal.rejected",
      targetType: "repayment",
      targetId: Number(request.target_id),
      details: JSON.stringify({ requestId, note: String(note || "").trim() || null }),
      ipAddress: ipAddress || null,
    });
    return { requestId, status: "rejected" };
  }

  return {
    requestReversal,
    listReversalRequests,
    approveReversal,
    rejectReversal,
  };
}

export { createRepaymentReversalService };
