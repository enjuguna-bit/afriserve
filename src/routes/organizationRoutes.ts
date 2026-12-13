/**
 * HQ / franchise organizations (requirement 2026-12-13).
 *
 *   GET   /api/organizations                  organizations visible to the caller
 *   GET   /api/organizations/ownership-review unclassified branches + evidence (admins)
 *   GET   /api/organizations/:id              one organization with its branches
 *   POST  /api/organizations                  create a franchise organization
 *   PATCH /api/organizations/:id              edit name / contacts / active flag
 *   PUT   /api/users/:id/organization         link an investor or partner to an organization
 *
 * Branch creation inside an organization and ownership transfers live with the branch
 * routes (POST /api/organizations/:id/branches, POST /api/branches/:id/ownership).
 * The organization type (hq / franchise) can never be changed through the API.
 */
import { z } from "zod";
import { requireAnyPermission } from "../middleware/permissions.js";
import { createOrganizationService, OrganizationError } from "../services/organizationService.js";
import { getCurrentTenantId } from "../utils/tenantStore.js";

type Deps = {
  run: (sql: string, params?: unknown[]) => Promise<any>;
  get: (sql: string, params?: unknown[]) => Promise<Record<string, any> | null | undefined>;
  all: (sql: string, params?: unknown[]) => Promise<Array<Record<string, any>>>;
  executeTransaction: (callback: (tx: any) => any) => Promise<any>;
  authenticate: (...args: any[]) => any;
  parseId: (value: unknown) => number | null;
  writeAuditLog: (payload: Record<string, any>) => Promise<void> | void;
  hierarchyService: {
    resolveHierarchyScope: (user: unknown) => Promise<any>;
    invalidateHierarchyCaches: (options?: { userId?: number | null }) => void;
  };
};

const organizationCodeSchema = z.string().trim().min(2).max(20).regex(/^[A-Za-z0-9_-]+$/, "Use letters, digits, - or _");
const createOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(120),
  code: organizationCodeSchema,
  investorName: z.string().trim().min(2).max(120).optional(),
  contactPhone: z.string().trim().min(6).max(40).optional(),
  contactEmail: z.string().trim().toLowerCase().email().optional(),
}).strict();
const updateOrganizationSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  investorName: z.string().trim().min(2).max(120).nullable().optional(),
  contactPhone: z.string().trim().min(6).max(40).nullable().optional(),
  contactEmail: z.string().trim().toLowerCase().email().nullable().optional(),
  isActive: z.boolean().optional(),
}).strict().refine((payload) => Object.keys(payload).length > 0, { message: "Provide at least one field to update" });
const linkUserSchema = z.object({
  organizationId: z.number().int().positive().nullable(),
  reason: z.string().trim().min(3).max(500).optional(),
}).strict();

const LINKABLE_ROLES = new Set(["investor", "partner"]);

export function registerOrganizationRoutes(app: any, deps: Deps) {
  const { run, get, all, executeTransaction, authenticate, parseId, writeAuditLog, hierarchyService } = deps;
  const organizationService = createOrganizationService({ get, all, run });
  const manageOrganizations = requireAnyPermission("organization.manage");

  function fail(error: unknown, res: any, next: any) {
    if (error instanceof OrganizationError) {
      res.status(error.status).json({ message: error.message });
      return;
    }
    next(error);
  }

  /** Organization ids the caller may see; null means all of the tenant's. */
  async function visibleOrganizationIds(req: any): Promise<number[] | null> {
    const scope = await hierarchyService.resolveHierarchyScope(req.user);
    if (scope?.level === "hq") return null;
    const ids = new Set<number>();
    if (scope?.organizationId) ids.add(Number(scope.organizationId));
    const branchIds: number[] = Array.isArray(scope?.branchIds) ? scope.branchIds : [];
    if (branchIds.length > 0) {
      const rows = await all(
        `SELECT DISTINCT organization_id FROM branches
         WHERE tenant_id = ? AND organization_id IS NOT NULL AND id IN (${branchIds.map(() => "?").join(", ")})`,
        [getCurrentTenantId(), ...branchIds],
      );
      rows.forEach((row) => ids.add(Number(row.organization_id)));
    }
    return [...ids].filter((id) => Number.isInteger(id) && id > 0);
  }

  app.get("/api/organizations", authenticate, async (req: any, res: any, next: any) => {
    try {
      const ids = await visibleOrganizationIds(req);
      const organizations = await organizationService.listOrganizations({ organizationIds: ids });
      const unclassified = ids === null
        ? await get("SELECT COUNT(*) AS total FROM branches WHERE tenant_id = ? AND organization_id IS NULL", [getCurrentTenantId()])
        : null;
      res.status(200).json({
        organizations,
        unclassifiedBranchCount: unclassified ? Number(unclassified.total || 0) : null,
      });
    } catch (error) {
      fail(error, res, next);
    }
  });

  app.get(
    "/api/organizations/ownership-review",
    authenticate,
    requireAnyPermission("branch.ownership.manage"),
    async (_req: any, res: any, next: any) => {
      try {
        res.status(200).json({ branches: await organizationService.listOwnershipReviewQueue() });
      } catch (error) {
        fail(error, res, next);
      }
    },
  );

  app.get("/api/organizations/:id", authenticate, async (req: any, res: any, next: any) => {
    try {
      const organizationId = parseId(req.params.id);
      if (!organizationId) {
        res.status(400).json({ message: "Invalid organization id" });
        return;
      }
      const ids = await visibleOrganizationIds(req);
      if (ids !== null && !ids.includes(organizationId)) {
        res.status(403).json({ message: "Forbidden: organization is outside your scope" });
        return;
      }
      const [organization] = await organizationService.listOrganizations({ organizationIds: [organizationId] });
      if (!organization) {
        res.status(404).json({ message: "Organization not found" });
        return;
      }
      const branches = await all(
        `SELECT id, name, code, town, county, is_active, ownership_source, created_at
         FROM branches WHERE organization_id = ? AND tenant_id = ? ORDER BY name ASC`,
        [organizationId, getCurrentTenantId()],
      );
      const users = ids === null
        ? await all(
          "SELECT id, full_name, email, role, is_active FROM users WHERE organization_id = ? AND tenant_id = ? ORDER BY full_name ASC",
          [organizationId, getCurrentTenantId()],
        )
        : [];
      res.status(200).json({ organization, branches, users });
    } catch (error) {
      fail(error, res, next);
    }
  });

  app.post("/api/organizations", authenticate, manageOrganizations, async (req: any, res: any, next: any) => {
    try {
      const payload = createOrganizationSchema.parse(req.body);
      let created: Record<string, any> | null = null;
      await executeTransaction(async () => {
        created = await organizationService.createFranchiseOrganization({ ...payload, actorUserId: Number(req.user.sub) });
        await writeAuditLog({
          userId: req.user.sub,
          action: "organization.created",
          targetType: "organization",
          targetId: Number((created as any)?.id) || null,
          details: JSON.stringify({ orgType: "franchise", name: payload.name, code: payload.code.toUpperCase() }),
          ipAddress: req.ip,
        });
      });
      res.status(201).json(created);
    } catch (error) {
      fail(error, res, next);
    }
  });

  app.patch("/api/organizations/:id", authenticate, manageOrganizations, async (req: any, res: any, next: any) => {
    try {
      const organizationId = parseId(req.params.id);
      if (!organizationId) {
        res.status(400).json({ message: "Invalid organization id" });
        return;
      }
      const payload = updateOrganizationSchema.parse(req.body);
      let result: { before: Record<string, any>; after: Record<string, any> | null } | null = null;
      await executeTransaction(async () => {
        result = await organizationService.updateOrganization(organizationId, payload);
        await writeAuditLog({
          userId: req.user.sub,
          action: "organization.updated",
          targetType: "organization",
          targetId: organizationId,
          details: JSON.stringify({ changes: payload }),
          ipAddress: req.ip,
        });
      });
      hierarchyService.invalidateHierarchyCaches();
      res.status(200).json((result as any)?.after || null);
    } catch (error) {
      fail(error, res, next);
    }
  });

  app.put("/api/users/:id/organization", authenticate, manageOrganizations, async (req: any, res: any, next: any) => {
    try {
      const userId = parseId(req.params.id);
      if (!userId) {
        res.status(400).json({ message: "Invalid user id" });
        return;
      }
      const payload = linkUserSchema.parse(req.body);
      const target = await get("SELECT id, role FROM users WHERE id = ? AND tenant_id = ?", [userId, getCurrentTenantId()]);
      if (!target) {
        res.status(404).json({ message: "User not found" });
        return;
      }
      if (!LINKABLE_ROLES.has(String(target.role || "").toLowerCase())) {
        res.status(400).json({
          message: "Only investor and partner accounts are linked to an organization. Branch staff follow their branch; HQ roles see the whole network.",
        });
        return;
      }
      let result: Record<string, any> | null = null;
      await executeTransaction(async () => {
        result = await organizationService.setUserOrganization(userId, payload.organizationId);
        await writeAuditLog({
          userId: req.user.sub,
          action: "user.organization.changed",
          targetType: "user",
          targetId: userId,
          details: JSON.stringify({ ...result, reason: payload.reason || null }),
          ipAddress: req.ip,
        });
      });
      hierarchyService.invalidateHierarchyCaches({ userId });
      res.status(200).json(result);
    } catch (error) {
      fail(error, res, next);
    }
  });
}
