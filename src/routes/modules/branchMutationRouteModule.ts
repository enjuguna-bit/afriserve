import type { BranchManagementRouteOptions } from "./branchManagementRouteTypes.js";
import { getCurrentTenantId } from "../../utils/tenantStore.js";
import { requireAnyPermission } from "../../middleware/permissions.js";
import { createOrganizationService, OrganizationError } from "../../services/organizationService.js";
import { z } from "zod";

/**
 * Branch ownership (HQ / franchise, 2026-12-13) is never set from a request body on the
 * ordinary create/edit endpoints. HQ creation always yields an HQ branch; franchise
 * branches are created through POST /api/organizations/:id/branches; transfers go
 * through POST /api/branches/:id/ownership (admin, audited).
 */
const OWNERSHIP_BODY_FIELDS = [
  "organizationId", "organization_id", "ownershipType", "ownership_type", "ownership",
  "ownershipSource", "ownership_source", "investorId", "investor_id", "ownerOrganizationId",
];

function rejectOwnershipFields(body: unknown, res: any, hint: string): boolean {
  if (!body || typeof body !== "object") return false;
  const present = OWNERSHIP_BODY_FIELDS.filter((field) => Object.prototype.hasOwnProperty.call(body, field));
  if (present.length === 0) return false;
  res.status(400).json({
    message: `Branch ownership cannot be set or changed here (${present.join(", ")}). ${hint}`,
  });
  return true;
}

const changeOwnershipSchema = z.object({
  organizationId: z.number().int().positive(),
  reason: z.string().trim().min(5).max(500),
});

function currentTimestampIso() {
  return new Date().toISOString();
}

function previousBranchValues(existing: Record<string, any>, changes: Record<string, unknown>) {
  const values: Record<string, unknown> = {
    name: existing.name,
    locationAddress: existing.location_address,
    county: existing.county,
    town: existing.town,
    contactPhone: existing.contact_phone || null,
    contactEmail: existing.contact_email || null,
    regionId: existing.region_id,
    code: existing.code,
    isActive: Number(existing.is_active) === 1,
  };
  return Object.fromEntries(Object.keys(changes).flatMap((key) =>
    Object.prototype.hasOwnProperty.call(values, key) ? [[key, values[key]]] : [],
  ));
}

function registerBranchMutationRoutes(options: BranchManagementRouteOptions) {
  const {
    app,
    authenticate,
    authorize,
    parseId,
    createBranchSchema,
    updateBranchSchema,
    hierarchyService,
    run,
    get,
    all,
    executeTransaction,
    writeAuditLog,
    normalizeBranchCode,
    ensureUniqueBranchCode,
    getBranchDeletionDependencies,
    hasDeletionDependencies,
    publishHierarchyEvent,
    invalidateReportCaches,
  } = options;

  async function getAreaManagerRegionMoveConflicts(branchId: number, nextRegionId: number): Promise<number[]> {
    const rows = await all(
      `
        SELECT
          amba.user_id,
          b.region_id
        FROM area_manager_branch_assignments amba
        INNER JOIN users u ON u.id = amba.user_id
        INNER JOIN branches b ON b.id = amba.branch_id
        WHERE amba.user_id IN (
          SELECT amba_inner.user_id
          FROM area_manager_branch_assignments amba_inner
          INNER JOIN users u_inner ON u_inner.id = amba_inner.user_id
          WHERE amba_inner.branch_id = ?
            AND u_inner.role = 'area_manager'
        )
          AND u.role = 'area_manager'
          AND b.id != ?
      `,
      [branchId, branchId],
    );

    const regionsByUserId = new Map<number, Set<number>>();
    for (const row of rows) {
      const userId = Number(row.user_id || 0);
      const regionId = Number(row.region_id || 0);
      if (!Number.isInteger(userId) || userId <= 0 || !Number.isInteger(regionId) || regionId <= 0) {
        continue;
      }
      if (!regionsByUserId.has(userId)) {
        regionsByUserId.set(userId, new Set<number>());
      }
      regionsByUserId.get(userId)?.add(regionId);
    }

    const conflictingUserIds: number[] = [];
    regionsByUserId.forEach((regionSet, userId) => {
      regionSet.add(nextRegionId);
      if (regionSet.size > 1) {
        conflictingUserIds.push(userId);
      }
    });

    return conflictingUserIds.sort((left, right) => left - right);
  }

  const organizationService = createOrganizationService({ get, all, run });

  function sendOrganizationError(error: unknown, res: any, next: any) {
    if (error instanceof OrganizationError) {
      res.status(error.status).json({ message: error.message });
      return;
    }
    next(error);
  }

  async function createBranchRecord(
    req: any,
    res: any,
    ownership: { organizationId: number; source: "hq_workflow" | "organization_workflow" },
  ) {
      const payload = createBranchSchema.parse(req.body);
      const region = await hierarchyService.getRegionById(payload.regionId);
      if (!region || Number(region.is_active) !== 1) {
        res.status(400).json({ message: "Selected region was not found or is inactive" });
        return;
      }

      const code = await ensureUniqueBranchCode(payload.branchCode || `${payload.town}-${payload.county}`);
      const createdAt = currentTimestampIso();
      let insert: { lastID?: number } = {};
      await executeTransaction(async () => {
        insert = await run(
          `
            INSERT INTO branches (
              tenant_id,
              name,
              code,
              location_address,
              county,
              town,
              contact_phone,
              contact_email,
              region_id,
              is_active,
              organization_id,
              ownership_source,
              created_by_user_id,
              created_at,
              updated_at
            )
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)
          `,
          [
            getCurrentTenantId(),
            payload.name,
            code,
            payload.locationAddress,
            payload.county,
            payload.town,
            payload.contactPhone || null,
            payload.contactEmail || null,
            payload.regionId,
            ownership.organizationId,
            ownership.source,
            Number(req.user.sub) || null,
            createdAt,
            createdAt,
          ],
        );
        await run(
          `INSERT INTO branch_ownership_events (tenant_id, branch_id, from_organization_id, to_organization_id, source, reason, actor_user_id, created_at)
           VALUES (?, ?, NULL, ?, ?, ?, ?, ?)`,
          [getCurrentTenantId(), insert.lastID, ownership.organizationId, ownership.source, "Branch created", Number(req.user.sub) || null, createdAt],
        );
        await writeAuditLog({
          userId: req.user.sub,
          action: "branch.created",
          targetType: "branch",
          targetId: insert.lastID,
          details: JSON.stringify({
            code,
            regionId: payload.regionId,
            name: payload.name,
            organizationId: ownership.organizationId,
            ownershipSource: ownership.source,
          }),
          ipAddress: req.ip,
        });
      });

      hierarchyService.invalidateHierarchyCaches();
      const createdBranch = await hierarchyService.getBranchById(Number(insert.lastID), { requireActive: false });

      await publishHierarchyEvent({
        eventType: "hierarchy.branch.created",
        scopeLevel: "branch",
        regionId: payload.regionId,
        branchId: insert.lastID,
        actorUserId: req.user.sub,
        details: { name: payload.name, code },
      });
      await invalidateReportCaches();

      const createdOwnership = await organizationService.getBranchOwnership(Number(insert.lastID));
      res.status(201).json({
        ...(createdBranch || {}),
        organization_id: createdOwnership?.organization_id ?? null,
        organization_name: createdOwnership?.organization_name ?? null,
        organization_code: createdOwnership?.organization_code ?? null,
        ownership_type: createdOwnership?.ownership_type || "unclassified",
        ownership_source: createdOwnership?.ownership_source ?? null,
      });
  }

  // HQ branch-creation workflow: the creator is Head Office, so the branch is HQ-owned.
  app.post("/api/branches", authenticate, authorize("admin"), async (req, res, next) => {
    try {
      if (rejectOwnershipFields(req.body, res, "Branches created here belong to Head Office; create franchise branches from the organization (POST /api/organizations/:id/branches).")) {
        return;
      }
      const hq = await organizationService.ensureHqOrganization();
      await createBranchRecord(req, res, { organizationId: Number(hq.id), source: "hq_workflow" });
    } catch (error) {
      sendOrganizationError(error, res, next);
    }
  });

  // Organization branch-creation workflow: ownership comes from the organization in
  // the URL. Admins may create in any organization; anyone else holding
  // organization.branch.create only inside the organization they are linked to.
  app.post(
    "/api/organizations/:id/branches",
    authenticate,
    requireAnyPermission("organization.branch.create"),
    async (req, res, next) => {
      try {
        const organizationId = parseId(req.params.id);
        if (!organizationId) {
          res.status(400).json({ message: "Invalid organization id" });
          return;
        }
        if (rejectOwnershipFields(req.body, res, "The branch belongs to the organization in the URL.")) {
          return;
        }
        const organization = await organizationService.getOrganization(organizationId);
        if (!organization) {
          res.status(404).json({ message: "Organization not found" });
          return;
        }
        if (Number(organization.is_active) !== 1) {
          res.status(400).json({ message: "Organization is inactive" });
          return;
        }
        const scope = await hierarchyService.resolveHierarchyScope(req.user);
        if (scope?.level !== "hq") {
          const userOrganizationId = await organizationService.getUserOrganizationId(Number(req.user.sub));
          if (userOrganizationId !== organizationId) {
            res.status(403).json({ message: "Forbidden: you can only create branches in your own organization" });
            return;
          }
        }
        await createBranchRecord(req, res, {
          organizationId,
          source: organization.org_type === "hq" ? "hq_workflow" : "organization_workflow",
        });
      } catch (error) {
        sendOrganizationError(error, res, next);
      }
    },
  );

  // Ownership assignment / transfer: admin only, reason required, history + audit log
  // written in the same transaction as the change.
  app.post(
    "/api/branches/:id/ownership",
    authenticate,
    requireAnyPermission("branch.ownership.manage"),
    async (req, res, next) => {
      try {
        const branchId = parseId(req.params.id);
        if (!branchId) {
          res.status(400).json({ message: "Invalid branch id" });
          return;
        }
        const payload = changeOwnershipSchema.parse(req.body);
        let result: Awaited<ReturnType<typeof organizationService.assignBranchOwnership>> | null = null;
        await executeTransaction(async () => {
          const current = await organizationService.getBranchOwnership(branchId);
          result = await organizationService.assignBranchOwnership({
            branchId,
            organizationId: payload.organizationId,
            source: current?.organization_id ? "admin_transfer" : "admin_assignment",
            reason: payload.reason,
            actorUserId: Number(req.user.sub) || null,
          });
          await writeAuditLog({
            userId: req.user.sub,
            action: current?.organization_id ? "branch.ownership.transferred" : "branch.ownership.assigned",
            targetType: "branch",
            targetId: branchId,
            details: JSON.stringify({ ...result, reason: payload.reason }),
            ipAddress: req.ip,
          });
        });
        hierarchyService.invalidateHierarchyCaches();
        await publishHierarchyEvent({
          eventType: "hierarchy.branch.ownership_changed",
          scopeLevel: "branch",
          branchId,
          actorUserId: req.user.sub,
          details: { ...(result || {}), reason: payload.reason },
        });
        await invalidateReportCaches();
        res.status(200).json({
          ...(result || {}),
          branch: await organizationService.getBranchOwnership(branchId),
        });
      } catch (error) {
        sendOrganizationError(error, res, next);
      }
    },
  );

  app.get(
    "/api/branches/:id/ownership-history",
    authenticate,
    requireAnyPermission("branch.ownership.manage", "organization.manage"),
    async (req, res, next) => {
      try {
        const branchId = parseId(req.params.id);
        if (!branchId) {
          res.status(400).json({ message: "Invalid branch id" });
          return;
        }
        const ownership = await organizationService.getBranchOwnership(branchId);
        if (!ownership) {
          res.status(404).json({ message: "Branch not found" });
          return;
        }
        res.status(200).json({ ownership, events: await organizationService.listOwnershipHistory(branchId) });
      } catch (error) {
        next(error);
      }
    },
  );

  app.patch("/api/branches/:id", authenticate, authorize("admin"), async (req, res, next) => {
    try {
      if (rejectOwnershipFields(req.body, res, "Use POST /api/branches/:id/ownership (administrators, reason required).")) {
        return;
      }
      const branchId = parseId(req.params.id);
      if (!branchId) {
        res.status(400).json({ message: "Invalid branch id" });
        return;
      }
      const payload = updateBranchSchema.parse(req.body);
      const existing = await hierarchyService.getBranchById(branchId, { requireActive: false });
      if (!existing) {
        res.status(404).json({ message: "Branch not found" });
        return;
      }
      const isDeactivationRequested = payload.isActive === false && Number(existing.is_active) === 1;
      const isActivationRequested = payload.isActive === true && Number(existing.is_active) !== 1;

      const setClauses: string[] = [];
      const params: unknown[] = [];
      const changes: Record<string, unknown> = {};

      if (typeof payload.name === "string" && payload.name !== existing.name) {
        setClauses.push("name = ?");
        params.push(payload.name);
        changes.name = payload.name;
      }
      if (typeof payload.locationAddress === "string" && payload.locationAddress !== existing.location_address) {
        setClauses.push("location_address = ?");
        params.push(payload.locationAddress);
        changes.locationAddress = payload.locationAddress;
      }
      if (typeof payload.county === "string" && payload.county !== existing.county) {
        setClauses.push("county = ?");
        params.push(payload.county);
        changes.county = payload.county;
      }
      if (typeof payload.town === "string" && payload.town !== existing.town) {
        setClauses.push("town = ?");
        params.push(payload.town);
        changes.town = payload.town;
      }
      if (typeof payload.contactPhone !== "undefined") {
        const nextPhone = payload.contactPhone || null;
        if (nextPhone !== (existing.contact_phone || null)) {
          setClauses.push("contact_phone = ?");
          params.push(nextPhone);
          changes.contactPhone = nextPhone;
        }
      }
      if (typeof payload.contactEmail !== "undefined") {
        const nextEmail = payload.contactEmail || null;
        if (nextEmail !== (existing.contact_email || null)) {
          setClauses.push("contact_email = ?");
          params.push(nextEmail);
          changes.contactEmail = nextEmail;
        }
      }
      if (typeof payload.isActive === "boolean") {
        const nextActive = payload.isActive ? 1 : 0;
        if (nextActive !== Number(existing.is_active)) {
          setClauses.push("is_active = ?");
          params.push(nextActive);
          changes.isActive = payload.isActive;
        }
      }
      if (typeof payload.regionId !== "undefined" && Number(payload.regionId) !== Number(existing.region_id)) {
        const region = await hierarchyService.getRegionById(payload.regionId);
        if (!region || Number(region.is_active) !== 1) {
          res.status(400).json({ message: "Selected region was not found or is inactive" });
          return;
        }
        const conflictingAreaManagerIds = await getAreaManagerRegionMoveConflicts(branchId, Number(payload.regionId));
        if (conflictingAreaManagerIds.length > 0) {
          res.status(409).json({
            message: "Cannot move branch to the selected region because assigned area manager scopes would span multiple regions",
            conflictingAreaManagerIds,
          });
          return;
        }
        setClauses.push("region_id = ?");
        params.push(payload.regionId);
        changes.regionId = payload.regionId;
      }
      if (typeof payload.branchCode === "string") {
        const normalizedCode = normalizeBranchCode(payload.branchCode);
        if (!normalizedCode) {
          res.status(400).json({ message: "Invalid branch code" });
          return;
        }
        if (normalizedCode !== existing.code) {
          const duplicate = await get("SELECT id FROM branches WHERE code = ? AND id != ?", [normalizedCode, branchId]);
          if (duplicate) {
            res.status(409).json({ message: "Branch code already exists" });
            return;
          }
          setClauses.push("code = ?");
          params.push(normalizedCode);
          changes.code = normalizedCode;
        }
      }

      if (setClauses.length === 0) {
        res.status(200).json({ message: "No branch changes were applied", branch: existing });
        return;
      }

      setClauses.push("updated_at = ?");
      params.push(currentTimestampIso());
      await executeTransaction(async () => {
        if (isDeactivationRequested) {
          const lock = await run(
            "UPDATE branches SET updated_at = updated_at WHERE id = ? AND tenant_id = ? AND is_active = 1",
            [branchId, getCurrentTenantId()],
          );
          if (Number(lock.changes || 0) !== 1) {
            const error = new Error("Branch status changed; reload it and retry");
            (error as Error & { status?: number }).status = 409;
            throw error;
          }
          const activeUsers = await get(
            "SELECT COUNT(*) AS total FROM users WHERE branch_id = ? AND tenant_id = ? AND is_active = 1",
            [branchId, getCurrentTenantId()],
          );
          if (Number(activeUsers?.total || 0) > 0) {
            const error = new Error("Cannot deactivate branch while active users are assigned");
            (error as Error & { status?: number }).status = 409;
            throw error;
          }
        }

        await run(
          `
            UPDATE branches
            SET ${setClauses.join(", ")}
            WHERE id = ? AND tenant_id = ?
          `,
          [...params, branchId, getCurrentTenantId()],
        );
        if (isDeactivationRequested) {
          const assignmentCount = await get(
            "SELECT COUNT(*) AS total FROM area_manager_branch_assignments WHERE branch_id = ?",
            [branchId],
          );
          const removedAssignments = Number(assignmentCount?.total || 0);
          if (removedAssignments > 0) {
            await run("DELETE FROM area_manager_branch_assignments WHERE branch_id = ?", [branchId]);
            changes.removedBranchAssignments = removedAssignments;
          }
        }
        await writeAuditLog({
          userId: req.user.sub,
          action: isActivationRequested ? "branch.activated" : isDeactivationRequested ? "branch.deactivated" : "branch.updated",
          targetType: "branch",
          targetId: branchId,
          details: JSON.stringify({ ...changes, previousValues: previousBranchValues(existing, changes) }),
          ipAddress: req.ip,
        });
      });

      hierarchyService.invalidateHierarchyCaches();
      const updated = await hierarchyService.getBranchById(branchId, { requireActive: false });
      if (!updated) {
        res.status(500).json({ message: "Branch update could not be verified" });
        return;
      }
      await publishHierarchyEvent({
        eventType: isActivationRequested
          ? "hierarchy.branch.activated"
          : isDeactivationRequested
            ? "hierarchy.branch.deactivated"
            : "hierarchy.branch.updated",
        scopeLevel: "branch",
        regionId: updated.region_id,
        branchId,
        actorUserId: req.user.sub,
        details: changes,
      });
      await invalidateReportCaches();

      res.status(200).json({
        message: isActivationRequested ? "Branch reactivated" : isDeactivationRequested ? "Branch deactivated" : "Branch updated",
        branch: updated,
      });
    } catch (error) {
      next(error);
    }
  });

  app.put("/api/branches/:id", authenticate, authorize("admin"), async (req, res, next) => {
    try {
      if (rejectOwnershipFields(req.body, res, "Use POST /api/branches/:id/ownership (administrators, reason required).")) {
        return;
      }
      const branchId = parseId(req.params.id);
      if (!branchId) {
        res.status(400).json({ message: "Invalid branch id" });
        return;
      }
      const payload = updateBranchSchema.parse(req.body);
      const existing = await hierarchyService.getBranchById(branchId, { requireActive: false });
      if (!existing) {
        res.status(404).json({ message: "Branch not found" });
        return;
      }
      const isDeactivationRequested = payload.isActive === false && Number(existing.is_active) === 1;
      const isActivationRequested = payload.isActive === true && Number(existing.is_active) !== 1;

      const setClauses: string[] = [];
      const params: unknown[] = [];
      const changes: Record<string, unknown> = {};

      if (typeof payload.name === "string" && payload.name !== existing.name) {
        setClauses.push("name = ?");
        params.push(payload.name);
        changes.name = payload.name;
      }
      if (typeof payload.locationAddress === "string" && payload.locationAddress !== existing.location_address) {
        setClauses.push("location_address = ?");
        params.push(payload.locationAddress);
        changes.locationAddress = payload.locationAddress;
      }
      if (typeof payload.county === "string" && payload.county !== existing.county) {
        setClauses.push("county = ?");
        params.push(payload.county);
        changes.county = payload.county;
      }
      if (typeof payload.town === "string" && payload.town !== existing.town) {
        setClauses.push("town = ?");
        params.push(payload.town);
        changes.town = payload.town;
      }
      if (typeof payload.contactPhone !== "undefined") {
        const nextPhone = payload.contactPhone || null;
        if (nextPhone !== (existing.contact_phone || null)) {
          setClauses.push("contact_phone = ?");
          params.push(nextPhone);
          changes.contactPhone = nextPhone;
        }
      }
      if (typeof payload.contactEmail !== "undefined") {
        const nextEmail = payload.contactEmail || null;
        if (nextEmail !== (existing.contact_email || null)) {
          setClauses.push("contact_email = ?");
          params.push(nextEmail);
          changes.contactEmail = nextEmail;
        }
      }
      if (typeof payload.isActive === "boolean") {
        const nextActive = payload.isActive ? 1 : 0;
        if (nextActive !== Number(existing.is_active)) {
          setClauses.push("is_active = ?");
          params.push(nextActive);
          changes.isActive = payload.isActive;
        }
      }
      if (typeof payload.regionId !== "undefined" && Number(payload.regionId) !== Number(existing.region_id)) {
        const region = await hierarchyService.getRegionById(payload.regionId);
        if (!region || Number(region.is_active) !== 1) {
          res.status(400).json({ message: "Selected region was not found or is inactive" });
          return;
        }
        const conflictingAreaManagerIds = await getAreaManagerRegionMoveConflicts(branchId, Number(payload.regionId));
        if (conflictingAreaManagerIds.length > 0) {
          res.status(409).json({
            message: "Cannot move branch to the selected region because assigned area manager scopes would span multiple regions",
            conflictingAreaManagerIds,
          });
          return;
        }
        setClauses.push("region_id = ?");
        params.push(payload.regionId);
        changes.regionId = payload.regionId;
      }
      if (typeof payload.branchCode === "string") {
        const normalizedCode = normalizeBranchCode(payload.branchCode);
        if (!normalizedCode) {
          res.status(400).json({ message: "Invalid branch code" });
          return;
        }
        if (normalizedCode !== existing.code) {
          const duplicate = await get("SELECT id FROM branches WHERE code = ? AND id != ?", [normalizedCode, branchId]);
          if (duplicate) {
            res.status(409).json({ message: "Branch code already exists" });
            return;
          }
          setClauses.push("code = ?");
          params.push(normalizedCode);
          changes.code = normalizedCode;
        }
      }

      if (setClauses.length === 0) {
        res.status(200).json({ message: "No branch changes were applied", branch: existing });
        return;
      }

      setClauses.push("updated_at = ?");
      params.push(currentTimestampIso());
      await executeTransaction(async () => {
        if (isDeactivationRequested) {
          const lock = await run(
            "UPDATE branches SET updated_at = updated_at WHERE id = ? AND tenant_id = ? AND is_active = 1",
            [branchId, getCurrentTenantId()],
          );
          if (Number(lock.changes || 0) !== 1) {
            const error = new Error("Branch status changed; reload it and retry");
            (error as Error & { status?: number }).status = 409;
            throw error;
          }
          const activeUsers = await get(
            "SELECT COUNT(*) AS total FROM users WHERE branch_id = ? AND tenant_id = ? AND is_active = 1",
            [branchId, getCurrentTenantId()],
          );
          if (Number(activeUsers?.total || 0) > 0) {
            const error = new Error("Cannot deactivate branch while active users are assigned");
            (error as Error & { status?: number }).status = 409;
            throw error;
          }
        }
        await run(
          `
            UPDATE branches
            SET ${setClauses.join(", ")}
            WHERE id = ? AND tenant_id = ?
          `,
          [...params, branchId, getCurrentTenantId()],
        );
        if (isDeactivationRequested) {
          await run("DELETE FROM area_manager_branch_assignments WHERE branch_id = ?", [branchId]);
        }
        await writeAuditLog({
          userId: req.user.sub,
          action: isActivationRequested ? "branch.activated" : isDeactivationRequested ? "branch.deactivated" : "branch.updated",
          targetType: "branch",
          targetId: branchId,
          details: JSON.stringify({ ...changes, previousValues: previousBranchValues(existing, changes) }),
          ipAddress: req.ip,
        });
      });

      hierarchyService.invalidateHierarchyCaches();
      const updatedBranch = await hierarchyService.getBranchById(branchId, { requireActive: false });
      await publishHierarchyEvent({
        eventType: isActivationRequested
          ? "hierarchy.branch.activated"
          : isDeactivationRequested
            ? "hierarchy.branch.deactivated"
            : "hierarchy.branch.updated",
        scopeLevel: "branch",
        regionId: updatedBranch?.region_id || existing.region_id,
        branchId,
        actorUserId: req.user.sub,
        details: changes,
      });
      await invalidateReportCaches();

      res.status(200).json({
        message: isActivationRequested ? "Branch reactivated" : isDeactivationRequested ? "Branch deactivated" : "Branch updated",
        branch: updatedBranch,
      });
    } catch (error) {
      next(error);
    }
  });

  app.delete("/api/branches/:id", authenticate, authorize("admin"), async (req, res, next) => {
    try {
      const branchId = parseId(req.params.id);
      if (!branchId) {
        res.status(400).json({ message: "Invalid branch id" });
        return;
      }
      const branch = await hierarchyService.getBranchById(branchId, { requireActive: false });
      if (!branch) {
        res.status(404).json({ message: "Branch not found" });
        return;
      }
      await executeTransaction(async () => {
        const lock = await run(
          "UPDATE branches SET updated_at = updated_at WHERE id = ? AND tenant_id = ? AND is_active = 1",
          [branchId, getCurrentTenantId()],
        );
        if (Number(lock.changes || 0) !== 1) {
          const error = new Error("Branch status changed; reload it and retry");
          (error as Error & { status?: number }).status = 409;
          throw error;
        }
        const activeUsers = await get(
          "SELECT COUNT(*) AS total FROM users WHERE branch_id = ? AND tenant_id = ? AND is_active = 1",
          [branchId, getCurrentTenantId()],
        );
        if (Number(activeUsers?.total || 0) > 0) {
          const error = new Error("Cannot deactivate branch while active users are assigned");
          (error as Error & { status?: number }).status = 409;
          throw error;
        }
        await run("UPDATE branches SET is_active = 0, updated_at = ? WHERE id = ? AND tenant_id = ?", [
          currentTimestampIso(),
          branchId,
          getCurrentTenantId(),
        ]);
        await run("DELETE FROM area_manager_branch_assignments WHERE branch_id = ?", [branchId]);
        await writeAuditLog({
          userId: req.user.sub,
          action: "branch.deactivated",
          targetType: "branch",
          targetId: branchId,
          details: JSON.stringify({ code: branch.code, name: branch.name }),
          ipAddress: req.ip,
        });
      });
      hierarchyService.invalidateHierarchyCaches();
      await publishHierarchyEvent({
        eventType: "hierarchy.branch.deactivated",
        scopeLevel: "branch",
        regionId: branch.region_id,
        branchId,
        actorUserId: req.user.sub,
        details: { name: branch.name, code: branch.code },
      });
      await invalidateReportCaches();

      res.status(200).json({ message: "Branch deactivated" });
    } catch (error) {
      next(error);
    }
  });

  async function countOwnershipDecisions(branchId: number): Promise<number> {
    const row = await get(
      `SELECT COUNT(*) AS total FROM branch_ownership_events
       WHERE branch_id = ? AND tenant_id = ? AND source NOT IN ('hq_workflow', 'organization_workflow')`,
      [branchId, getCurrentTenantId()],
    );
    return Number(row?.total || 0);
  }

  app.delete("/api/branches/:id/permanent", authenticate, authorize("admin"), async (req, res, next) => {
    try {
      const branchId = parseId(req.params.id);
      if (!branchId) {
        res.status(400).json({ message: "Invalid branch id" });
        return;
      }

      const branch = await hierarchyService.getBranchById(branchId, { requireActive: false });
      if (!branch) {
        res.status(404).json({ message: "Branch not found" });
        return;
      }

      const dependencies = await getBranchDeletionDependencies(branchId);
      // Ownership history (2026-12-13): the "branch created" row alone does not make a
      // branch used, but an assignment or transfer is a recorded decision and blocks
      // permanent deletion like any other linked record.
      const ownershipChanges = await countOwnershipDecisions(branchId);
      if (hasDeletionDependencies(dependencies) || ownershipChanges > 0) {
        res.status(409).json({
          message: "Cannot permanently delete branch with linked records. Reassign or remove linked records first.",
          dependencies: ownershipChanges > 0 ? { ...dependencies, ownershipChanges } : dependencies,
        });
        return;
      }

      await executeTransaction(async () => {
        const lock = await run(
          "UPDATE branches SET updated_at = updated_at WHERE id = ? AND tenant_id = ?",
          [branchId, getCurrentTenantId()],
        );
        if (Number(lock.changes || 0) !== 1) {
          const error = new Error("Branch was not found in this tenant");
          (error as Error & { status?: number }).status = 404;
          throw error;
        }
        const currentDependencies = await getBranchDeletionDependencies(branchId);
        const currentOwnershipChanges = await countOwnershipDecisions(branchId);
        if (currentOwnershipChanges > 0) {
          (currentDependencies as Record<string, number>).ownershipChanges = currentOwnershipChanges;
        }
        if (hasDeletionDependencies(currentDependencies) || currentOwnershipChanges > 0) {
          const error = new Error("Cannot permanently delete branch with linked records. Reassign or remove linked records first.");
          (error as Error & { status?: number; dependencies?: Record<string, number> }).status = 409;
          (error as Error & { dependencies?: Record<string, number> }).dependencies = currentDependencies;
          throw error;
        }
        await run("UPDATE hierarchy_events SET branch_id = NULL WHERE branch_id = ?", [branchId]);
        // Only creation rows remain (checked above); they are copied into the audit entry.
        const creationEvents = await all(
          `SELECT id, to_organization_id, source, reason, actor_user_id, created_at
           FROM branch_ownership_events WHERE branch_id = ? AND tenant_id = ?`,
          [branchId, getCurrentTenantId()],
        );
        await run("DELETE FROM branch_ownership_events WHERE branch_id = ? AND tenant_id = ?", [branchId, getCurrentTenantId()]);
        await run("DELETE FROM branches WHERE id = ? AND tenant_id = ?", [branchId, getCurrentTenantId()]);
        await writeAuditLog({
          userId: req.user.sub,
          action: "branch.deleted",
          targetType: "branch",
          targetId: branchId,
          details: JSON.stringify({
            name: branch.name,
            code: branch.code,
            regionId: branch.region_id,
            permanent: true,
            ownershipHistory: creationEvents,
          }),
          ipAddress: req.ip,
        });
      });
      hierarchyService.invalidateHierarchyCaches();
      await publishHierarchyEvent({
        eventType: "hierarchy.branch.deleted",
        scopeLevel: "region",
        regionId: branch.region_id,
        branchId: null,
        actorUserId: req.user.sub,
        details: {
          deletedBranchId: branchId,
          name: branch.name,
          code: branch.code,
        },
      });
      await invalidateReportCaches();

      res.status(200).json({ message: "Branch deleted permanently" });
    } catch (error) {
      next(error);
    }
  });
}

export {
  registerBranchMutationRoutes,
};
