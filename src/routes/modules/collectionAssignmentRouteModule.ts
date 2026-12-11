import type { CollectionManagementRouteOptions } from "./collectionManagementRouteTypes.js";
import { assignRecoveryOfficerSchema } from "../../validators/collectionSchemas.js";
import { getCurrentTenantId } from "../../utils/tenantStore.js";

function registerCollectionAssignmentRoutes(options: CollectionManagementRouteOptions) {
  const {
    app,
    authenticate,
    authorize,
    collectionAssignRoles,
    hierarchyService,
    parseId,
    get,
    all,
    run,
    writeAuditLog,
    invalidateReportCaches,
  } = options;

  app.get(
    "/api/collections/recovery-officers",
    authenticate,
    authorize(...collectionAssignRoles),
    async (req, res, next) => {
      try {
        const scope = await hierarchyService.resolveHierarchyScope(req.user);
        const scopeCondition = hierarchyService.buildScopeCondition(scope, "u.branch_id");
        const officers = await all(
          `
            SELECT u.id, u.full_name, u.branch_id, b.name AS branch_name
            FROM users u
            LEFT JOIN branches b ON b.id = u.branch_id AND b.tenant_id = u.tenant_id
            WHERE u.tenant_id = ?
              AND LOWER(u.role) = 'loan_officer'
              AND COALESCE(u.is_active, 1) = 1
              AND u.branch_id IS NOT NULL
              ${scopeCondition.sql ? `AND (${scopeCondition.sql})` : ""}
            ORDER BY u.full_name COLLATE NOCASE, u.id
          `,
          [getCurrentTenantId(), ...scopeCondition.params],
        );
        res.status(200).json({ data: officers });
      } catch (error) {
        next(error);
      }
    },
  );

  app.patch(
    "/api/collections/loans/:loanId/recovery-officer",
    authenticate,
    authorize(...collectionAssignRoles),
    async (req, res, next) => {
      try {
        const loanId = parseId(req.params.loanId);
        if (!loanId) {
          res.status(400).json({ message: "Invalid loan id" });
          return;
        }

        const payload = assignRecoveryOfficerSchema.parse(req.body);
        const tenantId = getCurrentTenantId();
        const loan = await get(
          `
            SELECT id, branch_id, recovery_officer_id
            FROM loans
            WHERE id = ? AND tenant_id = ? AND status IN ('active', 'overdue', 'restructured')
          `,
          [loanId, tenantId],
        );
        if (!loan) {
          res.status(404).json({ message: "Open loan not found" });
          return;
        }
        if (!loan.branch_id) {
          res.status(400).json({ message: "Assign a branch before assigning recovery" });
          return;
        }

        const scope = await hierarchyService.resolveHierarchyScope(req.user);
        if (!hierarchyService.isBranchInScope(scope, loan.branch_id)) {
          res.status(403).json({ message: "Forbidden: loan is outside your scope" });
          return;
        }

        if (payload.officerId != null) {
          const officer = await get(
            `
              SELECT id, branch_id
              FROM users
              WHERE id = ?
                AND tenant_id = ?
                AND LOWER(role) = 'loan_officer'
                AND COALESCE(is_active, 1) = 1
            `,
            [payload.officerId, tenantId],
          );
          if (!officer || Number(officer.branch_id) !== Number(loan.branch_id)) {
            res.status(400).json({ message: "Select an active loan officer in the loan's branch" });
            return;
          }
        }

        const previousOfficerId = loan.recovery_officer_id == null ? null : Number(loan.recovery_officer_id);
        const nextOfficerId = payload.officerId;
        if (previousOfficerId === nextOfficerId) {
          res.status(200).json({ loanId, recoveryOfficerId: nextOfficerId });
          return;
        }

        const update = await run(
          `
            UPDATE loans
            SET recovery_officer_id = ?, updated_at = CURRENT_TIMESTAMP
            WHERE id = ? AND tenant_id = ?
              AND COALESCE(recovery_officer_id, 0) = COALESCE(?, 0)
          `,
          [nextOfficerId, loanId, tenantId, previousOfficerId],
        );
        if (Number(update?.changes || 0) !== 1) {
          res.status(409).json({ message: "Recovery assignment changed. Refresh and try again" });
          return;
        }

        await writeAuditLog({
          userId: req.user.sub,
          action: nextOfficerId == null ? "collections.loan.unassigned" : "collections.loan.assigned",
          targetType: "loan",
          targetId: loanId,
          details: JSON.stringify({
            previousRecoveryOfficerId: previousOfficerId,
            recoveryOfficerId: nextOfficerId,
            branchId: loan.branch_id,
          }),
          ipAddress: req.ip,
        });
        await invalidateReportCaches();

        res.status(200).json({ loanId, recoveryOfficerId: nextOfficerId });
      } catch (error) {
        next(error);
      }
    },
  );
}

export { registerCollectionAssignmentRoutes };
