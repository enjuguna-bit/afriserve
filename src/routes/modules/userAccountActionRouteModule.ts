import type { UserManagementRouteOptions } from "./userManagementRouteTypes.js";
import { getCurrentTenantId } from "../../utils/tenantStore.js";
const bcryptRounds = Math.max(10, Math.min(16, parseInt(String(process.env.BCRYPT_ROUNDS || "12"), 10) || 12));
import { requirePermission } from "../../middleware/permissions.js";
import { getPermissionCatalog, getRolePermissionMatrix, SUPPORTED_PERMISSION_CODES } from "../../services/permissionService.js";
import { invalidateCachedAuthSessionUser } from "../../services/authSessionCache.js";
import { applyRbacPolicy } from "../../middleware/rbacPolicy.js";
import { replaceUserRoles, resolveAssignedRoles, resolvePrimaryRole } from "../../services/userRoleService.js";
import { getBranchAssignmentRule, getRoleCatalog, normalizeRoleInput } from "../../config/roles.js";
import { ensureTenantRoleCatalog, getTenantRoleDefinition, listTenantRoleDefinitions } from "../../services/tenantRoleService.js";

function registerUserAccountActionRoutes(options: UserManagementRouteOptions) {
  const {
    app,
    authenticate,
    authorize,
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
  } = options;
  const manageUsersPermission = requirePermission("user.manage");
  const manageUserPermissionsPolicy = applyRbacPolicy("users.permission.manage", authorize);

  async function publishUserDomainEvent(
    eventType: string,
    aggregateId: number | null | undefined,
    actorUserId: number | null | undefined,
    payload: Record<string, unknown>,
  ) {
    await publishDomainEvent({
      eventType,
      aggregateType: "user",
      aggregateId,
      payload,
      metadata: {
        actorUserId: Number.isFinite(Number(actorUserId)) ? Number(actorUserId) : null,
      },
      occurredAt: new Date().toISOString(),
    });
  }

  function supportsBranchAssignments(role: unknown): boolean {
    if (String(role || "").trim().toLowerCase().startsWith("custom_")) return true;
    const assignmentRule = getBranchAssignmentRule(role);
    return assignmentRule === "optional_multiple" || assignmentRule === "required_multiple";
  }

  async function validateRequestedRoles(roles: string[], res: any): Promise<boolean> {
    for (const role of roles) {
      if (!role.startsWith("custom_")) continue;
      const definition = await getTenantRoleDefinition(role);
      if (!definition || Number(definition.is_active) !== 1) {
        res.status(400).json({ message: `Role ${role} is unavailable or inactive` });
        return false;
      }
    }
    return true;
  }

  function resolveRequestedRoleList(role: unknown, roles: unknown, fallbackRole?: unknown): string[] {
    if (Array.isArray(roles) && roles.length > 0) return resolveAssignedRoles({ roles });
    return resolveAssignedRoles({ role: role ?? fallbackRole });
  }

  async function resolveStoredPrimaryRole(roles: string[], preferredRole?: unknown, fallbackRole?: unknown): Promise<string | null> {
    const scopedRoles: string[] = [];
    const scopeByRole = new Map<string, string>();
    for (const role of roles) {
      if (!role.startsWith("custom_")) {
        scopedRoles.push(role);
        continue;
      }
      const definition = await getTenantRoleDefinition(role);
      if (!definition || Number(definition.is_active) !== 1) continue;
      const baseRole = String(definition.base_role || "").trim().toLowerCase();
      if (baseRole) {
        scopedRoles.push(baseRole);
        scopeByRole.set(role, baseRole);
      }
    }
    const preferredKey = String(preferredRole || "").trim().toLowerCase();
    const fallbackKey = String(fallbackRole || "").trim().toLowerCase();
    const mappedPreferred = scopeByRole.get(preferredKey) || preferredKey;
    const mappedFallback = scopeByRole.get(fallbackKey) || fallbackKey;
    return resolvePrimaryRole({
      roles: scopedRoles,
      preferredRole: scopedRoles.includes(mappedPreferred) ? mappedPreferred : undefined,
      fallbackRole: scopedRoles.includes(mappedFallback) ? mappedFallback : undefined,
    });
  }

  function shouldPersistPrimaryRoleLink(roles: string[], primaryRole: string): boolean {
    return roles.includes(primaryRole);
  }

  function parseRolePermissionList(input: unknown): string[] | null {
    if (!Array.isArray(input)) return null;
    const values = [...new Set(input.map((value) => String(value || "").trim()).filter(Boolean))];
    if (values.some((permission) => !SUPPORTED_PERMISSION_CODES.includes(permission as any))) return null;
    return values.sort((left, right) => left.localeCompare(right));
  }

  function createCustomRoleKey(name: string): string {
    const slug = name.normalize("NFKD").replace(/[\u0300-\u036f]/g, "")
      .toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 72);
    return slug ? `custom_${slug}` : "";
  }

  async function invalidateRoleUserSessions(roleKey: string) {
    const users = await all(
      `
        SELECT DISTINCT u.id
        FROM users u
        LEFT JOIN user_roles ur ON ur.user_id = u.id AND ur.role = ?
        WHERE u.tenant_id = ? AND (LOWER(TRIM(u.role)) = ? OR ur.user_id IS NOT NULL)
      `,
      [roleKey, getCurrentTenantId(), roleKey],
    );
    for (const user of users) await invalidateCachedAuthSessionUser(Number(user.id));
    hierarchyService.invalidateHierarchyCaches();
    await invalidateReportCaches();
  }

  async function lockActiveBranchAssignments(branchIds: number[]) {
    for (const branchId of [...new Set(branchIds.filter((id) => Number.isInteger(id) && id > 0))]) {
      const lock = await run(
        "UPDATE branches SET updated_at = updated_at WHERE id = ? AND tenant_id = ? AND is_active = 1",
        [branchId, getCurrentTenantId()],
      );
      if (Number(lock.changes || 0) !== 1) {
        const error = new Error(`Branch #${branchId} is no longer active in this tenant`);
        (error as Error & { status?: number }).status = 409;
        throw error;
      }
    }
  }

  async function replaceBranchAssignmentLinks(userId: number, branchIds: number[]) {
    // HQ / franchise separation (2026-12-13): a user linked to an organization
    // (investor / partner) can only be assigned branches that organization owns.
    if (branchIds.length > 0) {
      const link = await get("SELECT organization_id FROM users WHERE id = ? AND tenant_id = ?", [userId, getCurrentTenantId()]);
      const organizationId = Number(link?.organization_id || 0) || null;
      if (organizationId) {
        const outside = await all(
          `SELECT id, name FROM branches WHERE tenant_id = ? AND id IN (${branchIds.map(() => "?").join(", ")})
             AND (organization_id IS NULL OR organization_id <> ?)`,
          [getCurrentTenantId(), ...branchIds, organizationId],
        );
        if (outside.length > 0) {
          const error = new Error(`These branches belong to another organization: ${outside.map((row: any) => row.name).join(", ")}`);
          (error as Error & { status?: number }).status = 409;
          throw error;
        }
      }
    }
    await run("DELETE FROM area_manager_branch_assignments WHERE user_id = ?", [userId]);
    for (const branchId of branchIds) {
      const inserted = await run(
        `
          INSERT INTO area_manager_branch_assignments (user_id, branch_id, created_at)
          SELECT ?, ?, ?
          WHERE EXISTS (
            SELECT 1 FROM users u
            INNER JOIN branches b ON b.id = ? AND b.tenant_id = u.tenant_id
            WHERE u.id = ? AND u.tenant_id = ? AND b.is_active = 1
          )
        `,
        [userId, branchId, new Date().toISOString(), branchId, userId, getCurrentTenantId()],
      );
      if (Number(inserted.changes || 0) !== 1) {
        const error = new Error(`Branch #${branchId} is no longer active in this tenant`);
        (error as Error & { status?: number }).status = 409;
        throw error;
      }
    }
  }

  function resolveAssignmentScopeLevel(role: unknown, branchId: unknown, assignedBranchIds: unknown[] = []): "hq" | "region" | "branch" {
    const normalizedRole = String(role || "").trim().toLowerCase();
    if (normalizedRole === "area_manager") {
      return "region";
    }
    if (Number.isInteger(Number(branchId)) && Number(branchId) > 0) {
      return "branch";
    }
    if (supportsBranchAssignments(normalizedRole) && Array.isArray(assignedBranchIds) && assignedBranchIds.length > 0) {
      return "branch";
    }
    return "hq";
  }

  function resolveEventBranchId(branchId: unknown, assignedBranchIds: unknown[] = []): number | null {
    if (Number.isInteger(Number(branchId)) && Number(branchId) > 0) {
      return Number(branchId);
    }
    const fallbackBranchId = Array.isArray(assignedBranchIds) ? Number(assignedBranchIds[0]) : NaN;
    return Number.isInteger(fallbackBranchId) && fallbackBranchId > 0 ? fallbackBranchId : null;
  }

  function previousUserValues(user: Record<string, any>, changedFields: Record<string, unknown>) {
    const values: Record<string, unknown> = {
      fullName: user.full_name,
      email: user.email,
      isActive: Number(user.is_active) === 1,
      branchId: user.branch_id || null,
      primaryRegionId: user.primary_region_id || null,
      assignedBranchIds: user.assigned_branch_ids || [],
    };
    return Object.fromEntries(Object.keys(changedFields).map((key) => [key, values[key]]));
  }

  function parsePermissionId(input: unknown): string | null {
    const rawValue = typeof input === "string" ? input : String(input || "");
    const decoded = decodeURIComponent(rawValue).trim();
    if (!decoded) {
      return null;
    }
    if (!SUPPORTED_PERMISSION_CODES.includes(decoded as any)) {
      return null;
    }
    return decoded;
  }

  app.post("/api/users", authenticate, ...applyRbacPolicy("users.create", authorize), async (req, res, next) => {
    try {
      const payload = createUserSchema.parse(req.body);
      const requestedRoles = resolveRequestedRoleList(payload.role, payload.roles);
      if (!(await validateRequestedRoles(requestedRoles, res))) return;
      const primaryRole = await resolveStoredPrimaryRole(requestedRoles, payload.role);
      if (!primaryRole) {
        res.status(400).json({ message: "At least one valid role is required" });
        return;
      }

      const normalizedEmail = normalizeEmail(payload.email);
      const existingUser = await get("SELECT id FROM users WHERE LOWER(email) = ? AND tenant_id = ?", [normalizedEmail, getCurrentTenantId()]);
      if (existingUser) { res.status(409).json({ message: "A user with this email already exists" }); return; }

      let assignments: Awaited<ReturnType<typeof resolveRoleAssignments>>;
      try {
        assignments = await resolveRoleAssignments({
          role: primaryRole,
          branchIdInput: payload.branchId,
          branchIdsInput: payload.branchIds,
          branchCountInput: payload.branchCount,
          primaryRegionIdInput: payload.primaryRegionId,
        });
      } catch (error) {
        try {
          const requestedBranchIds = [
            ...(Number.isInteger(Number(payload.branchId)) && Number(payload.branchId) > 0 ? [Number(payload.branchId)] : []),
            ...(Array.isArray(payload.branchIds) ? payload.branchIds.map(Number).filter((id: number) => Number.isInteger(id) && id > 0) : []),
          ];
          await writeAuditLog({
            userId: req.user.sub,
            action: "user.branch_assignment.rejected",
            targetType: "user",
            details: JSON.stringify({
              email: normalizeEmail(payload.email),
              role: primaryRole,
              requestedBranchIds: [...new Set(requestedBranchIds)],
              reason: error instanceof Error ? error.message : "Branch assignment rejected",
            }),
            ipAddress: req.ip,
          });
        } catch (_auditError) {
          // Preserve the validation error if a failed-operation audit write fails.
        }
        throw error;
      }
      const passwordHash = await bcrypt.hash(payload.password, bcryptRounds);
      let insert: { lastID?: number } = {};
      let assignedRoles: string[] = [];
      await executeTransaction(async () => {
        const assignmentIds = [...new Set([
          ...assignments.areaBranchIds,
          ...(assignments.branchId ? [assignments.branchId] : []),
        ])];
        await lockActiveBranchAssignments(assignmentIds);

        insert = await run(
          `
            INSERT INTO users (tenant_id, full_name, email, password_hash, role, branch_id, primary_region_id, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, datetime('now'))
          `,
          [getCurrentTenantId(), payload.fullName, normalizedEmail, passwordHash, primaryRole, assignments.branchId, assignments.primaryRegionId],
        );
        assignedRoles = await replaceUserRoles({
          run,
          userId: Number(insert.lastID),
          roles: requestedRoles,
          primaryRole: shouldPersistPrimaryRoleLink(requestedRoles, primaryRole) ? primaryRole : undefined,
        });
        if (supportsBranchAssignments(primaryRole)) {
          await replaceBranchAssignmentLinks(Number(insert.lastID), assignments.areaBranchIds);
        }

        await writeAuditLog({
          userId: req.user.sub,
          action: "user.created",
          targetType: "user",
          targetId: insert.lastID,
          details: JSON.stringify({
            email: payload.email,
            role: primaryRole,
            roles: assignedRoles,
            branchId: assignments.branchId,
            primaryRegionId: assignments.primaryRegionId,
            branchIds: assignments.areaBranchIds,
            branchCount: payload.branchCount || null,
          }),
          ipAddress: req.ip,
        });
      });
      hierarchyService.invalidateHierarchyCaches({ userId: Number(insert.lastID) });
      await publishHierarchyEvent({
        eventType: "hierarchy.user.assigned",
        scopeLevel: resolveAssignmentScopeLevel(primaryRole, assignments.branchId, assignments.areaBranchIds),
        regionId: assignments.primaryRegionId,
        branchId: resolveEventBranchId(assignments.branchId, assignments.areaBranchIds),
        actorUserId: req.user.sub,
        details: { targetUserId: Number(insert.lastID), role: primaryRole, roles: assignedRoles, branchIds: assignments.areaBranchIds },
      });
      await publishUserDomainEvent("user.created", Number(insert.lastID), req.user.sub, {
        email: normalizedEmail,
        role: primaryRole,
        roles: assignedRoles,
        branchId: assignments.branchId,
        primaryRegionId: assignments.primaryRegionId,
        assignedBranchIds: assignments.areaBranchIds,
      });

      const createdUser = await fetchUserById(Number(insert.lastID));
      res.status(201).json(sanitizeUserRow(createdUser));
    } catch (error) { next(error); }
  });

  app.patch("/api/users/:id/profile", authenticate, ...applyRbacPolicy("users.profile.update", authorize), async (req, res, next) => {
    try {
      const userId = parseUserIdOrRespond(req, res);
      if (!userId) return;

      const payload = updateUserProfileSchema.parse(req.body);
      const user = await fetchUserById(userId);
      if (!user) { res.status(404).json({ message: "User not found" }); return; }

      const nextRole = user.role;
      const nextIsActive = typeof payload.isActive === "boolean" ? (payload.isActive ? 1 : 0) : Number(user.is_active);
      const continuityViolation = await getAdminContinuityViolation({
        actingUserId: req.user.sub,
        targetUser: user,
        nextRole,
        nextRoles: user.roles,
        nextIsActive,
      });
      if (continuityViolation) { res.status(continuityViolation.status).json({ message: continuityViolation.message }); return; }

      const setClauses: string[] = [];
      const queryParams: unknown[] = [];
      const changedFields: Record<string, unknown> = {};

      if (typeof payload.fullName === "string" && payload.fullName !== user.full_name) {
        setClauses.push("full_name = ?");
        queryParams.push(payload.fullName);
        changedFields.fullName = payload.fullName;
      }

      if (typeof payload.email === "string") {
        const normalized = normalizeEmail(payload.email);
        if (normalized !== user.email) {
          const existingEmail = await get("SELECT id FROM users WHERE LOWER(email) = ? AND id != ? AND tenant_id = ?", [normalized, userId, getCurrentTenantId()]);
          if (existingEmail) { res.status(409).json({ message: "A user with this email already exists" }); return; }
          setClauses.push("email = ?");
          queryParams.push(normalized);
          changedFields.email = normalized;
        }
      }

      if (typeof payload.isActive === "boolean") {
        const activeValue = payload.isActive ? 1 : 0;
        if (activeValue !== Number(user.is_active)) {
          changedFields.isActive = payload.isActive;
          if (activeValue === 1) {
            setClauses.push("is_active = 1", "deactivated_at = NULL");
          } else {
            setClauses.push(
              "is_active = 0",
              "deactivated_at = datetime('now')",
              "failed_login_attempts = 0",
              "locked_until = NULL",
              "token_version = token_version + 1",
            );
          }
        }
      }

      const assignmentTouched = hasOwn(payload, "branchId")
        || hasOwn(payload, "branchIds")
        || hasOwn(payload, "branchCount")
        || hasOwn(payload, "primaryRegionId");
      let nextAreaBranchIds = user.assigned_branch_ids || [];
      let nextBranchId = user.branch_id || null;
      let areaAssignmentsChanged = false;
      if (assignmentTouched) {
        const shouldReuseExistingAreaBranchIds = !hasOwn(payload, "branchIds") && !hasOwn(payload, "branchCount");
        const assignment = await resolveRoleAssignments({
          role: user.role,
          branchIdInput: hasOwn(payload, "branchId") ? payload.branchId : user.branch_id,
          branchIdsInput: hasOwn(payload, "branchIds")
            ? payload.branchIds
            : (shouldReuseExistingAreaBranchIds ? user.assigned_branch_ids : undefined),
          branchCountInput: hasOwn(payload, "branchCount") ? payload.branchCount : undefined,
          primaryRegionIdInput: hasOwn(payload, "primaryRegionId") ? payload.primaryRegionId : user.primary_region_id,
        });
        nextBranchId = assignment.branchId || null;
        const nextRegionId = assignment.primaryRegionId || null;
        nextAreaBranchIds = assignment.areaBranchIds;

        if (nextBranchId !== (user.branch_id || null)) {
          setClauses.push("branch_id = ?");
          queryParams.push(nextBranchId);
          changedFields.branchId = nextBranchId;
          ensureTokenVersionBump(setClauses);
        }
        if (nextRegionId !== (user.primary_region_id || null)) {
          setClauses.push("primary_region_id = ?");
          queryParams.push(nextRegionId);
          changedFields.primaryRegionId = nextRegionId;
          ensureTokenVersionBump(setClauses);
        }
        if (supportsBranchAssignments(user.role)) {
          areaAssignmentsChanged = !sameIdList(user.assigned_branch_ids || [], nextAreaBranchIds);
          if (areaAssignmentsChanged) {
            changedFields.assignedBranchIds = nextAreaBranchIds;
            ensureTokenVersionBump(setClauses);
          }
        }
      }

      if (setClauses.length === 0 && !areaAssignmentsChanged) {
        res.status(200).json({ message: "No profile changes were applied", user: sanitizeUserRow(user) });
        return;
      }

      await executeTransaction(async () => {
        if (assignmentTouched) {
          await lockActiveBranchAssignments([
            ...nextAreaBranchIds,
            ...(nextBranchId ? [Number(nextBranchId)] : []),
          ]);
        }
        if (setClauses.length > 0) {
          await run(
            `
              UPDATE users
              SET ${setClauses.join(", ")}
              WHERE id = ? AND tenant_id = ?
            `,
            [...queryParams, userId, getCurrentTenantId()],
          );
        }
        if (supportsBranchAssignments(user.role) && areaAssignmentsChanged) {
          await replaceBranchAssignmentLinks(userId, nextAreaBranchIds);
        }
        await writeAuditLog({
          userId: req.user.sub,
          action: "user.profile.updated",
          targetType: "user",
          targetId: userId,
          details: JSON.stringify({ ...changedFields, previousValues: previousUserValues(user, changedFields) }),
          ipAddress: req.ip,
        });
      });
      if (setClauses.length > 0) await invalidateCachedAuthSessionUser(userId);

      hierarchyService.invalidateHierarchyCaches({ userId });
      if (assignmentTouched) {
        const eventBranchId = hasOwn(changedFields, "branchId")
          ? changedFields.branchId
          : user.branch_id || null;
        const eventAssignedBranchIds = areaAssignmentsChanged ? nextAreaBranchIds : (user.assigned_branch_ids || []);
        await publishHierarchyEvent({
          eventType: "hierarchy.user.assigned",
          scopeLevel: resolveAssignmentScopeLevel(user.role, eventBranchId, eventAssignedBranchIds),
          regionId: changedFields.primaryRegionId ?? user.primary_region_id ?? null,
          branchId: resolveEventBranchId(eventBranchId, eventAssignedBranchIds),
          actorUserId: req.user.sub,
          details: { targetUserId: userId, role: user.role, changedFields },
        });
      }
      await publishUserDomainEvent("user.profile.updated", userId, req.user.sub, {
        changedFields,
      });
      if (hasOwn(changedFields, "fullName") || hasOwn(changedFields, "email")) {
        await invalidateReportCaches();
      }

      const updated = await fetchUserById(userId);
      res.status(200).json({ message: "User profile updated", user: sanitizeUserRow(updated) });
    } catch (error) { next(error); }
  });

  app.put("/api/users/:id", authenticate, ...applyRbacPolicy("users.profile.update", authorize), async (req, res, next) => {
    try {
      const userId = parseUserIdOrRespond(req, res);
      if (!userId) return;

      const payload = updateUserProfileSchema.parse(req.body);
      const user = await fetchUserById(userId);
      if (!user) { res.status(404).json({ message: "User not found" }); return; }

      const nextRole = user.role;
      const nextIsActive = typeof payload.isActive === "boolean" ? (payload.isActive ? 1 : 0) : Number(user.is_active);
      const continuityViolation = await getAdminContinuityViolation({
        actingUserId: req.user.sub,
        targetUser: user,
        nextRole,
        nextRoles: user.roles,
        nextIsActive,
      });
      if (continuityViolation) { res.status(continuityViolation.status).json({ message: continuityViolation.message }); return; }

      const setClauses: string[] = [];
      const queryParams: unknown[] = [];
      const changedFields: Record<string, unknown> = {};

      if (typeof payload.fullName === "string" && payload.fullName !== user.full_name) {
        setClauses.push("full_name = ?");
        queryParams.push(payload.fullName);
        changedFields.fullName = payload.fullName;
      }

      if (typeof payload.email === "string") {
        const normalized = normalizeEmail(payload.email);
        if (normalized !== user.email) {
          const existingEmail = await get("SELECT id FROM users WHERE LOWER(email) = ? AND id != ? AND tenant_id = ?", [normalized, userId, getCurrentTenantId()]);
          if (existingEmail) { res.status(409).json({ message: "A user with this email already exists" }); return; }
          setClauses.push("email = ?");
          queryParams.push(normalized);
          changedFields.email = normalized;
        }
      }

      if (typeof payload.isActive === "boolean") {
        const activeValue = payload.isActive ? 1 : 0;
        if (activeValue !== Number(user.is_active)) {
          changedFields.isActive = payload.isActive;
          if (activeValue === 1) {
            setClauses.push("is_active = 1", "deactivated_at = NULL");
          } else {
            setClauses.push(
              "is_active = 0",
              "deactivated_at = datetime('now')",
              "failed_login_attempts = 0",
              "locked_until = NULL",
              "token_version = token_version + 1",
            );
          }
        }
      }

      const assignmentTouched = hasOwn(payload, "branchId")
        || hasOwn(payload, "branchIds")
        || hasOwn(payload, "branchCount")
        || hasOwn(payload, "primaryRegionId");
      let nextAreaBranchIds = user.assigned_branch_ids || [];
      let nextBranchId = user.branch_id || null;
      let areaAssignmentsChanged = false;
      if (assignmentTouched) {
        const shouldReuseExistingAreaBranchIds = !hasOwn(payload, "branchIds") && !hasOwn(payload, "branchCount");
        const assignment = await resolveRoleAssignments({
          role: user.role,
          branchIdInput: hasOwn(payload, "branchId") ? payload.branchId : user.branch_id,
          branchIdsInput: hasOwn(payload, "branchIds")
            ? payload.branchIds
            : (shouldReuseExistingAreaBranchIds ? user.assigned_branch_ids : undefined),
          branchCountInput: hasOwn(payload, "branchCount") ? payload.branchCount : undefined,
          primaryRegionIdInput: hasOwn(payload, "primaryRegionId") ? payload.primaryRegionId : user.primary_region_id,
        });
        nextBranchId = assignment.branchId || null;
        const nextRegionId = assignment.primaryRegionId || null;
        nextAreaBranchIds = assignment.areaBranchIds;

        if (nextBranchId !== (user.branch_id || null)) {
          setClauses.push("branch_id = ?");
          queryParams.push(nextBranchId);
          changedFields.branchId = nextBranchId;
          ensureTokenVersionBump(setClauses);
        }
        if (nextRegionId !== (user.primary_region_id || null)) {
          setClauses.push("primary_region_id = ?");
          queryParams.push(nextRegionId);
          changedFields.primaryRegionId = nextRegionId;
          ensureTokenVersionBump(setClauses);
        }
        if (supportsBranchAssignments(user.role)) {
          areaAssignmentsChanged = !sameIdList(user.assigned_branch_ids || [], nextAreaBranchIds);
          if (areaAssignmentsChanged) {
            changedFields.assignedBranchIds = nextAreaBranchIds;
            ensureTokenVersionBump(setClauses);
          }
        }
      }

      if (setClauses.length === 0 && !areaAssignmentsChanged) {
        res.status(200).json({ message: "No profile changes were applied", user: sanitizeUserRow(user) });
        return;
      }

      await executeTransaction(async () => {
        if (assignmentTouched) {
          await lockActiveBranchAssignments([
            ...nextAreaBranchIds,
            ...(nextBranchId ? [Number(nextBranchId)] : []),
          ]);
        }
        if (setClauses.length > 0) {
          await run(
            `
              UPDATE users
              SET ${setClauses.join(", ")}
              WHERE id = ? AND tenant_id = ?
            `,
            [...queryParams, userId, getCurrentTenantId()],
          );
        }
        if (supportsBranchAssignments(user.role) && areaAssignmentsChanged) {
          await replaceBranchAssignmentLinks(userId, nextAreaBranchIds);
        }
        await writeAuditLog({
          userId: req.user.sub,
          action: "user.profile.updated",
          targetType: "user",
          targetId: userId,
          details: JSON.stringify({ ...changedFields, previousValues: previousUserValues(user, changedFields) }),
          ipAddress: req.ip,
        });
      });
      if (setClauses.length > 0) await invalidateCachedAuthSessionUser(userId);

      hierarchyService.invalidateHierarchyCaches({ userId });
      if (assignmentTouched) {
        const eventBranchId = hasOwn(changedFields, "branchId")
          ? changedFields.branchId
          : user.branch_id || null;
        const eventAssignedBranchIds = areaAssignmentsChanged ? nextAreaBranchIds : (user.assigned_branch_ids || []);
        await publishHierarchyEvent({
          eventType: "hierarchy.user.assigned",
          scopeLevel: resolveAssignmentScopeLevel(user.role, eventBranchId, eventAssignedBranchIds),
          regionId: changedFields.primaryRegionId ?? user.primary_region_id ?? null,
          branchId: resolveEventBranchId(eventBranchId, eventAssignedBranchIds),
          actorUserId: req.user.sub,
          details: { targetUserId: userId, role: user.role, changedFields },
        });
      }
      await publishUserDomainEvent("user.profile.updated", userId, req.user.sub, {
        changedFields,
      });
      if (hasOwn(changedFields, "fullName") || hasOwn(changedFields, "email")) {
        await invalidateReportCaches();
      }

      const updated = await fetchUserById(userId);
      res.status(200).json({ message: "User profile updated", user: sanitizeUserRow(updated) });
    } catch (error) { next(error); }
  });

  app.patch("/api/users/:id/role", authenticate, ...applyRbacPolicy("users.role.assign", authorize), async (req, res, next) => {
    try {
      const userId = parseUserIdOrRespond(req, res);
      if (!userId) return;

      const payload = allocateUserRoleSchema.parse(req.body);
      const user = await fetchUserById(userId);
      if (!user) { res.status(404).json({ message: "User not found" }); return; }
      const currentRoles = resolveAssignedRoles({
        role: user.role,
        roles: user.roles,
      });
      const requestedRoles = resolveRequestedRoleList(payload.role, payload.roles, user.role);
      if (!(await validateRequestedRoles(requestedRoles, res))) return;
      const nextPrimaryRole = await resolveStoredPrimaryRole(requestedRoles, payload.role, user.role);
      if (!nextPrimaryRole) {
        res.status(400).json({ message: "At least one valid role is required" });
        return;
      }

      const continuityViolation = await getAdminContinuityViolation({
        actingUserId: req.user.sub,
        targetUser: user,
        nextRole: nextPrimaryRole,
        nextRoles: requestedRoles,
        nextIsActive: Number(user.is_active),
      });
      if (continuityViolation) { res.status(continuityViolation.status).json({ message: continuityViolation.message }); return; }

      const assignment = await resolveRoleAssignments({
        role: nextPrimaryRole,
        branchIdInput: hasOwn(payload, "branchId")
          ? payload.branchId
          : (supportsBranchAssignments(nextPrimaryRole) ? null : user.branch_id),
        branchIdsInput: hasOwn(payload, "branchIds")
          ? payload.branchIds
          : ((!hasOwn(payload, "branchCount") && supportsBranchAssignments(nextPrimaryRole)) ? user.assigned_branch_ids : undefined),
        branchCountInput: hasOwn(payload, "branchCount") ? payload.branchCount : undefined,
        primaryRegionIdInput: hasOwn(payload, "primaryRegionId") ? payload.primaryRegionId : user.primary_region_id,
      });
      const unchanged =
        nextPrimaryRole === user.role &&
        sameRoleList(currentRoles, requestedRoles) &&
        (assignment.branchId || null) === (user.branch_id || null) &&
        (assignment.primaryRegionId || null) === (user.primary_region_id || null) &&
        sameIdList(user.assigned_branch_ids || [], assignment.areaBranchIds);
      if (unchanged) {
        res.status(200).json({ message: "User already has this role and hierarchy assignment", user: sanitizeUserRow(user) });
        return;
      }

      let updatedRoles: string[] = [];
      await executeTransaction(async () => {
        await lockActiveBranchAssignments([
          ...assignment.areaBranchIds,
          ...(assignment.branchId ? [assignment.branchId] : []),
        ]);
        await run(
          `
            UPDATE users
            SET role = ?, branch_id = ?, primary_region_id = ?, token_version = token_version + 1
            WHERE id = ? AND tenant_id = ?
          `,
          [nextPrimaryRole, assignment.branchId, assignment.primaryRegionId, userId, getCurrentTenantId()],
        );
        updatedRoles = await replaceUserRoles({
          run,
          userId,
          roles: requestedRoles,
          primaryRole: shouldPersistPrimaryRoleLink(requestedRoles, nextPrimaryRole) ? nextPrimaryRole : undefined,
        });
        await replaceBranchAssignmentLinks(
          userId,
          supportsBranchAssignments(nextPrimaryRole) ? assignment.areaBranchIds : [],
        );
        await writeAuditLog({
          userId: req.user.sub,
          action: "user.role.allocated",
          targetType: "user",
          targetId: userId,
          details: JSON.stringify({
            previousRole: user.role,
            previousRoles: currentRoles,
            newRole: nextPrimaryRole,
            newRoles: updatedRoles,
            branchId: assignment.branchId,
            primaryRegionId: assignment.primaryRegionId,
            assignedBranchIds: assignment.areaBranchIds,
          }),
          ipAddress: req.ip,
        });
      });
      await invalidateCachedAuthSessionUser(userId);

      hierarchyService.invalidateHierarchyCaches({ userId });
      await publishHierarchyEvent({
        eventType: "hierarchy.user.assigned",
        scopeLevel: resolveAssignmentScopeLevel(nextPrimaryRole, assignment.branchId, assignment.areaBranchIds),
        regionId: assignment.primaryRegionId,
        branchId: resolveEventBranchId(assignment.branchId, assignment.areaBranchIds),
        actorUserId: req.user.sub,
        details: {
          targetUserId: userId,
          previousRole: user.role,
          previousRoles: currentRoles,
          newRole: nextPrimaryRole,
          newRoles: updatedRoles,
          assignedBranchIds: assignment.areaBranchIds,
        },
      });
      await publishUserDomainEvent("user.role.updated", userId, req.user.sub, {
        previousRole: user.role,
        previousRoles: currentRoles,
        newRole: nextPrimaryRole,
        newRoles: updatedRoles,
        branchId: assignment.branchId,
        primaryRegionId: assignment.primaryRegionId,
        assignedBranchIds: assignment.areaBranchIds,
      });

      const updated = await fetchUserById(userId);
      res.status(200).json({ message: "User role updated", user: sanitizeUserRow(updated) });
    } catch (error) { next(error); }
  });

  app.post("/api/users/:id/roles", authenticate, ...applyRbacPolicy("users.role.assign", authorize), async (req, res, next) => {
    try {
      const userId = parseUserIdOrRespond(req, res);
      if (!userId) return;

      const payload = allocateUserRoleSchema.parse(req.body);
      const user = await fetchUserById(userId);
      if (!user) { res.status(404).json({ message: "User not found" }); return; }
      const currentRoles = resolveAssignedRoles({
        role: user.role,
        roles: user.roles,
      });
      const requestedRoles = resolveRequestedRoleList(payload.role, payload.roles, user.role);
      if (!(await validateRequestedRoles(requestedRoles, res))) return;
      const nextPrimaryRole = await resolveStoredPrimaryRole(requestedRoles, payload.role, user.role);
      if (!nextPrimaryRole) {
        res.status(400).json({ message: "At least one valid role is required" });
        return;
      }

      const continuityViolation = await getAdminContinuityViolation({
        actingUserId: req.user.sub,
        targetUser: user,
        nextRole: nextPrimaryRole,
        nextRoles: requestedRoles,
        nextIsActive: Number(user.is_active),
      });
      if (continuityViolation) { res.status(continuityViolation.status).json({ message: continuityViolation.message }); return; }

      const assignment = await resolveRoleAssignments({
        role: nextPrimaryRole,
        branchIdInput: hasOwn(payload, "branchId")
          ? payload.branchId
          : (supportsBranchAssignments(nextPrimaryRole) ? null : user.branch_id),
        branchIdsInput: hasOwn(payload, "branchIds")
          ? payload.branchIds
          : ((!hasOwn(payload, "branchCount") && supportsBranchAssignments(nextPrimaryRole)) ? user.assigned_branch_ids : undefined),
        branchCountInput: hasOwn(payload, "branchCount") ? payload.branchCount : undefined,
        primaryRegionIdInput: hasOwn(payload, "primaryRegionId") ? payload.primaryRegionId : user.primary_region_id,
      });
      const unchanged =
        nextPrimaryRole === user.role &&
        sameRoleList(currentRoles, requestedRoles) &&
        (assignment.branchId || null) === (user.branch_id || null) &&
        (assignment.primaryRegionId || null) === (user.primary_region_id || null) &&
        sameIdList(user.assigned_branch_ids || [], assignment.areaBranchIds);
      if (unchanged) {
        res.status(200).json({ message: "User already has this role and hierarchy assignment", user: sanitizeUserRow(user) });
        return;
      }

      let updatedRoles: string[] = [];
      await executeTransaction(async () => {
        await lockActiveBranchAssignments([
          ...assignment.areaBranchIds,
          ...(assignment.branchId ? [assignment.branchId] : []),
        ]);
        await run(
          `
            UPDATE users
            SET role = ?, branch_id = ?, primary_region_id = ?, token_version = token_version + 1
            WHERE id = ? AND tenant_id = ?
          `,
          [nextPrimaryRole, assignment.branchId, assignment.primaryRegionId, userId, getCurrentTenantId()],
        );
        updatedRoles = await replaceUserRoles({
          run,
          userId,
          roles: requestedRoles,
          primaryRole: shouldPersistPrimaryRoleLink(requestedRoles, nextPrimaryRole) ? nextPrimaryRole : undefined,
        });
        await replaceBranchAssignmentLinks(
          userId,
          supportsBranchAssignments(nextPrimaryRole) ? assignment.areaBranchIds : [],
        );
        await writeAuditLog({
          userId: req.user.sub,
          action: "user.role.allocated",
          targetType: "user",
          targetId: userId,
          details: JSON.stringify({
            previousRole: user.role,
            previousRoles: currentRoles,
            nextRole: nextPrimaryRole,
            nextRoles: updatedRoles,
            branchId: assignment.branchId,
            primaryRegionId: assignment.primaryRegionId,
            assignedBranchIds: assignment.areaBranchIds,
          }),
          ipAddress: req.ip,
        });
      });
      await invalidateCachedAuthSessionUser(userId);

      hierarchyService.invalidateHierarchyCaches({ userId });
      await publishHierarchyEvent({
        eventType: "hierarchy.user.assigned",
        scopeLevel: resolveAssignmentScopeLevel(nextPrimaryRole, assignment.branchId, assignment.areaBranchIds),
        regionId: assignment.primaryRegionId,
        branchId: resolveEventBranchId(assignment.branchId, assignment.areaBranchIds),
        actorUserId: req.user.sub,
        details: { targetUserId: userId, role: nextPrimaryRole, roles: updatedRoles, branchIds: assignment.areaBranchIds },
      });
      await publishUserDomainEvent("user.role.updated", userId, req.user.sub, {
        previousRole: user.role,
        previousRoles: currentRoles,
        nextRole: nextPrimaryRole,
        nextRoles: updatedRoles,
        branchId: assignment.branchId,
        primaryRegionId: assignment.primaryRegionId,
        assignedBranchIds: assignment.areaBranchIds,
      });

      const updated = await fetchUserById(userId);
      res.status(200).json({ message: "User role updated", user: sanitizeUserRow(updated) });
    } catch (error) { next(error); }
  });

  app.post("/api/users/:id/revoke-sessions", authenticate, manageUsersPermission, async (req, res, next) => {
    try {
      const userId = parseUserIdOrRespond(req, res);
      if (!userId) return;
      const user = await fetchUserById(userId);
      if (!user) { res.status(404).json({ message: "User not found" }); return; }
      await run("UPDATE users SET token_version = token_version + 1 WHERE id = ? AND tenant_id = ?", [userId, getCurrentTenantId()]);
      await invalidateCachedAuthSessionUser(userId);
      hierarchyService.invalidateHierarchyCaches({ userId });
      await writeAuditLog({
        userId: req.user.sub,
        action: "user.sessions.revoked",
        targetType: "user",
        targetId: userId,
        details: JSON.stringify({ email: user.email }),
        ipAddress: req.ip,
      });
      await publishUserDomainEvent("user.sessions.revoked", userId, req.user.sub, {
        email: user.email,
      });
      const updated = await fetchUserById(userId);
      res.status(200).json({ message: "User sessions revoked", user: sanitizeUserRow(updated) });
    } catch (error) { next(error); }
  });

  app.post("/api/users/:id/unlock", authenticate, manageUsersPermission, async (req, res, next) => {
    try {
      const userId = parseUserIdOrRespond(req, res);
      if (!userId) return;
      const user = await fetchUserById(userId);
      if (!user) { res.status(404).json({ message: "User not found" }); return; }
      await run("UPDATE users SET failed_login_attempts = 0, locked_until = NULL WHERE id = ? AND tenant_id = ?", [userId, getCurrentTenantId()]);
      await writeAuditLog({
        userId: req.user.sub,
        action: "user.unlocked",
        targetType: "user",
        targetId: userId,
        details: JSON.stringify({ email: user.email, previousFailedAttempts: user.failed_login_attempts }),
        ipAddress: req.ip,
      });
      await publishUserDomainEvent("user.unlocked", userId, req.user.sub, {
        email: user.email,
        previousFailedAttempts: user.failed_login_attempts,
      });
      const updated = await fetchUserById(userId);
      res.status(200).json({ message: "User account unlocked", user: sanitizeUserRow(updated) });
    } catch (error) { next(error); }
  });

  app.post("/api/users/:id/reset-password", authenticate, manageUsersPermission, async (req, res, next) => {
    try {
      const userId = parseUserIdOrRespond(req, res);
      if (!userId) return;

      const user = await fetchUserById(userId);
      if (!user) {
        res.status(404).json({ message: "User not found" });
        return;
      }

      const payload = adminResetPasswordSchema.parse(req.body);
      const passwordHash = await bcrypt.hash(payload.newPassword, bcryptRounds);

      await run(
        `
          UPDATE users
          SET password_hash = ?, failed_login_attempts = 0, locked_until = NULL, token_version = token_version + 1
          WHERE id = ? AND tenant_id = ?
        `,
        [passwordHash, userId, getCurrentTenantId()],
      );

      await invalidateCachedAuthSessionUser(userId);
      hierarchyService.invalidateHierarchyCaches({ userId });

      await writeAuditLog({
        userId: req.user.sub,
        action: "user.password.admin_reset",
        targetType: "user",
        targetId: userId,
        details: JSON.stringify({ email: user.email }),
        ipAddress: req.ip,
      });

      await publishUserDomainEvent("user.password.admin_reset", userId, req.user.sub, {
        email: user.email,
      });

      const updated = await fetchUserById(userId);
      res.status(200).json({ message: "User password has been reset", user: sanitizeUserRow(updated) });
    } catch (error) { next(error); }
  });

  app.post("/api/users/:id/reset-token", authenticate, manageUsersPermission, async (req, res, next) => {
    try {
      const userId = parseUserIdOrRespond(req, res);
      if (!userId) return;
      const user = await fetchUserById(userId);
      if (!user) { res.status(404).json({ message: "User not found" }); return; }
      if (user.is_active !== 1) { res.status(400).json({ message: "Cannot generate reset token for inactive user" }); return; }
      const reset = await issuePasswordResetToken({
        userId,
        userEmail: user.email,
        ipAddress: req.ip,
        requestedByUserId: req.user.sub,
        requestedBy: "admin",
        tenantId: getCurrentTenantId(),
      });
      res.status(200).json({
        message: "Password reset has been initiated for the user",
        expiresAt: reset.expiresAt,
        note: "Token is not returned in API responses.",
      });
    } catch (error) { next(error); }
  });

  app.get("/api/access/roles", authenticate, ...manageUserPermissionsPolicy, async (_req, res, next) => {
    try {
      const roles = await listTenantRoleDefinitions(getCurrentTenantId());
      res.status(200).json({
        roles: roles.map((role) => ({
          ...role,
          isSystem: Number(role.is_system) === 1,
          isProtected: Number(role.is_protected) === 1,
          isActive: Number(role.is_active) === 1,
        })),
        permissions: getPermissionCatalog().map((permission) => ({
          permission_id: permission.permissionId,
          description: permission.description,
        })),
      });
    } catch (error) { next(error); }
  });

  app.post("/api/access/roles", authenticate, ...manageUserPermissionsPolicy, async (req, res, next) => {
    try {
      const name = String(req.body?.name || "").trim();
      const description = String(req.body?.description || "").trim();
      const baseRole = String(req.body?.baseRole || "").trim().toLowerCase();
      const permissions = parseRolePermissionList(req.body?.permissions);
      const catalog = getRoleCatalog();
      if (name.length < 2 || name.length > 80 || !description || description.length > 500) {
        res.status(400).json({ message: "Role name (2–80 characters) and description (up to 500 characters) are required." });
        return;
      }
      if (!Object.prototype.hasOwnProperty.call(catalog, baseRole) || ["admin", "it"].includes(baseRole)) {
        res.status(400).json({ message: "Choose a supported non-protected role as the organizational scope." });
        return;
      }
      if (!permissions) {
        res.status(400).json({ message: "Choose permissions from the available permission catalog." });
        return;
      }
      const roleKey = createCustomRoleKey(name);
      if (!roleKey) {
        res.status(400).json({ message: "Role name must include letters or numbers." });
        return;
      }
      await ensureTenantRoleCatalog(getCurrentTenantId());
      if (await getTenantRoleDefinition(roleKey)) {
        res.status(409).json({ message: "A role with a similar name already exists." });
        return;
      }
      const now = new Date().toISOString();
      await executeTransaction(async () => {
        await run(
          `
            INSERT INTO tenant_roles (
              tenant_id, role, label, description, base_role, branch_assignment, scope_priority,
              is_system, is_protected, is_active, created_by_user_id, updated_by_user_id, created_at, updated_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, 0, 0, 1, ?, ?, ?, ?)
          `,
          [getCurrentTenantId(), roleKey, name, description, baseRole,
            catalog[baseRole as keyof typeof catalog].branchAssignment,
            Number(catalog[baseRole as keyof typeof catalog].scopePriority || 3), req.user.sub, req.user.sub, now, now],
        );
        for (const permissionId of permissions) {
          await run(
            `INSERT INTO tenant_role_permissions (tenant_id, role, permission_id, created_at, updated_by_user_id)
             VALUES (?, ?, ?, ?, ?) ON CONFLICT (tenant_id, role, permission_id) DO NOTHING`,
            [getCurrentTenantId(), roleKey, permissionId, now, req.user.sub],
          );
        }
        await writeAuditLog({
          userId: req.user.sub,
          action: "role.created",
          targetType: "role",
          details: JSON.stringify({ roleKey, label: name, description, baseRole, permissions }),
          ipAddress: req.ip,
        });
      });
      res.status(201).json({ message: "Role created", role: { key: roleKey, label: name, description, base_role: baseRole, permissions } });
    } catch (error) { next(error); }
  });

  app.get("/api/access/roles/:roleKey/users", authenticate, ...manageUserPermissionsPolicy, async (req, res, next) => {
    try {
      const roleKey = String(req.params.roleKey || "").trim().toLowerCase();
      const role = await getTenantRoleDefinition(roleKey);
      if (!role) { res.status(404).json({ message: "Role not found" }); return; }
      const users = await all(
        `
          SELECT DISTINCT u.id, u.full_name, u.email, u.role, u.is_active, u.branch_id, b.name AS branch_name
          FROM users u
          LEFT JOIN user_roles ur ON ur.user_id = u.id AND ur.role = ?
          LEFT JOIN branches b ON b.id = u.branch_id AND b.tenant_id = u.tenant_id
          WHERE u.tenant_id = ? AND (LOWER(TRIM(u.role)) = ? OR ur.user_id IS NOT NULL)
          ORDER BY u.full_name ASC, u.id ASC
        `,
        [roleKey, getCurrentTenantId(), roleKey],
      );
      res.status(200).json({ role: roleKey, users });
    } catch (error) { next(error); }
  });

  app.get("/api/access/roles/:roleKey/history", authenticate, ...manageUserPermissionsPolicy, async (req, res, next) => {
    try {
      const roleKey = String(req.params.roleKey || "").trim().toLowerCase();
      const role = await getTenantRoleDefinition(roleKey);
      if (!role) { res.status(404).json({ message: "Role not found" }); return; }
      const entries = await all(
        `
          SELECT a.id, a.action, a.details, a.created_at, u.id AS actor_user_id, u.full_name AS actor_name
          FROM audit_logs a
          LEFT JOIN users u ON u.id = a.user_id AND u.tenant_id = a.tenant_id
          WHERE a.tenant_id = ? AND a.target_type = 'role' AND a.details LIKE ?
          ORDER BY a.created_at DESC, a.id DESC
          LIMIT 100
        `,
        [getCurrentTenantId(), `%"roleKey":"${roleKey}"%`],
      );
      res.status(200).json({ role: roleKey, entries });
    } catch (error) { next(error); }
  });

  app.patch("/api/access/roles/:roleKey", authenticate, ...manageUserPermissionsPolicy, async (req, res, next) => {
    try {
      const roleKey = String(req.params.roleKey || "").trim().toLowerCase();
      const existing = await getTenantRoleDefinition(roleKey);
      if (!existing) { res.status(404).json({ message: "Role not found" }); return; }
      if (Number(existing.is_protected) === 1) {
        res.status(403).json({ message: "This protected system role cannot be modified." });
        return;
      }
      const nextLabel = Object.prototype.hasOwnProperty.call(req.body || {}, "name")
        ? String(req.body.name || "").trim()
        : existing.label;
      const nextDescription = Object.prototype.hasOwnProperty.call(req.body || {}, "description")
        ? String(req.body.description || "").trim()
        : existing.description;
      const nextPermissions = Object.prototype.hasOwnProperty.call(req.body || {}, "permissions")
        ? parseRolePermissionList(req.body.permissions)
        : null;
      const hasPermissionUpdate = Object.prototype.hasOwnProperty.call(req.body || {}, "permissions");
      const nextActive = Object.prototype.hasOwnProperty.call(req.body || {}, "isActive")
        ? (req.body.isActive === true || req.body.isActive === 1 ? 1 : (req.body.isActive === false || req.body.isActive === 0 ? 0 : -1))
        : Number(existing.is_active);
      if (nextLabel.length < 2 || nextLabel.length > 80 || nextDescription.length > 500 || nextActive < 0) {
        res.status(400).json({ message: "Provide a valid role name, description, and active status." });
        return;
      }
      if (hasPermissionUpdate && !nextPermissions) {
        res.status(400).json({ message: "Choose permissions from the available permission catalog." });
        return;
      }
      if (Number(existing.is_system) === 1 && nextActive !== 1) {
        res.status(400).json({ message: "System roles cannot be deactivated." });
        return;
      }
      const previous = {
        label: existing.label,
        description: existing.description,
        isActive: Number(existing.is_active) === 1,
        permissions: (await listTenantRoleDefinitions()).find((role) => role.role === roleKey)?.permissions.map((item) => item.permission_id) || [],
      };
      const now = new Date().toISOString();
      await executeTransaction(async () => {
        await run(
          `UPDATE tenant_roles SET label = ?, description = ?, is_active = ?, updated_by_user_id = ?, updated_at = ?
           WHERE tenant_id = ? AND role = ?`,
          [nextLabel, nextDescription, nextActive, req.user.sub, now, getCurrentTenantId(), roleKey],
        );
        if (hasPermissionUpdate && nextPermissions) {
          await run("DELETE FROM tenant_role_permissions WHERE tenant_id = ? AND role = ?", [getCurrentTenantId(), roleKey]);
          for (const permissionId of nextPermissions) {
            await run(
              `INSERT INTO tenant_role_permissions (tenant_id, role, permission_id, created_at, updated_by_user_id)
               VALUES (?, ?, ?, ?, ?) ON CONFLICT (tenant_id, role, permission_id) DO NOTHING`,
              [getCurrentTenantId(), roleKey, permissionId, now, req.user.sub],
            );
          }
        }
        const nextState = {
          label: nextLabel,
          description: nextDescription,
          isActive: nextActive === 1,
          permissions: hasPermissionUpdate ? nextPermissions : previous.permissions,
        };
        await writeAuditLog({
          userId: req.user.sub,
          action: hasPermissionUpdate ? "role.permissions.updated" : (previous.isActive === (nextActive === 1) ? "role.updated" : (nextActive ? "role.activated" : "role.deactivated")),
          targetType: "role",
          details: JSON.stringify({ roleKey, previous, next: nextState }),
          ipAddress: req.ip,
        });
      });
      await invalidateRoleUserSessions(roleKey);
      res.status(200).json({ message: "Role updated", role: { key: roleKey, label: nextLabel, description: nextDescription, isActive: nextActive === 1 } });
    } catch (error) { next(error); }
  });

  // Bulk role permissions (business decision 2026-12-12): grant or revoke ONE permission
  // for every user in a role across the tenant in a single action (e.g. all branch
  // managers). Admins and IT only; audited; affected users' sessions are refreshed so
  // the change applies immediately. Protected roles (admin, it) cannot be changed.
  for (const action of ["grant", "revoke"] as const) {
    const method = action === "grant" ? "post" : "delete";
    app[method]("/api/access/roles/:roleKey/permissions/:permissionId", authenticate, ...manageUserPermissionsPolicy, async (req, res, next) => {
      try {
        const roleKey = String(normalizeRoleInput(String(req.params.roleKey || "")) || "").trim().toLowerCase();
        const permissionId = String(req.params.permissionId || "").trim();
        if (!SUPPORTED_PERMISSION_CODES.includes(permissionId as any)) {
          res.status(400).json({ message: "Choose a permission from the permission catalog." });
          return;
        }
        const role = await getTenantRoleDefinition(roleKey);
        if (!role) { res.status(404).json({ message: "Role not found" }); return; }
        if (Number(role.is_protected) === 1) {
          res.status(403).json({ message: "This protected system role cannot be modified." });
          return;
        }
        const tenantId = getCurrentTenantId();
        const now = new Date().toISOString();
        const existing = await get(
          "SELECT 1 AS present FROM tenant_role_permissions WHERE tenant_id = ? AND role = ? AND permission_id = ? LIMIT 1",
          [tenantId, roleKey, permissionId],
        );
        const changed = action === "grant" ? !existing : Boolean(existing);
        const affectedUsers = await all(
          `
            SELECT COUNT(DISTINCT u.id) AS total
            FROM users u
            LEFT JOIN user_roles ur ON ur.user_id = u.id AND ur.role = ?
            WHERE u.tenant_id = ? AND (LOWER(TRIM(u.role)) = ? OR ur.user_id IS NOT NULL)
          `,
          [roleKey, tenantId, roleKey],
        );
        const affectedUserCount = Number(affectedUsers[0]?.total || 0);
        if (changed) {
          await executeTransaction(async () => {
            if (action === "grant") {
              await run(
                `INSERT INTO tenant_role_permissions (tenant_id, role, permission_id, created_at, updated_by_user_id)
                 VALUES (?, ?, ?, ?, ?) ON CONFLICT (tenant_id, role, permission_id) DO NOTHING`,
                [tenantId, roleKey, permissionId, now, req.user.sub],
              );
            } else {
              await run(
                "DELETE FROM tenant_role_permissions WHERE tenant_id = ? AND role = ? AND permission_id = ?",
                [tenantId, roleKey, permissionId],
              );
            }
            await run(
              "UPDATE tenant_roles SET updated_by_user_id = ?, updated_at = ? WHERE tenant_id = ? AND role = ?",
              [req.user.sub, now, tenantId, roleKey],
            );
            await writeAuditLog({
              userId: req.user.sub,
              action: action === "grant" ? "role.permission.granted" : "role.permission.revoked",
              targetType: "role",
              details: JSON.stringify({ roleKey, permissionId, affectedUserCount }),
              ipAddress: req.ip,
            });
          });
          await invalidateRoleUserSessions(roleKey);
        }
        res.status(200).json({
          message: changed
            ? `Permission ${permissionId} ${action === "grant" ? "granted to" : "revoked from"} every ${role.label || roleKey} user`
            : `No change: the role ${action === "grant" ? "already has" : "does not have"} ${permissionId}`,
          role: roleKey,
          permissionId,
          action,
          changed,
          affectedUserCount,
        });
      } catch (error) { next(error); }
    });
  }

  app.get("/api/permissions/catalog", authenticate, ...manageUserPermissionsPolicy, async (_req, res, next) => {
    try {
      const rolePermissionMatrix = getRolePermissionMatrix();
      const permissions = getPermissionCatalog()
        .map((permission) => ({
          permission_id: permission.permissionId,
          description: permission.description,
          default_roles: Object.entries(rolePermissionMatrix)
            .filter(([, permissionIds]) => permissionIds.includes(permission.permissionId))
            .map(([role]) => role)
            .sort((left, right) => left.localeCompare(right)),
        }))
        .sort((left, right) => left.permission_id.localeCompare(right.permission_id));

      res.status(200).json({ permissions });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/users/:id/permissions", authenticate, ...manageUserPermissionsPolicy, async (req, res, next) => {
    try {
      const userId = parseUserIdOrRespond(req, res);
      if (!userId) {
        return;
      }

      const user = await fetchUserById(userId);
      if (!user) {
        res.status(404).json({ message: "User not found" });
        return;
      }

      const userRoles = resolveAssignedRoles({
        role: user.role,
        roles: user.roles,
      });
      const rolePermissions = userRoles.length > 0
        ? await all(
          `
            SELECT
              rp.permission_id,
              p.description,
              MIN(rp.created_at) AS created_at
            FROM role_permissions rp
            INNER JOIN permissions p ON p.permission_id = rp.permission_id
            WHERE rp.role IN (${userRoles.map(() => "?").join(", ")})
            GROUP BY rp.permission_id, p.description
            ORDER BY rp.permission_id ASC
          `,
          userRoles,
        )
        : [];

      const customPermissions = await all(
        `
          SELECT
            ucp.permission_id,
            p.description,
            ucp.granted_at,
            ucp.granted_by_user_id,
            grantor.full_name AS granted_by_user_name
          FROM user_custom_permissions ucp
          INNER JOIN users target_user ON target_user.id = ucp.user_id AND target_user.tenant_id = ?
          INNER JOIN permissions p ON p.permission_id = ucp.permission_id
          LEFT JOIN users grantor ON grantor.id = ucp.granted_by_user_id AND grantor.tenant_id = target_user.tenant_id
          WHERE ucp.user_id = ?
          ORDER BY ucp.permission_id ASC
        `,
        [getCurrentTenantId(), userId],
      );

      const effectivePermissions = [...new Set([
        ...rolePermissions.map((entry) => String(entry.permission_id || "").trim()).filter(Boolean),
        ...customPermissions.map((entry) => String(entry.permission_id || "").trim()).filter(Boolean),
      ])].sort((left: string, right: string) => left.localeCompare(right));

      res.status(200).json({
        userId,
        role: user.role,
        roles: userRoles,
        rolePermissions,
        customPermissions,
        effectivePermissions,
      });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/users/:id/permissions", authenticate, ...manageUserPermissionsPolicy, async (req, res, next) => {
    try {
      const userId = parseUserIdOrRespond(req, res);
      if (!userId) {
        return;
      }

      const user = await fetchUserById(userId);
      if (!user) {
        res.status(404).json({ message: "User not found" });
        return;
      }

      const permissionId = parsePermissionId(req.body?.permissionId);
      if (!permissionId) {
        res.status(400).json({
          message: "Invalid permissionId",
          allowedPermissionIds: SUPPORTED_PERMISSION_CODES,
        });
        return;
      }

      const alreadyGranted = await get(
        `
          SELECT ucp.permission_id
          FROM user_custom_permissions ucp
          INNER JOIN users u ON u.id = ucp.user_id
          WHERE ucp.user_id = ? AND ucp.permission_id = ? AND u.tenant_id = ?
          LIMIT 1
        `,
        [userId, permissionId, getCurrentTenantId()],
      );

      if (alreadyGranted) {
        res.status(200).json({
          message: "Permission already granted",
          userId,
          permissionId,
        });
        return;
      }

      const grantedAt = new Date().toISOString();
      let insertResult: { changes?: number } = {};
      await executeTransaction(async () => {
        insertResult = await run(
          `
            INSERT INTO user_custom_permissions (user_id, permission_id, granted_at, granted_by_user_id)
            SELECT ?, ?, ?, ?
            WHERE EXISTS (
              SELECT 1
              FROM users
              WHERE id = ? AND tenant_id = ?
            )
            ON CONFLICT (user_id, permission_id) DO NOTHING
          `,
          [userId, permissionId, grantedAt, req.user.sub, userId, getCurrentTenantId()],
        ) as { changes?: number };
        if (Number(insertResult.changes || 0) > 0) {
          await run("UPDATE users SET token_version = token_version + 1 WHERE id = ? AND tenant_id = ?", [userId, getCurrentTenantId()]);
          await writeAuditLog({
            userId: req.user.sub,
            action: "user.permission.granted",
            targetType: "user",
            targetId: userId,
            details: JSON.stringify({ permissionId, previousValue: false, newValue: true, grantedByUserId: req.user.sub }),
            ipAddress: req.ip,
          });
        }
      });
      if (Number(insertResult.changes || 0) === 0) {
        res.status(200).json({ message: "Permission already granted", userId, permissionId });
        return;
      }

      await invalidateCachedAuthSessionUser(userId);
      hierarchyService.invalidateHierarchyCaches({ userId });
      await publishUserDomainEvent("user.permission.granted", userId, req.user.sub, {
        permissionId,
      });

      res.status(201).json({
        message: "Permission granted",
        userId,
        permissionId,
      });
    } catch (error) {
      next(error);
    }
  });

  app.delete(
    "/api/users/:id/permissions/:permissionId",
    authenticate,
    ...manageUserPermissionsPolicy,
    async (req, res, next) => {
      try {
        const userId = parseUserIdOrRespond(req, res);
        if (!userId) {
          return;
        }

        const user = await fetchUserById(userId);
        if (!user) {
          res.status(404).json({ message: "User not found" });
          return;
        }

        const permissionId = parsePermissionId(req.params.permissionId);
        if (!permissionId) {
          res.status(400).json({
            message: "Invalid permissionId",
            allowedPermissionIds: SUPPORTED_PERMISSION_CODES,
          });
          return;
        }

        let deleteResult: { changes?: number } = {};
        await executeTransaction(async () => {
          deleteResult = await run(
            `
              DELETE FROM user_custom_permissions
              WHERE user_id = ? AND permission_id = ?
                AND EXISTS (
                  SELECT 1
                  FROM users
                  WHERE id = ? AND tenant_id = ?
                )
            `,
            [userId, permissionId, userId, getCurrentTenantId()],
          ) as { changes?: number };
          if (Number(deleteResult.changes || 0) > 0) {
            await run("UPDATE users SET token_version = token_version + 1 WHERE id = ? AND tenant_id = ?", [userId, getCurrentTenantId()]);
            await writeAuditLog({
              userId: req.user.sub,
              action: "user.permission.revoked",
              targetType: "user",
              targetId: userId,
              details: JSON.stringify({ permissionId, previousValue: true, newValue: false, revokedByUserId: req.user.sub }),
              ipAddress: req.ip,
            });
          }
        });
        if (Number(deleteResult?.changes || 0) === 0) {
          res.status(404).json({ message: "Permission not found for user" });
          return;
        }

        await invalidateCachedAuthSessionUser(userId);
        hierarchyService.invalidateHierarchyCaches({ userId });
        await publishUserDomainEvent("user.permission.revoked", userId, req.user.sub, {
          permissionId,
        });

        res.status(200).json({
          message: "Permission revoked",
          userId,
          permissionId,
        });
      } catch (error) {
        next(error);
      }
    },
  );

  app.post("/api/users/:id/deactivate", authenticate, manageUsersPermission, async (req, res, next) => {
    try {
      const userId = parseUserIdOrRespond(req, res);
      if (!userId) return;
      const user = await fetchUserById(userId);
      if (!user) { res.status(404).json({ message: "User not found" }); return; }
      const continuityViolation = await getAdminContinuityViolation({
        actingUserId: req.user.sub,
        targetUser: user,
        nextRole: user.role,
        nextRoles: user.roles,
        nextIsActive: 0,
      });
      if (continuityViolation) { res.status(continuityViolation.status).json({ message: continuityViolation.message }); return; }
      if (user.is_active !== 1) { res.status(200).json({ message: "User is already inactive", user: sanitizeUserRow(user) }); return; }

      const updateResult = await run(
        "UPDATE users SET is_active = 0, deactivated_at = datetime('now'), failed_login_attempts = 0, locked_until = NULL, token_version = token_version + 1 WHERE id = ? AND tenant_id = ? AND is_active = 1",
        [userId, getCurrentTenantId()],
      );
      if (Number(updateResult?.changes || 0) === 0) {
        const current = await fetchUserById(userId);
        if (!current) {
          res.status(404).json({ message: "User not found" });
          return;
        }
        res.status(200).json({ message: "User is already inactive", user: sanitizeUserRow(current) });
        return;
      }
      await invalidateCachedAuthSessionUser(userId);
      hierarchyService.invalidateHierarchyCaches({ userId });
      await writeAuditLog({
        userId: req.user.sub,
        action: "user.deactivated",
        targetType: "user",
        targetId: userId,
        details: JSON.stringify({ email: user.email }),
        ipAddress: req.ip,
      });
      await publishUserDomainEvent("user.deactivated", userId, req.user.sub, {
        email: user.email,
      });
      const updated = await fetchUserById(userId);
      res.status(200).json({ message: "User deactivated", user: sanitizeUserRow(updated) });
    } catch (error) { next(error); }
  });

  app.post("/api/users/:id/activate", authenticate, manageUsersPermission, async (req, res, next) => {
    try {
      const userId = parseUserIdOrRespond(req, res);
      if (!userId) return;
      const user = await fetchUserById(userId);
      if (!user) { res.status(404).json({ message: "User not found" }); return; }
      if (user.is_active === 1) { res.status(200).json({ message: "User is already active", user: sanitizeUserRow(user) }); return; }

      await run("UPDATE users SET is_active = 1, deactivated_at = NULL WHERE id = ? AND tenant_id = ?", [userId, getCurrentTenantId()]);
      await invalidateCachedAuthSessionUser(userId);
      hierarchyService.invalidateHierarchyCaches({ userId });
      await writeAuditLog({
        userId: req.user.sub,
        action: "user.activated",
        targetType: "user",
        targetId: userId,
        details: JSON.stringify({ email: user.email }),
        ipAddress: req.ip,
      });
      await publishUserDomainEvent("user.activated", userId, req.user.sub, {
        email: user.email,
      });
      const updated = await fetchUserById(userId);
      res.status(200).json({ message: "User activated", user: sanitizeUserRow(updated) });
    } catch (error) { next(error); }
  });

  app.delete("/api/users/:id", authenticate, manageUsersPermission, async (req, res, next) => {
    try {
      const userId = parseUserIdOrRespond(req, res);
      if (!userId) return;
      const user = await fetchUserById(userId);
      if (!user) {
        res.status(404).json({ message: "User not found" });
        return;
      }

      const continuityViolation = await getAdminContinuityViolation({
        actingUserId: req.user.sub,
        targetUser: user,
        nextRole: user.role,
        nextRoles: user.roles,
        nextIsActive: 0,
      });
      if (continuityViolation) {
        res.status(continuityViolation.status).json({ message: continuityViolation.message });
        return;
      }

      if (user.is_active !== 1) {
        res.status(200).json({ message: "User is already deactivated", user: sanitizeUserRow(user) });
        return;
      }

      await run("DELETE FROM password_resets WHERE user_id = ? AND tenant_id = ?", [userId, getCurrentTenantId()]);
      await run(
        "UPDATE users SET is_active = 0, deactivated_at = datetime('now'), failed_login_attempts = 0, locked_until = NULL, token_version = token_version + 1 WHERE id = ? AND tenant_id = ?",
        [userId, getCurrentTenantId()],
      );
      await invalidateCachedAuthSessionUser(userId);

      hierarchyService.invalidateHierarchyCaches({ userId });

      await writeAuditLog({
        userId: req.user.sub,
        action: "user.soft_deleted",
        targetType: "user",
        targetId: userId,
        details: JSON.stringify({
          email: user.email,
          role: user.role,
          branchId: user.branch_id || null,
          primaryRegionId: user.primary_region_id || null,
          assignedBranchIds: user.assigned_branch_ids || [],
          permanent: false,
        }),
        ipAddress: req.ip,
      });
      await publishHierarchyEvent({
        eventType: "hierarchy.user.deactivated",
        scopeLevel: resolveAssignmentScopeLevel(user.role, user.branch_id || null, user.assigned_branch_ids || []),
        regionId: user.primary_region_id || null,
        branchId: resolveEventBranchId(user.branch_id || null, user.assigned_branch_ids || []),
        actorUserId: req.user.sub,
        details: {
          deactivatedUserId: userId,
          role: user.role,
          email: user.email,
        },
      });
      await publishUserDomainEvent("user.soft_deleted", userId, req.user.sub, {
        email: user.email,
        role: user.role,
        branchId: user.branch_id || null,
        primaryRegionId: user.primary_region_id || null,
        assignedBranchIds: user.assigned_branch_ids || [],
      });
      await invalidateReportCaches();

      const updated = await fetchUserById(userId);
      res.status(200).json({ message: "User deactivated", user: sanitizeUserRow(updated) });
    } catch (error) { next(error); }
  });
}

export {
  registerUserAccountActionRoutes,
};

