import type { RouteRegistrar, UserRouteDeps } from "../../types/routeDeps.js";
import { getCurrentTenantId } from "../../utils/tenantStore.js";
import { registerUserManagementRoutes } from "../modules/userManagementRouteModule.js";
import { getExplicitUserRolesForUser, getUserRolesForUser, resolveAssignedRoles, sameRoleList } from "../../services/userRoleService.js";
import { getTenantRoleDefinition } from "../../services/tenantRoleService.js";

/**
 * @param {RouteRegistrar} app
 * @param {UserRouteDeps} deps
 */
function registerUserServiceRoutes(app: RouteRegistrar, deps: UserRouteDeps) {
  const {
    run, get, all, executeTransaction, authenticate, authorize, writeAuditLog, issuePasswordResetToken,
    normalizeEmail, createHttpError, parseId, createUserSchema, updateUserProfileSchema, allocateUserRoleSchema,
    adminResetPasswordSchema,
    getAllowedRoles, getRoleCatalog, normalizeRoleInput, hierarchyService, hierarchyEventService, bcrypt,
    publishDomainEvent: publishDomainEventFromDeps,
    reportCache = null,
    logger,
  } = deps;

  const allowedRoles = getAllowedRoles();
  const roleCatalog = getRoleCatalog();
  const roleListLabel = allowedRoles.join(", ");

  function supportsBranchAssignments(role: unknown): boolean {
    const normalizedRole = String(normalizeRoleInput(role) || "").trim().toLowerCase();
    if (normalizedRole.startsWith("custom_")) return true;
    return roleCatalog[normalizedRole]?.branchAssignment !== "prohibited";
  }

  async function getAssignableBranches(branchIds: number[], role: string) {
    const branches = await hierarchyService.getBranchesByIds(branchIds, { requireActive: false });
    const byId = new Map(branches.map((branch: Record<string, any>) => [Number(branch.id), branch]));
    const issues = branchIds.flatMap((branchId) => {
      const branch = byId.get(branchId);
      if (!branch) {
        return [`Branch #${branchId} is unavailable in this tenant or does not exist`];
      }
      if (Number(branch.is_active) !== 1) {
        return [`${String(branch.name || `Branch #${branchId}`)} (#${branchId}) is inactive`];
      }
      return [];
    });
    if (issues.length > 0) {
      throw createHttpError(400, `Cannot assign branches to ${role}: ${issues.join("; ")}.`);
    }
    return branches;
  }

  function hasOwn(payload: Record<string, unknown> | null | undefined, key: string) {
    return Object.prototype.hasOwnProperty.call(payload || {}, key);
  }

  function ensureTokenVersionBump(setClauses: string[]) {
    if (!setClauses.includes("token_version = token_version + 1")) setClauses.push("token_version = token_version + 1");
  }

  function sameIdList(left: unknown[], right: unknown[]) {
    const a = hierarchyService.normalizeIds(left);
    const b = hierarchyService.normalizeIds(right);
    return a.length === b.length && a.every((value, index) => value === b[index]);
  }

  function sanitizeUserRow(user: Record<string, any> | null | undefined) {
    if (!user) return null;
    return {
      id: user.id,
      full_name: user.full_name,
      email: user.email,
      role: user.role,
      roles: Array.isArray(user.roles) ? user.roles : [],
      assigned_roles: Array.isArray(user.assigned_roles) ? user.assigned_roles : [],
      is_active: user.is_active,
      deactivated_at: user.deactivated_at || null,
      failed_login_attempts: user.failed_login_attempts,
      locked_until: user.locked_until,
      token_version: user.token_version,
      branch_id: user.branch_id || null,
      branch_name: user.branch_name || null,
      primary_region_id: user.primary_region_id || null,
      region_name: user.region_name || null,
      assigned_branch_ids: Array.isArray(user.assigned_branch_ids) ? user.assigned_branch_ids : [],
      // HQ / franchise ownership (2026-12-13).
      organization_id: user.organization_id || null,
      organization_name: user.organization_name || null,
      organization_type: user.organization_type || null,
      branch_ownership_type: user.branch_id ? (user.branch_ownership_type || "unclassified") : null,
      created_at: user.created_at,
    };
  }

  async function fetchUserById(userId: number) {
    const tenantId = getCurrentTenantId();
    const user = await get(
      `
        SELECT
          u.id, u.full_name, u.email, u.role, u.is_active, u.deactivated_at, u.failed_login_attempts, u.locked_until, u.token_version,
          u.branch_id, u.primary_region_id, u.created_at, b.name AS branch_name, r.name AS region_name,
          u.organization_id, uo.name AS organization_name, uo.org_type AS organization_type,
          COALESCE(bo.org_type, 'unclassified') AS branch_ownership_type
        FROM users u
        LEFT JOIN branches b ON b.id = u.branch_id AND b.tenant_id = u.tenant_id
        LEFT JOIN regions r ON r.id = COALESCE(u.primary_region_id, b.region_id)
        LEFT JOIN organizations uo ON uo.id = u.organization_id AND uo.tenant_id = u.tenant_id
        LEFT JOIN organizations bo ON bo.id = b.organization_id AND bo.tenant_id = b.tenant_id
        WHERE u.id = ? AND u.tenant_id = ?
      `,
      [userId, tenantId],
    );
    if (!user) return null;
    user.roles = await getUserRolesForUser({
      all,
      get,
      userId,
      primaryRole: user.role,
    });
    user.assigned_roles = await getExplicitUserRolesForUser({ all, userId, tenantId });
    const effectiveRoles = resolveAssignedRoles({
      role: user.role,
      roles: user.roles,
      fallbackRole: user.role,
    });
    user.assigned_branch_ids = effectiveRoles.some((role: string) => supportsBranchAssignments(role))
      ? await hierarchyService.getAreaManagerBranchIds(user.id)
      : [];
    return user;
  }

  async function resolveRoleAssignments({
    role,
    branchIdInput,
    branchIdsInput,
    branchCountInput,
    primaryRegionIdInput,
  }: {
    role: unknown;
    branchIdInput?: unknown;
    branchIdsInput?: unknown;
    branchCountInput?: unknown;
    primaryRegionIdInput?: unknown;
  }) {
    const normalizedRole = normalizeRoleInput(role);
    const branchId = branchIdInput == null ? null : parseId(branchIdInput);
    const branchIds = Array.isArray(branchIdsInput) ? hierarchyService.normalizeIds(branchIdsInput) : [];
    const branchCount = branchCountInput == null ? null : parseId(branchCountInput);
    let primaryRegionId = primaryRegionIdInput == null ? null : parseId(primaryRegionIdInput);
    let selectedBranch: Record<string, any> | null | undefined = null;
    const customDefinition = String(normalizedRole || "").startsWith("custom_")
      ? await getTenantRoleDefinition(normalizedRole)
      : null;
    if (String(normalizedRole || "").startsWith("custom_") && (!customDefinition || Number(customDefinition.is_active) !== 1)) {
      throw createHttpError(400, `The selected role ${String(normalizedRole)} is unavailable`);
    }
    const assignmentRole = String(customDefinition?.base_role || normalizedRole || "").trim().toLowerCase();
    const assignmentRule = customDefinition?.branch_assignment
      || roleCatalog[assignmentRole]?.branchAssignment
      || "prohibited";
    if (assignmentRule === "prohibited" && (branchIdInput != null || branchIds.length > 0)) {
      throw createHttpError(400, `The ${String(normalizedRole)} role does not support branch assignments`);
    }
    if (branchIdInput != null && !branchId) {
      throw createHttpError(400, "branchId must be a positive branch ID");
    }
    if (branchId) {
      selectedBranch = await hierarchyService.getBranchById(branchId, { requireActive: false });
      if (!selectedBranch) throw createHttpError(400, `Branch #${branchId} is unavailable in this tenant or does not exist`);
      if (Number(selectedBranch.is_active) !== 1) {
        throw createHttpError(400, `${String(selectedBranch.name || `Branch #${branchId}`)} (#${branchId}) is inactive`);
      }
    }
    if (primaryRegionId) {
      const region = await hierarchyService.getRegionById(primaryRegionId);
      if (!region || Number(region.is_active) !== 1) throw createHttpError(400, "Assigned region was not found or is inactive");
    }

    if (assignmentRule === "required_single") {
      if (branchCount) {
        throw createHttpError(400, "branchCount is only supported for area_manager, investor, and partner roles");
      }
      if (branchIds.length > 1) {
        throw createHttpError(400, "branchIds must match branchId for branch-scoped roles");
      }
      let resolvedBranch: Record<string, any> | null | undefined = selectedBranch;
      let resolvedBranchId = branchId;
      if (!resolvedBranchId && branchIds.length === 1) {
        resolvedBranchId = branchIds[0] ?? null;
        const branches = await getAssignableBranches([resolvedBranchId!], String(normalizedRole));
        resolvedBranch = branches[0];
      }
      if (!resolvedBranchId) {
        throw createHttpError(400, `Select one active branch for the ${String(normalizedRole)} role`);
      }
      if (!resolvedBranch || !resolvedBranchId) {
        throw createHttpError(400, "Assigned branch was not found or is inactive");
      }
      if (branchIds.length > 0 && (branchIds.length !== 1 || branchIds[0] !== resolvedBranchId)) {
        throw createHttpError(400, "branchIds must match branchId for branch-scoped roles");
      }
      const resolvedRegionId = Number(resolvedBranch!.region_id || 0) || null;
      if (primaryRegionId && resolvedRegionId && primaryRegionId !== resolvedRegionId) {
        throw createHttpError(400, "Assigned branch does not belong to the selected region");
      }
      return { branchId: resolvedBranchId, primaryRegionId: resolvedRegionId, areaBranchIds: [] };
    }

    if (assignmentRole === "area_manager") {
      if (branchId && branchIds.length > 0 && !branchIds.includes(branchId)) {
        throw createHttpError(400, "branchId must be included in branchIds for area_manager role");
      }
      const resolvedBranchIds = branchIds.length > 0 ? [...branchIds] : (branchId ? [branchId] : []);
      if (branchCount) {
        if (resolvedBranchIds.length > 0 && resolvedBranchIds.length !== branchCount) {
          throw createHttpError(400, "branchCount must match the number of provided branchIds");
        }
        if (resolvedBranchIds.length === 0) {
          throw createHttpError(400, "Explicit branchIds are required when branchCount is provided for area_manager role");
        }
      }
      if (resolvedBranchIds.length === 0) {
        throw createHttpError(400, "Select an area with at least one active branch for the area_manager role");
      }
      const branches = await getAssignableBranches(resolvedBranchIds, "area_manager");
      const regionIds = [...new Set(branches.map((branch: Record<string, any>) => Number(branch.region_id)).filter(Boolean))];
      if (regionIds.length !== 1) throw createHttpError(400, "Area Manager branches must belong to one region");
      if (branchCount && resolvedBranchIds.length !== branchCount) {
        throw createHttpError(400, "branchCount must match the number of resolved area manager branches");
      }
      if (primaryRegionId && primaryRegionId !== regionIds[0]) throw createHttpError(400, "Assigned region must match Area Manager branch region");
      return { branchId: null, primaryRegionId: regionIds[0] ?? null, areaBranchIds: resolvedBranchIds };
    }

    if (assignmentRule === "optional_multiple" || assignmentRule === "required_multiple") {
      if (branchId && branchIds.length > 0 && !branchIds.includes(branchId)) {
        throw createHttpError(400, `branchId must be included in branchIds for ${normalizedRole} role`);
      }
      const resolvedBranchIds = branchIds.length > 0 ? branchIds : (branchId ? [branchId] : []);
      if (branchCount) {
        if (resolvedBranchIds.length > 0 && resolvedBranchIds.length !== branchCount) {
          throw createHttpError(400, "branchCount must match the number of provided branchIds");
        }
        if (resolvedBranchIds.length === 0) {
          throw createHttpError(400, `Explicit branchIds are required when branchCount is provided for ${normalizedRole} role`);
        }
      }
      if (resolvedBranchIds.length === 0 && assignmentRule === "required_multiple") {
        throw createHttpError(400, `Select at least one active branch for the ${String(normalizedRole)} role`);
      }
      const branches = resolvedBranchIds.length > 0
        ? await getAssignableBranches(resolvedBranchIds, String(normalizedRole))
        : [];
      if (primaryRegionId) {
        const hasRegionMatch = branches.some((branch: Record<string, any>) => Number(branch.region_id) === primaryRegionId);
        if (!hasRegionMatch) throw createHttpError(400, "Assigned region must match at least one assigned branch");
      } else {
        const regionIds = [...new Set(branches.map((branch: Record<string, any>) => Number(branch.region_id)).filter(Boolean))];
        if (regionIds.length === 1) primaryRegionId = regionIds[0] ?? null;
      }
      return { branchId: null, primaryRegionId, areaBranchIds: resolvedBranchIds };
    }

    if (branchCount) {
      throw createHttpError(400, "branchCount is only supported for area_manager, investor, and partner roles");
    }
    if (branchIds.length > 0) throw createHttpError(400, `Branch assignments are not supported for the ${String(normalizedRole)} role`);
    if (branchId && primaryRegionId && selectedBranch && Number(selectedBranch.region_id) !== primaryRegionId) {
      throw createHttpError(400, "Assigned branch does not belong to the selected region");
    }
    if (!primaryRegionId && selectedBranch) primaryRegionId = Number(selectedBranch.region_id);
    return { branchId, primaryRegionId, areaBranchIds: [] };
  }

  async function countActiveAdmins() {
    const tenantId = getCurrentTenantId();
    const row = await get(
      `
        WITH assigned_roles AS (
          SELECT ur.user_id, ur.role
          FROM user_roles ur
          INNER JOIN users u ON u.id = ur.user_id
          WHERE u.tenant_id = ?
          UNION
          SELECT u.id AS user_id, u.role
          FROM users u
          WHERE u.tenant_id = ?
            AND NOT EXISTS (
              SELECT 1
              FROM user_roles ur2
              WHERE ur2.user_id = u.id
            )
        )
        SELECT COUNT(DISTINCT ar.user_id) AS total
        FROM assigned_roles ar
        INNER JOIN users u ON u.id = ar.user_id
        WHERE ar.role = 'admin'
          AND u.is_active = 1
          AND u.tenant_id = ?
      `,
      [tenantId, tenantId, tenantId],
    );
    return Number(row?.total || 0);
  }

  async function getAdminContinuityViolation({
    actingUserId,
    targetUser,
    nextRole,
    nextRoles,
    nextIsActive,
  }: {
    actingUserId: number;
    targetUser: Record<string, any>;
    nextRole: string;
    nextRoles?: unknown;
    nextIsActive: number;
  }) {
    const currentRoles = resolveAssignedRoles({
      role: targetUser.role,
      roles: targetUser.roles,
      fallbackRole: targetUser.role,
    });
    const resolvedNextRoles = resolveAssignedRoles({
      role: nextRole,
      roles: nextRoles,
      fallbackRole: nextRole || targetUser.role,
    });
    const targetIsActiveAdmin = currentRoles.includes("admin") && Number(targetUser.is_active) === 1;
    const remainsActiveAdmin = resolvedNextRoles.includes("admin") && nextIsActive === 1;
    if (targetUser.id === actingUserId && nextIsActive !== 1) return { status: 400, message: "You cannot deactivate your own account" };
    if (targetUser.id === actingUserId && currentRoles.includes("admin") && !resolvedNextRoles.includes("admin")) {
      return { status: 400, message: "You cannot remove your own admin role" };
    }
    if (targetIsActiveAdmin && !remainsActiveAdmin) {
      const activeAdminCount = await countActiveAdmins();
      if (activeAdminCount <= 1) return { status: 409, message: "Operation blocked: at least one active admin must remain" };
    }
    return null;
  }

  async function publishHierarchyEvent(payload: Record<string, unknown>) {
    if (!hierarchyEventService || typeof hierarchyEventService.publishHierarchyEvent !== "function") return;
    try {
      await hierarchyEventService.publishHierarchyEvent(payload);
    } catch (error) {
      if (logger && typeof logger.error === "function") {
        logger.error("hierarchy_event.publish_failed", {
          error,
          payload,
        });
      }
    }
  }

  async function publishDomainEvent(payload: {
    eventType: string;
    aggregateType: string;
    aggregateId: number | null | undefined;
    payload?: Record<string, unknown> | null | undefined;
    metadata?: Record<string, unknown> | null | undefined;
    occurredAt?: string | null | undefined;
  }) {
    if (typeof publishDomainEventFromDeps !== "function") {
      return;
    }
    try {
      await publishDomainEventFromDeps(payload);
    } catch (error) {
      if (logger && typeof logger.error === "function") {
        logger.error("domain_event.publish_failed", {
          error,
          payload,
        });
      }
    }
  }

  async function invalidateReportCaches() {
    if (!reportCache || !reportCache.enabled) {
      return;
    }
    try {
      await reportCache.invalidatePrefix("reports:");
    } catch (_error) {
      // Best-effort cache invalidation should not fail request writes.
    }
  }

  function parseUserIdOrRespond(req: any, res: any) {
    const userId = parseId(req.params.id);
    if (!userId) {
      res.status(400).json({ message: "Invalid user id" });
      return null;
    }
    return userId;
  }

  registerUserManagementRoutes({
    app,
    authenticate,
    authorize,
    allowedRoles,
    roleCatalog,
    roleListLabel,
    parseUserIdOrRespond,
    fetchUserById,
    sanitizeUserRow,
    resolveRoleAssignments,
    getAdminContinuityViolation,
    hasOwn,
    ensureTokenVersionBump,
    sameIdList,
    sameRoleList,
    invalidateReportCaches,
    publishHierarchyEvent,
    publishDomainEvent,
    hierarchyService,
    normalizeEmail,
    normalizeRoleInput,
    createUserSchema,
    updateUserProfileSchema,
    allocateUserRoleSchema,
    adminResetPasswordSchema,
    bcrypt,
    issuePasswordResetToken,
    get,
    all,
    run,
    executeTransaction,
    writeAuditLog,
  });
}

export {
  registerUserServiceRoutes,
};

