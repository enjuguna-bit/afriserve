import type { ClientHierarchyServiceLike, RouteRegistrar } from "../types/routeDeps.js";
import type { CapitalTransactionType, CapitalTransactionStatus } from "../services/capitalTransactionService.js";
import { createCapitalTransactionService } from "../services/capitalTransactionService.js";

interface CapitalRouteContext {
  authenticate:       any;
  authorize:          (...roles: string[]) => any;
  parseId:            (id: unknown) => number | null;
  writeAuditLog:      (payload: Record<string, any>) => Promise<void> | void;
  hierarchyService:   ClientHierarchyServiceLike;
  // NOTE: generalLedgerService is NOT listed here — the capital service
  // instantiates it directly. Injecting it caused the
  // "Cannot read properties of undefined (reading 'postJournal')" crash
  // whenever the route was registered before serviceRegistry was ready.
  get:                (sql: string, params?: unknown[]) => Promise<Record<string, any> | null | undefined>;
  all:                (sql: string, params?: unknown[]) => Promise<Array<Record<string, any>>>;
  run:                (sql: string, params?: unknown[]) => Promise<any>;
  executeTransaction: (cb: (tx: any) => Promise<any>) => Promise<any>;
}

// ── RBAC role sets ─────────────────────────────────────────────────────────────

// Finance submits as well as approves (stakeholder app design, 2026-12-10).
const SUBMITTER_ROLES = ["investor", "partner", "owner", "ceo", "admin", "finance"] as const;
// Roles that may submit org-wide (no branch). Investors must name one of their branches.
const ORG_WIDE_SUBMITTER_ROLES = new Set(["owner", "ceo", "admin", "finance"]);
const APPROVER_ROLES  = ["finance", "admin"]                              as const;
const READER_ROLES    = ["investor", "partner", "owner", "ceo", "admin", "finance"] as const;

export function registerCapitalRoutes(app: RouteRegistrar, context: CapitalRouteContext) {
  const {
    authenticate, authorize, parseId, writeAuditLog,
    hierarchyService, get, all, run, executeTransaction,
  } = context;

  // capitalService instantiates its own GL service internally —
  // no generalLedgerService injection required or accepted.
  const capitalService = createCapitalTransactionService({
    get,
    all,
    run,
    executeTransaction,
    hierarchyService,
    writeAuditLog,
  });

  // ── Resolve and validate the branch of a capital submission ───────────────
  // Every requested branch must be active, in this tenant and inside the caller's
  // hierarchy scope. A malformed branchId is an error, never "org-wide".
  // Partners are locked to their assigned branch; investors must name one of their
  // branches; owner/CEO/admin/finance may submit org-wide by omitting branchId.
  async function resolveSubmissionBranch(
    user: Record<string, any>,
    scope: any,
    rawBranchId: unknown,
  ): Promise<{ branchId: number | null } | { status: number; message: string }> {
    const role = String(user?.role || "").trim().toLowerCase();
    const hasBranch = rawBranchId !== undefined && rawBranchId !== null && String(rawBranchId).trim() !== "";
    const requestedBranchId = hasBranch ? parseId(rawBranchId) : null;
    if (hasBranch && !requestedBranchId) {
      return { status: 400, message: "Invalid branchId." };
    }

    let branchId: number | null = requestedBranchId;
    if (role === "partner") {
      const partnerBranch = Number(user?.branch_id || user?.branchId || scope?.branchId || 0) || null;
      if (!partnerBranch) {
        return { status: 403, message: "Your branch assignment is missing. An administrator must restore it." };
      }
      if (requestedBranchId && requestedBranchId !== partnerBranch) {
        return { status: 403, message: "Partners may only submit for their own assigned branch." };
      }
      branchId = partnerBranch;
    } else if (!branchId && !ORG_WIDE_SUBMITTER_ROLES.has(role)) {
      return { status: 400, message: "Choose one of your branches for this transaction." };
    }

    if (branchId) {
      const branch = await hierarchyService.getBranchById(branchId, { requireActive: true });
      if (!branch) {
        return { status: 400, message: "Branch not found or inactive." };
      }
      if (!hierarchyService.isBranchInScope(scope, branchId)) {
        return { status: 403, message: "Forbidden: branchId is outside your scope." };
      }
    }
    return { branchId };
  }

  // ── GET /api/capital/cashflow-position ─────────────────────────────────────
  app.get(
    "/api/capital/cashflow-position",
    authenticate,
    authorize(...READER_ROLES),
    async (req: any, res: any, next: any) => {
      try {
        const scope    = await hierarchyService.resolveHierarchyScope(req.user);
        const rawBranchId = req.query.branchId ? parseId(req.query.branchId) : null;

        if (rawBranchId && !hierarchyService.isBranchInScope(scope, rawBranchId)) {
          res.status(403).json({ message: "Forbidden: branchId is outside your scope." });
          return;
        }

        const role     = String(req.user?.role || "").toLowerCase();
        const branchId = role === "partner"
          ? Number(req.user?.branch_id || scope?.branchId || 0) || null
          : rawBranchId;

        const position = await capitalService.getCashflowPosition(branchId);
        res.status(200).json({ branchId, ...position });
      } catch (err) { next(err); }
    },
  );

  // ── GET /api/capital/transactions ──────────────────────────────────────────
  app.get(
    "/api/capital/transactions",
    authenticate,
    authorize(...READER_ROLES),
    async (req: any, res: any, next: any) => {
      try {
        const scope  = await hierarchyService.resolveHierarchyScope(req.user);
        const role   = String(req.user?.role || "").toLowerCase();

        let branchId: number | null = req.query.branchId ? parseId(req.query.branchId) : null;
        if (role === "partner") {
          branchId = Number(req.user?.branch_id || scope?.branchId || 0) || null;
        } else if (branchId && !hierarchyService.isBranchInScope(scope, branchId)) {
          res.status(403).json({ message: "Forbidden: branchId is outside your scope." });
          return;
        }

        const limit  = Math.min(Number(req.query.limit  || 50),  200);
        const offset = Math.max(Number(req.query.offset || 0),   0);

        const result = await capitalService.listTransactions(scope, {
          branchId,
          type:   req.query.type   ? String(req.query.type)   as CapitalTransactionType   : null,
          status: req.query.status ? String(req.query.status) as CapitalTransactionStatus : null,
          limit,
          offset,
        });

        res.status(200).json({ data: result.data, paging: { total: result.total, limit, offset } });
      } catch (err) { next(err); }
    },
  );

  // ── POST /api/capital/deposits ─────────────────────────────────────────────
  app.post(
    "/api/capital/deposits",
    authenticate,
    authorize(...SUBMITTER_ROLES),
    async (req: any, res: any, next: any) => {
      try {
        const scope  = await hierarchyService.resolveHierarchyScope(req.user);
        const body   = req.body || {};
        const amount = Number(body.amount);

        if (!Number.isFinite(amount) || amount <= 0) {
          res.status(400).json({ message: "amount must be a positive number." });
          return;
        }

        const resolution = await resolveSubmissionBranch(req.user, scope, body.branchId);
        if ("status" in resolution) {
          res.status(resolution.status).json({ message: resolution.message });
          return;
        }
        const resolvedBranch = resolution.branchId;

        const tx = await capitalService.createDeposit({
          amount,
          currency:          String(body.currency || "KES").toUpperCase(),
          branchId:          resolvedBranch,
          submittedByUserId: Number(req.user.sub || req.user.id),
          submittedByRole:   String(req.user.role || ""),
          reference:         body.reference ? String(body.reference) : null,
          note:              body.note      ? String(body.note)      : null,
        });

        res.status(201).json(tx);
      } catch (err: any) {
        if (err?.status) { res.status(err.status).json({ message: err.message }); return; }
        next(err);
      }
    },
  );

  // ── POST /api/capital/withdrawals ──────────────────────────────────────────
  app.post(
    "/api/capital/withdrawals",
    authenticate,
    authorize(...SUBMITTER_ROLES),
    async (req: any, res: any, next: any) => {
      try {
        const scope  = await hierarchyService.resolveHierarchyScope(req.user);
        const body   = req.body || {};
        const amount = Number(body.amount);

        if (!Number.isFinite(amount) || amount <= 0) {
          res.status(400).json({ message: "amount must be a positive number." });
          return;
        }

        const resolution = await resolveSubmissionBranch(req.user, scope, body.branchId);
        if ("status" in resolution) {
          res.status(resolution.status).json({ message: resolution.message });
          return;
        }
        const resolvedBranch = resolution.branchId;

        const tx       = await capitalService.createWithdrawal({
          amount,
          currency:          String(body.currency || "KES").toUpperCase(),
          branchId:          resolvedBranch,
          submittedByUserId: Number(req.user.sub || req.user.id),
          submittedByRole:   String(req.user.role || ""),
          reference:         body.reference ? String(body.reference) : null,
          note:              body.note      ? String(body.note)      : null,
        });
        const cashflow = await capitalService.getCashflowPosition(resolvedBranch);

        res.status(201).json({
          transaction:            tx,
          cashflow_at_submission: cashflow,
          cashflow_warning:
            cashflow.net < amount
              ? `Net cashflow (${cashflow.net.toFixed(2)}) is below the requested withdrawal ` +
                `(${amount.toFixed(2)}). Finance approval required to override.`
              : null,
        });
      } catch (err: any) {
        if (err?.status) { res.status(err.status).json({ message: err.message }); return; }
        next(err);
      }
    },
  );

  // ── POST /api/capital/transactions/:id/approve ─────────────────────────────
  app.post(
    "/api/capital/transactions/:id/approve",
    authenticate,
    authorize(...APPROVER_ROLES),
    async (req: any, res: any, next: any) => {
      try {
        const transactionId = parseId(req.params.id);
        if (!transactionId) { res.status(400).json({ message: "Invalid transaction id." }); return; }

        const tx = await capitalService.approveTransaction({
          transactionId,
          approvedByUserId:    Number(req.user.sub || req.user.id),
          cashflowOverrideNote: req.body?.cashflowOverrideNote
            ? String(req.body.cashflowOverrideNote).trim()
            : null,
        });

        res.status(200).json(tx);
      } catch (err: any) {
        if (err?.status) { res.status(err.status).json({ message: err.message }); return; }
        next(err);
      }
    },
  );

  // ── POST /api/capital/transactions/:id/reject ──────────────────────────────
  app.post(
    "/api/capital/transactions/:id/reject",
    authenticate,
    authorize(...APPROVER_ROLES),
    async (req: any, res: any, next: any) => {
      try {
        const transactionId = parseId(req.params.id);
        if (!transactionId) { res.status(400).json({ message: "Invalid transaction id." }); return; }

        const reason = req.body?.reason ? String(req.body.reason).trim() : "";
        if (!reason) { res.status(400).json({ message: "A rejection reason is required." }); return; }

        const tx = await capitalService.rejectTransaction({
          transactionId,
          rejectedByUserId: Number(req.user.sub || req.user.id),
          reason,
        });

        res.status(200).json(tx);
      } catch (err: any) {
        if (err?.status) { res.status(err.status).json({ message: err.message }); return; }
        next(err);
      }
    },
  );
}
