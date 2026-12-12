import type { RouteRegistrar } from "../../types/routeDeps.js";
import { applyRbacPolicy } from "../../middleware/rbacPolicy.js";
import {
  getLoanApprovalLimitSettings,
  setBranchManagerApprovalLimit,
} from "../../services/loanApprovalLimitService.js";

type LoanApprovalLimitRouteOptions = {
  app: RouteRegistrar;
  authenticate: (...args: any[]) => any;
  authorize: (...roles: string[]) => (...args: any[]) => any;
  writeAuditLog: (payload: Record<string, any>) => Promise<void> | void;
  mapDomainErrorToHttpError: (error: unknown) => unknown;
};

/**
 * Tenant-wide branch manager approval limit (business decision 2026-12-12).
 *
 *   GET /api/loan-approval-limits                  admin, area manager, investor, branch manager
 *   PUT /api/loan-approval-limits/branch-manager   admin, area manager, investor
 *       { maxPrincipal: number | null }            null removes the tenant limit
 *
 * Admins and investors are never limited.
 */
function registerLoanApprovalLimitRoutes(options: LoanApprovalLimitRouteOptions) {
  const { app, authenticate, authorize, writeAuditLog, mapDomainErrorToHttpError } = options;

  app.get(
    "/api/loan-approval-limits",
    authenticate,
    ...applyRbacPolicy("loan.approval_limit.read", authorize),
    async (_req, res, next) => {
      try {
        res.status(200).json(await getLoanApprovalLimitSettings());
      } catch (error) {
        next(mapDomainErrorToHttpError(error));
      }
    },
  );

  app.put(
    "/api/loan-approval-limits/branch-manager",
    authenticate,
    ...applyRbacPolicy("loan.approval_limit.manage", authorize),
    async (req, res, next) => {
      try {
        if (!req.body || !Object.prototype.hasOwnProperty.call(req.body, "maxPrincipal")) {
          res.status(400).json({ message: "maxPrincipal is required (a positive amount, or null to remove the limit)" });
          return;
        }
        const settings = await setBranchManagerApprovalLimit({
          maxPrincipal: req.body.maxPrincipal,
          userId: Number(req.user?.sub || 0),
          ipAddress: req.ip,
          writeAuditLog,
        });
        res.status(200).json(settings);
      } catch (error) {
        next(mapDomainErrorToHttpError(error));
      }
    },
  );
}

export { registerLoanApprovalLimitRoutes };
