import type { RouteRegistrar } from "../../types/routeDeps.js";
import { applyRbacPolicy } from "../../middleware/rbacPolicy.js";
import type { createRepaymentReversalService } from "../../services/repaymentReversalService.js";

type RepaymentReversalRouteOptions = {
  app: RouteRegistrar;
  authenticate: (...args: any[]) => any;
  authorize: (...roles: string[]) => (...args: any[]) => any;
  parseId: (value: unknown) => number | null;
  repaymentReversalService: ReturnType<typeof createRepaymentReversalService>;
  mapDomainErrorToHttpError: (error: unknown) => unknown;
};

/**
 * Finance maker-checker repayment reversals (business decision 2026-12-12).
 *
 *   POST /api/repayments/:id/reversal-requests   { reason }  → 201 pending request
 *   GET  /api/repayment-reversals?status=pending              → list
 *   POST /api/repayment-reversals/:id/approve     { note? }   → executes the reversal
 *   POST /api/repayment-reversals/:id/reject      { note? }
 */
function registerRepaymentReversalRoutes(options: RepaymentReversalRouteOptions) {
  const { app, authenticate, authorize, parseId, repaymentReversalService, mapDomainErrorToHttpError } = options;

  app.post(
    "/api/repayments/:id/reversal-requests",
    authenticate,
    ...applyRbacPolicy("repayment.reversal.request", authorize),
    async (req, res, next) => {
      try {
        const repaymentId = parseId(req.params.id);
        if (!repaymentId) {
          res.status(400).json({ message: "Invalid repayment id" });
          return;
        }
        const result = await repaymentReversalService.requestReversal({
          repaymentId,
          reason: typeof req.body?.reason === "string" ? req.body.reason : "",
          user: req.user,
          ipAddress: req.ip,
        });
        res.status(201).json(result);
      } catch (error) {
        next(mapDomainErrorToHttpError(error));
      }
    },
  );

  app.get(
    "/api/repayment-reversals",
    authenticate,
    ...applyRbacPolicy("repayment.reversal.review", authorize),
    async (req, res, next) => {
      try {
        const data = await repaymentReversalService.listReversalRequests({
          status: typeof req.query.status === "string" ? req.query.status : undefined,
          user: req.user,
        });
        res.status(200).json({ data });
      } catch (error) {
        next(mapDomainErrorToHttpError(error));
      }
    },
  );

  for (const decision of ["approve", "reject"] as const) {
    app.post(
      `/api/repayment-reversals/:id/${decision}`,
      authenticate,
      ...applyRbacPolicy("repayment.reversal.review", authorize),
      async (req, res, next) => {
        try {
          const requestId = parseId(req.params.id);
          if (!requestId) {
            res.status(400).json({ message: "Invalid reversal request id" });
            return;
          }
          const args = {
            requestId,
            note: typeof req.body?.note === "string" ? req.body.note : null,
            user: req.user,
            ipAddress: req.ip,
          };
          const result = decision === "approve"
            ? await repaymentReversalService.approveReversal(args)
            : await repaymentReversalService.rejectReversal(args);
          res.status(200).json(result);
        } catch (error) {
          next(mapDomainErrorToHttpError(error));
        }
      },
    );
  }
}

export { registerRepaymentReversalRoutes };
