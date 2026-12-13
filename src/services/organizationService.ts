/**
 * HQ / franchise organizations and branch ownership (requirement 2026-12-13).
 *
 * Model:
 *  - organizations: exactly one 'hq' row per tenant, any number of 'franchise' rows
 *    (one per investor organization);
 *  - branches.organization_id: the owner. NULL means "unclassified": the branch existed
 *    before ownership was introduced and an administrator has not yet confirmed it;
 *  - users.organization_id: links investor / partner accounts to their organization;
 *  - branch_ownership_events: every assignment or transfer, with actor and reason.
 *
 * Ownership type is never stored on the branch: it is read from the owning
 * organization, so a branch cannot say "franchise" while pointing at HQ.
 * All queries are restricted to the current tenant.
 */
import { getCurrentTenantId } from "../utils/tenantStore.js";

export type OrganizationType = "hq" | "franchise";
export type OwnershipType = OrganizationType | "unclassified";
export type OwnershipSource = "hq_workflow" | "organization_workflow" | "admin_assignment" | "admin_transfer";

type Get = (sql: string, params?: unknown[]) => Promise<Record<string, any> | null | undefined>;
type All = (sql: string, params?: unknown[]) => Promise<Array<Record<string, any>>>;
type Run = (sql: string, params?: unknown[]) => Promise<any>;

export interface OrganizationServiceDeps {
  get: Get;
  all: All;
  run: Run;
}

export class OrganizationError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** SQL column list giving a branch's ownership; join `organizations <alias>` on b.organization_id. */
export function ownershipColumnsSql(orgAlias = "o"): string {
  return `
    ${orgAlias}.id AS organization_id,
    ${orgAlias}.name AS organization_name,
    ${orgAlias}.code AS organization_code,
    COALESCE(${orgAlias}.org_type, 'unclassified') AS ownership_type
  `;
}

export function ownershipLabel(type: unknown): string {
  if (type === "hq") return "HQ Branch";
  if (type === "franchise") return "Franchise Branch";
  return "Unclassified";
}

export function createOrganizationService({ get, all, run }: OrganizationServiceDeps) {
  async function ensureHqOrganization(tenantId = getCurrentTenantId()): Promise<Record<string, any>> {
    const existing = await get(
      "SELECT * FROM organizations WHERE tenant_id = ? AND org_type = 'hq'",
      [tenantId],
    );
    if (existing) return existing;
    const now = new Date().toISOString();
    // The partial unique index organizations_one_hq_per_tenant makes concurrent calls safe.
    await run(
      `INSERT INTO organizations (tenant_id, org_type, name, code, is_active, created_at, updated_at)
       VALUES (?, 'hq', 'Head Office', 'HQ', 1, ?, ?) ON CONFLICT DO NOTHING`,
      [tenantId, now, now],
    );
    const created = await get("SELECT * FROM organizations WHERE tenant_id = ? AND org_type = 'hq'", [tenantId]);
    if (!created) throw new OrganizationError(500, "Head Office organization could not be created");
    return created;
  }

  async function getOrganization(organizationId: number): Promise<Record<string, any> | null> {
    const row = await get(
      "SELECT * FROM organizations WHERE id = ? AND tenant_id = ?",
      [organizationId, getCurrentTenantId()],
    );
    return row || null;
  }

  async function listOrganizations(options: { organizationIds?: number[] | null } = {}) {
    await ensureHqOrganization();
    const tenantId = getCurrentTenantId();
    const ids = options.organizationIds;
    if (ids && ids.length === 0) return [];
    const idClause = ids ? `AND o.id IN (${ids.map(() => "?").join(", ")})` : "";
    return all(
      `
        SELECT
          o.id, o.org_type, o.name, o.code, o.investor_name, o.contact_phone, o.contact_email,
          o.is_active, o.created_at, o.updated_at,
          (SELECT COUNT(*) FROM branches b WHERE b.organization_id = o.id AND b.tenant_id = o.tenant_id) AS branch_count,
          (SELECT COUNT(*) FROM branches b WHERE b.organization_id = o.id AND b.tenant_id = o.tenant_id AND b.is_active = 1) AS active_branch_count,
          (SELECT COUNT(*) FROM users u WHERE u.organization_id = o.id AND u.tenant_id = o.tenant_id AND u.is_active = 1) AS linked_user_count
        FROM organizations o
        WHERE o.tenant_id = ? ${idClause}
        ORDER BY CASE WHEN o.org_type = 'hq' THEN 0 ELSE 1 END, o.name ASC
      `,
      [tenantId, ...(ids || [])],
    );
  }

  async function createFranchiseOrganization(input: {
    name: string;
    code: string;
    investorName?: string | null;
    contactPhone?: string | null;
    contactEmail?: string | null;
    actorUserId: number;
  }) {
    const tenantId = getCurrentTenantId();
    const code = input.code.trim().toUpperCase();
    if (code === "HQ") throw new OrganizationError(400, "The code HQ is reserved for Head Office");
    const duplicate = await get("SELECT id FROM organizations WHERE tenant_id = ? AND code = ?", [tenantId, code]);
    if (duplicate) throw new OrganizationError(409, "An organization with this code already exists");
    const now = new Date().toISOString();
    const insert = await run(
      `INSERT INTO organizations (tenant_id, org_type, name, code, investor_name, contact_phone, contact_email, is_active, created_by_user_id, created_at, updated_at)
       VALUES (?, 'franchise', ?, ?, ?, ?, ?, 1, ?, ?, ?)`,
      [tenantId, input.name.trim(), code, input.investorName || null, input.contactPhone || null, input.contactEmail || null, input.actorUserId, now, now],
    );
    const id = Number(insert?.lastID || 0);
    const created = id
      ? await getOrganization(id)
      : await get("SELECT * FROM organizations WHERE tenant_id = ? AND code = ?", [tenantId, code]);
    if (!created) throw new OrganizationError(500, "Organization could not be created");
    return created;
  }

  async function updateOrganization(organizationId: number, changes: {
    name?: string;
    investorName?: string | null;
    contactPhone?: string | null;
    contactEmail?: string | null;
    isActive?: boolean;
  }) {
    const existing = await getOrganization(organizationId);
    if (!existing) throw new OrganizationError(404, "Organization not found");
    if (existing.org_type === "hq" && changes.isActive === false) {
      throw new OrganizationError(400, "Head Office cannot be deactivated");
    }
    if (changes.isActive === false) {
      const active = await get(
        "SELECT COUNT(*) AS total FROM branches WHERE organization_id = ? AND tenant_id = ? AND is_active = 1",
        [organizationId, getCurrentTenantId()],
      );
      if (Number(active?.total || 0) > 0) {
        throw new OrganizationError(409, "Deactivate or transfer this organization's active branches first");
      }
    }
    const sets: string[] = [];
    const params: unknown[] = [];
    if (changes.name !== undefined) { sets.push("name = ?"); params.push(changes.name.trim()); }
    if (changes.investorName !== undefined) { sets.push("investor_name = ?"); params.push(changes.investorName || null); }
    if (changes.contactPhone !== undefined) { sets.push("contact_phone = ?"); params.push(changes.contactPhone || null); }
    if (changes.contactEmail !== undefined) { sets.push("contact_email = ?"); params.push(changes.contactEmail || null); }
    if (changes.isActive !== undefined) { sets.push("is_active = ?"); params.push(changes.isActive ? 1 : 0); }
    if (sets.length === 0) return { before: existing, after: existing };
    sets.push("updated_at = ?");
    params.push(new Date().toISOString());
    await run(`UPDATE organizations SET ${sets.join(", ")} WHERE id = ? AND tenant_id = ?`, [...params, organizationId, getCurrentTenantId()]);
    return { before: existing, after: await getOrganization(organizationId) };
  }

  /** Ownership of one branch in the current tenant (null when the branch does not exist). */
  async function getBranchOwnership(branchId: number) {
    const row = await get(
      `
        SELECT b.id AS branch_id, b.name AS branch_name, b.ownership_source, b.created_by_user_id,
          ${ownershipColumnsSql("o")}
        FROM branches b
        LEFT JOIN organizations o ON o.id = b.organization_id AND o.tenant_id = b.tenant_id
        WHERE b.id = ? AND b.tenant_id = ?
      `,
      [branchId, getCurrentTenantId()],
    );
    return row || null;
  }

  /** Branch id -> ownership for every branch of the tenant. */
  async function getOwnershipMap(): Promise<Map<number, Record<string, any>>> {
    const rows = await all(
      `
        SELECT b.id AS branch_id, ${ownershipColumnsSql("o")}
        FROM branches b
        LEFT JOIN organizations o ON o.id = b.organization_id AND o.tenant_id = b.tenant_id
        WHERE b.tenant_id = ?
      `,
      [getCurrentTenantId()],
    );
    return new Map(rows.map((row) => [Number(row.branch_id), row]));
  }

  async function listOrganizationBranchIds(organizationId: number, { activeOnly = false } = {}): Promise<number[]> {
    const rows = await all(
      `SELECT id FROM branches WHERE organization_id = ? AND tenant_id = ? ${activeOnly ? "AND is_active = 1" : ""} ORDER BY id ASC`,
      [organizationId, getCurrentTenantId()],
    );
    return rows.map((row) => Number(row.id)).filter((id) => Number.isInteger(id) && id > 0);
  }

  /**
   * Sets a branch's owner. Writes the branch, the ownership history row and nothing
   * else; the caller writes the audit log inside the same transaction.
   */
  async function assignBranchOwnership(input: {
    branchId: number;
    organizationId: number;
    source: OwnershipSource;
    reason?: string | null;
    actorUserId: number | null;
  }) {
    const tenantId = getCurrentTenantId();
    const organization = await getOrganization(input.organizationId);
    if (!organization) throw new OrganizationError(404, "Organization not found");
    if (Number(organization.is_active) !== 1) throw new OrganizationError(400, "Organization is inactive");
    const current = await getBranchOwnership(input.branchId);
    if (!current) throw new OrganizationError(404, "Branch not found");
    const fromOrganizationId = current.organization_id ? Number(current.organization_id) : null;
    if (fromOrganizationId === input.organizationId) {
      throw new OrganizationError(409, "The branch already belongs to this organization");
    }
    const now = new Date().toISOString();
    // Compare-and-set on the previous owner so two concurrent transfers cannot both win.
    const update = await run(
      `UPDATE branches SET organization_id = ?, ownership_source = ?, updated_at = ?
       WHERE id = ? AND tenant_id = ? AND ${fromOrganizationId === null ? "organization_id IS NULL" : "organization_id = ?"}`,
      [input.organizationId, input.source, now, input.branchId, tenantId, ...(fromOrganizationId === null ? [] : [fromOrganizationId])],
    );
    if (update && typeof update.changes === "number" && update.changes !== 1) {
      throw new OrganizationError(409, "Branch ownership changed while this request was running; reload and retry");
    }
    await run(
      `INSERT INTO branch_ownership_events (tenant_id, branch_id, from_organization_id, to_organization_id, source, reason, actor_user_id, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [tenantId, input.branchId, fromOrganizationId, input.organizationId, input.source, input.reason || null, input.actorUserId, now],
    );
    return {
      branchId: input.branchId,
      from: fromOrganizationId === null
        ? { organizationId: null, ownershipType: "unclassified" as OwnershipType }
        : { organizationId: fromOrganizationId, ownershipType: current.ownership_type as OwnershipType, name: current.organization_name },
      to: { organizationId: input.organizationId, ownershipType: organization.org_type as OwnershipType, name: organization.name },
    };
  }

  async function listOwnershipHistory(branchId: number) {
    return all(
      `
        SELECT e.id, e.branch_id, e.from_organization_id, fo.name AS from_organization_name, fo.org_type AS from_ownership_type,
          e.to_organization_id, tor.name AS to_organization_name, tor.org_type AS to_ownership_type,
          e.source, e.reason, e.actor_user_id, u.full_name AS actor_name, e.created_at
        FROM branch_ownership_events e
        LEFT JOIN organizations fo ON fo.id = e.from_organization_id
        LEFT JOIN organizations tor ON tor.id = e.to_organization_id
        LEFT JOIN users u ON u.id = e.actor_user_id
        WHERE e.branch_id = ? AND e.tenant_id = ?
        ORDER BY e.created_at DESC, e.id DESC
      `,
      [branchId, getCurrentTenantId()],
    );
  }

  /**
   * Unclassified branches with the evidence an administrator needs to decide. Nothing
   * here is used to classify automatically: assignments and capital show access and
   * funding, not ownership.
   */
  async function listOwnershipReviewQueue() {
    const tenantId = getCurrentTenantId();
    return all(
      `
        SELECT
          b.id AS branch_id, b.name AS branch_name, b.code AS branch_code, b.is_active, b.created_at,
          r.name AS region_name,
          (SELECT COUNT(*) FROM loans l WHERE l.branch_id = b.id AND l.tenant_id = b.tenant_id) AS loan_count,
          (SELECT COUNT(*) FROM clients c WHERE c.branch_id = b.id AND c.tenant_id = b.tenant_id) AS client_count,
          (SELECT COUNT(*) FROM area_manager_branch_assignments a INNER JOIN users u ON u.id = a.user_id
             WHERE a.branch_id = b.id AND u.tenant_id = b.tenant_id AND u.role = 'investor') AS assigned_investor_count,
          (SELECT COUNT(*) FROM area_manager_branch_assignments a INNER JOIN users u ON u.id = a.user_id
             WHERE a.branch_id = b.id AND u.tenant_id = b.tenant_id AND u.role = 'partner') AS assigned_partner_count,
          (SELECT COUNT(*) FROM capital_transactions ct
             WHERE ct.branch_id = b.id AND ct.tenant_id = b.tenant_id AND ct.submitted_by_role = 'investor') AS investor_capital_count
        FROM branches b
        LEFT JOIN regions r ON r.id = b.region_id
        WHERE b.tenant_id = ? AND b.organization_id IS NULL
        ORDER BY b.is_active DESC, b.name ASC
      `,
      [tenantId],
    );
  }

  /** Links (or unlinks, organizationId null) a user to an organization. */
  async function setUserOrganization(userId: number, organizationId: number | null) {
    const tenantId = getCurrentTenantId();
    const user = await get("SELECT id, role, organization_id FROM users WHERE id = ? AND tenant_id = ?", [userId, tenantId]);
    if (!user) throw new OrganizationError(404, "User not found");
    if (organizationId !== null) {
      const organization = await getOrganization(organizationId);
      if (!organization) throw new OrganizationError(404, "Organization not found");
      if (Number(organization.is_active) !== 1) throw new OrganizationError(400, "Organization is inactive");
      // Existing branch assignments must sit inside the organization, otherwise the
      // link would silently widen or contradict the user's access.
      const outside = await all(
        `SELECT a.branch_id, b.name FROM area_manager_branch_assignments a
         INNER JOIN branches b ON b.id = a.branch_id
         WHERE a.user_id = ? AND b.tenant_id = ? AND (b.organization_id IS NULL OR b.organization_id <> ?)`,
        [userId, tenantId, organizationId],
      );
      if (outside.length > 0) {
        throw new OrganizationError(
          409,
          `Remove branch assignments outside this organization first: ${outside.map((row) => row.name).join(", ")}`,
        );
      }
    }
    await run("UPDATE users SET organization_id = ? WHERE id = ? AND tenant_id = ?", [organizationId, userId, tenantId]);
    return { userId, previousOrganizationId: user.organization_id ? Number(user.organization_id) : null, organizationId };
  }

  async function getUserOrganizationId(userId: number): Promise<number | null> {
    const row = await get("SELECT organization_id FROM users WHERE id = ? AND tenant_id = ?", [userId, getCurrentTenantId()]);
    const id = Number(row?.organization_id || 0);
    return Number.isInteger(id) && id > 0 ? id : null;
  }

  return {
    ensureHqOrganization,
    getOrganization,
    listOrganizations,
    createFranchiseOrganization,
    updateOrganization,
    getBranchOwnership,
    getOwnershipMap,
    listOrganizationBranchIds,
    assignBranchOwnership,
    listOwnershipHistory,
    listOwnershipReviewQueue,
    setUserOrganization,
    getUserOrganizationId,
  };
}

export type OrganizationService = ReturnType<typeof createOrganizationService>;
