import { all, run } from "../db.js";
import { createLogger } from "./logger.js";
import { getCurrentTenantId } from "../utils/tenantStore.js";
import { getSafeErrorType } from "../utils/logRedaction.js";
import { ensureTenantRoleCatalog } from "./tenantRoleService.js";

const PERMISSION_DEFINITIONS = [
  { permissionId: "user.manage", description: "Create, update, activate, deactivate, and revoke user accounts" },
  { permissionId: "user.create", description: "Create platform user accounts" },
  { permissionId: "user.view", description: "View user profiles, role assignments, and security posture" },
  { permissionId: "user.profile.update", description: "Update user profile and hierarchy assignment" },
  { permissionId: "user.role.assign", description: "Assign or change user roles" },
  { permissionId: "user.permission.manage", description: "Grant or revoke custom user permissions" },
  { permissionId: "client.create", description: "Create and onboard client records" },
  { permissionId: "client.view", description: "View client profiles and history" },
  { permissionId: "client.update", description: "Update client profile fields" },
  { permissionId: "client.kyc.update", description: "Update client KYC status and verification" },
  { permissionId: "client.assign", description: "Reassign client portfolio between officers" },
  { permissionId: "client.profile_refresh.request", description: "Create and assign client profile refresh drafts" },
  { permissionId: "client.profile_refresh.update", description: "Update assigned client profile refresh drafts" },
  { permissionId: "client.profile_refresh.review", description: "Review and approve client profile refresh drafts" },
  { permissionId: "client.pii.override", description: "Override locked client PII fields with an audited reason" },
  { permissionId: "client.identity_change.request", description: "Request a correction of a client's National ID, phone or KRA PIN (an admin approves)" },
  { permissionId: "loan.create", description: "Create loan applications" },
  { permissionId: "loan.view", description: "View loan portfolio data" },
  { permissionId: "loan.approve", description: "Approve high-risk and pending loans" },
  { permissionId: "loan.approval_limit.manage", description: "Set the tenant-wide maximum loan amount branch managers may approve" },
  { permissionId: "loan.limit.allocate", description: "Allocate or override repeat loan limits" },
  { permissionId: "loan.write_off", description: "Write off delinquent or unrecoverable loans" },
  { permissionId: "loan.restructure", description: "Restructure active loans and reprice schedules" },
  { permissionId: "loan.top_up", description: "Top up active loans with additional principal" },
  { permissionId: "loan.refinance", description: "Refinance active loans into revised terms" },
  { permissionId: "loan.term_extension", description: "Extend the term of active loans" },
  { permissionId: "loan.disburse", description: "Disburse approved loans" },
  { permissionId: "loan.reject", description: "Reject pending loan applications" },
  { permissionId: "collection.record", description: "Record collections, repayments, and operational recovery actions" },
  { permissionId: "repayment.reverse", description: "Request and approve repayment reversals (finance maker-checker)" },
  { permissionId: "mobile_money.manage", description: "Operate mobile money disbursement and STK workflows" },
  { permissionId: "mobile_money.reconcile", description: "Review and reconcile mobile money collections" },
  { permissionId: "report.view", description: "View management and portfolio reports" },
  { permissionId: "report.export", description: "Export or deliver report outputs" },
  { permissionId: "audit.view", description: "View audit logs and compliance trails" },
  { permissionId: "hierarchy.manage", description: "Manage hierarchy assignments and organizational scope" },
  { permissionId: "branch.manage", description: "Manage branches and branch-level configuration" },
  { permissionId: "system.config", description: "Access system configuration and operational controls" },
  // HQ / franchise ownership (migration 0032, 2026-12-13).
  { permissionId: "monitor.view", description: "Open the Monitor Tool (HQ, franchise and network performance) within the user's scope" },
  { permissionId: "organization.manage", description: "Create and edit franchise organizations and link users to an organization" },
  { permissionId: "branch.ownership.manage", description: "Assign or transfer branch ownership between HQ and franchise organizations" },
  { permissionId: "organization.branch.create", description: "Create a branch inside an organization the user belongs to" },
] as const;

type PermissionCode = typeof PERMISSION_DEFINITIONS[number]["permissionId"];
type PermissionLookupOptions = {
  tenantId?: string | null;
};

const SUPPORTED_PERMISSION_CODES = PERMISSION_DEFINITIONS.map((item) => item.permissionId);
const logger = createLogger().child("permissionService");

const ROLE_PERMISSION_MATRIX: Record<string, PermissionCode[]> = {
  admin: [...SUPPORTED_PERMISSION_CODES],
  ceo: ["user.view", "client.view", "loan.view", "report.view", "report.export", "audit.view", "monitor.view"],
  // Investors approve loans (business decision 2026-12-12) and need to see them to do so.
  investor: ["loan.view", "loan.approve", "loan.reject", "loan.approval_limit.manage", "report.view"],
  // Investors do not get the central Monitor Tool by default (requirement 2026-12-13);
  // an administrator can grant monitor.view to an individual investor.
  partner: ["report.view", "monitor.view"],
  operations_manager: [
    "client.view",
    "client.assign",
    "client.identity_change.request",
    "client.profile_refresh.request",
    "client.profile_refresh.review",
    "loan.view",
    "loan.approve",
    "loan.limit.allocate",
    "loan.restructure",
    "loan.top_up",
    "loan.refinance",
    "loan.term_extension",
    "loan.disburse",
    "loan.reject",
    "collection.record",
    "mobile_money.manage",
    "mobile_money.reconcile",
    "report.view",
    "audit.view",
    "monitor.view",
  ],
  finance: [
    "client.view",
    "loan.view",
    "loan.approve",
    "loan.limit.allocate",
    "loan.write_off",
    "loan.restructure",
    "loan.top_up",
    "loan.refinance",
    "loan.term_extension",
    "loan.disburse",
    "loan.reject",
    "collection.record",
    "repayment.reverse",
    "mobile_money.manage",
    "mobile_money.reconcile",
    "report.view",
    "report.export",
    "monitor.view",
  ],
  cashier: ["client.view", "loan.view", "loan.disburse", "collection.record", "report.view"],
  area_manager: ["client.view", "client.assign", "loan.view", "loan.approve", "loan.approval_limit.manage", "loan.limit.allocate", "report.view", "monitor.view"],
  loan_officer: [
    "client.create",
    "client.view",
    "client.update",
    "client.kyc.update",
    "client.identity_change.request",
    "client.profile_refresh.request",
    "client.profile_refresh.update",
    "loan.create",
    "loan.view",
    "collection.record",
    "mobile_money.manage",
    "report.view",
  ],
  it: [
    "user.manage",
    "user.create",
    "user.view",
    "user.profile.update",
    "user.role.assign",
    "user.permission.manage",
    "audit.view",
    "hierarchy.manage",
    "branch.manage",
    "system.config",
    "report.view",
  ],
  branch_manager: [
    "client.view",
    "client.identity_change.request",
    "client.profile_refresh.request",
    "client.profile_refresh.review",
    "loan.view",
    "loan.approve",
    "loan.limit.allocate",
    "loan.restructure",
    "loan.top_up",
    "loan.refinance",
    "loan.term_extension",
    "loan.disburse",
    "loan.reject",
    "collection.record",
    "mobile_money.manage",
    "mobile_money.reconcile",
    "report.view",
    "audit.view",
    "monitor.view",
  ],
};

function normalizeRoles(role: string | string[]): string[] {
  return Array.isArray(role)
    ? role.map((entry) => String(entry || "").trim().toLowerCase()).filter(Boolean)
    : [String(role || "").trim().toLowerCase()].filter(Boolean);
}

function hasRolePermissionFallback(role: string | string[], permissionCode: PermissionCode): boolean {
  const normalizedRoles = normalizeRoles(role);

  return normalizedRoles.some((normalizedRole) => {
    const rolePermissions = ROLE_PERMISSION_MATRIX[normalizedRole] || [];
    return rolePermissions.includes(permissionCode);
  });
}

async function checkUserPermission(
  userId: number,
  role: string | string[],
  permissionCode: PermissionCode,
  options: PermissionLookupOptions = {},
): Promise<boolean> {
  const permissions = await getEffectivePermissionsForUser(userId, role, options);
  return permissions.includes(permissionCode);
}

async function getEffectivePermissionsForUser(
  userId: number,
  role: string | string[],
  options: PermissionLookupOptions = {},
): Promise<string[]> {
  const normalizedRoles = normalizeRoles(role);
  const tenantId = String(options.tenantId || getCurrentTenantId()).trim() || getCurrentTenantId();
  const fallbackPermissions = [...new Set(
    normalizedRoles.flatMap((roleId) => ROLE_PERMISSION_MATRIX[roleId] || []),
  )].sort((left, right) => left.localeCompare(right));

  if (!Number.isInteger(Number(userId)) || Number(userId) <= 0) {
    return fallbackPermissions;
  }

  try {
    await ensureTenantRoleCatalog(tenantId);
    const [customRoleRows, explicitRoleRows] = await Promise.all([
      normalizedRoles.length > 0
        ? all(
          `SELECT role, base_role FROM tenant_roles
          WHERE tenant_id = ? AND role LIKE 'custom_%'
             AND role IN (${normalizedRoles.map(() => "?").join(", ")})`,
          [tenantId, ...normalizedRoles],
        )
        : Promise.resolve([]),
      all("SELECT role FROM user_roles WHERE user_id = ?", [userId]),
    ]);
    const explicitlyAssignedRoles = new Set(explicitRoleRows.map((entry) => String(entry.role || "").trim().toLowerCase()));
    const implicitScopeRoles = new Set(
      customRoleRows
        .map((entry) => String(entry.base_role || "").trim().toLowerCase())
        .filter((baseRole) => baseRole && !explicitlyAssignedRoles.has(baseRole)),
    );
    const permissionRoles = normalizedRoles.filter((roleId) => !implicitScopeRoles.has(roleId));
    const rolePermissions = permissionRoles.length > 0
      ? await all(
        `
          SELECT DISTINCT rp.permission_id
          FROM tenant_role_permissions rp
          INNER JOIN tenant_roles tr
            ON tr.tenant_id = rp.tenant_id AND tr.role = rp.role AND tr.is_active = 1
          WHERE rp.tenant_id = ? AND rp.role IN (${permissionRoles.map(() => "?").join(", ")})
        `,
        [tenantId, ...permissionRoles],
      )
      : [];
    const customPermissions = await all(
      `
        SELECT DISTINCT ucp.permission_id
        FROM user_custom_permissions ucp
        INNER JOIN users u ON u.id = ucp.user_id
        WHERE ucp.user_id = ?
          AND u.tenant_id = ?
      `,
      [userId, tenantId],
    );

    return [...new Set([
      ...rolePermissions.map((entry) => String(entry.permission_id || "").trim()).filter(Boolean),
      ...customPermissions.map((entry) => String(entry.permission_id || "").trim()).filter(Boolean),
    ])].sort((left, right) => left.localeCompare(right));
  } catch (error) {
    logger.error("permissions.effective_permissions_lookup_failed", {
      userId,
      roles: normalizedRoles,
      errorType: getSafeErrorType(error),
    });
    // Fail closed for an identified user; stale built-in defaults must not
    // survive a permission store failure after an administrator revokes access.
    return [];
  }
}

function getPermissionCatalog(): Array<{ permissionId: PermissionCode; description: string }> {
  return PERMISSION_DEFINITIONS.map((item) => ({ ...item }));
}

function getRolePermissionMatrix(): Record<string, PermissionCode[]> {
  return Object.fromEntries(
    Object.entries(ROLE_PERMISSION_MATRIX).map(([role, permissions]) => [role, [...permissions]]),
  );
}

async function seedDefaultRolePermissions(): Promise<void> {
  const nowIso = new Date().toISOString();
  const permissionPlaceholders = PERMISSION_DEFINITIONS.map(() => "(?, ?, ?)").join(", ");
  const permissionParams = PERMISSION_DEFINITIONS.flatMap((permission) => [
    permission.permissionId,
    permission.description,
    nowIso,
  ]);
  await run(
    `
      INSERT INTO permissions (permission_id, description, created_at)
      VALUES ${permissionPlaceholders}
      ON CONFLICT(permission_id) DO NOTHING
    `,
    permissionParams,
  );

  const rolePermissionRows = Object.entries(ROLE_PERMISSION_MATRIX)
    .flatMap(([role, permissions]) => permissions.map((permissionId) => ({ role, permissionId })));
  if (rolePermissionRows.length === 0) {
    return;
  }

  const rolePermissionPlaceholders = rolePermissionRows.map(() => "(?, ?, ?)").join(", ");
  const rolePermissionParams = rolePermissionRows.flatMap((entry) => [
    entry.role,
    entry.permissionId,
    nowIso,
  ]);
  await run(
    `
      INSERT INTO role_permissions (role, permission_id, created_at)
      VALUES ${rolePermissionPlaceholders}
      ON CONFLICT(role, permission_id) DO NOTHING
    `,
    rolePermissionParams,
  );
}

export type {
  PermissionCode,
};

export {
  checkUserPermission,
  getEffectivePermissionsForUser,
  getPermissionCatalog,
  getRolePermissionMatrix,
  hasRolePermissionFallback,
  seedDefaultRolePermissions,
  SUPPORTED_PERMISSION_CODES,
};
