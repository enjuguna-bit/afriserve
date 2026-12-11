import { all, get, run } from "../db.js";
import { getRoleCatalog } from "../config/roles.js";
import { getCurrentTenantId } from "../utils/tenantStore.js";

const protectedSystemRoles = new Set(["admin", "it"]);
const roleCatalog = getRoleCatalog();

type TenantRole = {
  role: string;
  label: string;
  description: string;
  base_role: string;
  branch_assignment: string;
  scope_priority: number;
  is_system: number;
  is_protected: number;
  is_active: number;
  created_at?: string;
  updated_at?: string;
};

type TenantRoleDefinition = TenantRole & {
  key: string;
  assigned_users: number;
  active_users: number;
  permissions: Array<{ permission_id: string; description: string }>;
};

async function ensureTenantRoleCatalog(tenantId = getCurrentTenantId()) {
  const now = new Date().toISOString();
  for (const [role, definition] of Object.entries(roleCatalog)) {
    const existing = await get(
      "SELECT role FROM tenant_roles WHERE tenant_id = ? AND role = ? LIMIT 1",
      [tenantId, role],
    );
    if (existing) continue;

    await run(
      `
        INSERT INTO tenant_roles (
          tenant_id, role, label, description, base_role, branch_assignment, scope_priority,
          is_system, is_protected, is_active, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, 1, ?, ?)
        ON CONFLICT (tenant_id, role) DO NOTHING
      `,
      [
        tenantId,
        role,
        definition.label,
        definition.description,
        role,
        definition.branchAssignment,
        Number(definition.scopePriority || 3),
        protectedSystemRoles.has(role) ? 1 : 0,
        now,
        now,
      ],
    );
    await run(
      `
        INSERT INTO tenant_role_permissions (tenant_id, role, permission_id, created_at)
        SELECT ?, rp.role, rp.permission_id, rp.created_at
        FROM role_permissions rp
        WHERE rp.role = ?
        ON CONFLICT (tenant_id, role, permission_id) DO NOTHING
      `,
      [tenantId, role],
    );
  }
}

async function getTenantRoleDefinition(role: unknown, tenantId = getCurrentTenantId()): Promise<TenantRole | null> {
  const roleKey = String(role || "").trim().toLowerCase();
  if (!roleKey) return null;
  if (Object.prototype.hasOwnProperty.call(roleCatalog, roleKey)) {
    await ensureTenantRoleCatalog(tenantId);
  }
  const row = await get(
    `
      SELECT role, label, description, base_role, branch_assignment, scope_priority,
        is_system, is_protected, is_active
      FROM tenant_roles WHERE tenant_id = ? AND role = ? LIMIT 1
    `,
    [tenantId, roleKey],
  );
  return (row as TenantRole | null | undefined) || null;
}

async function listTenantRoleDefinitions(tenantId = getCurrentTenantId()): Promise<TenantRoleDefinition[]> {
  await ensureTenantRoleCatalog(tenantId);
  const roles = await all(
    `
      SELECT r.role, r.label, r.description, r.base_role, r.branch_assignment,
        r.scope_priority, r.is_system, r.is_protected, r.is_active,
        r.created_at, r.updated_at,
        COUNT(DISTINCT ur.user_id) AS assigned_users,
        COUNT(DISTINCT CASE WHEN u.is_active = 1 THEN ur.user_id END) AS active_users
      FROM tenant_roles r
      LEFT JOIN user_roles ur ON ur.role = r.role
      LEFT JOIN users u ON u.id = ur.user_id AND u.tenant_id = r.tenant_id
      WHERE r.tenant_id = ?
      GROUP BY r.role, r.label, r.description, r.base_role, r.branch_assignment,
        r.scope_priority, r.is_system, r.is_protected, r.is_active, r.created_at, r.updated_at
      ORDER BY r.is_system DESC, LOWER(r.label) ASC
    `,
    [tenantId],
  );
  const permissions = await all(
    `
      SELECT rp.role, rp.permission_id, p.description
      FROM tenant_role_permissions rp
      INNER JOIN permissions p ON p.permission_id = rp.permission_id
      INNER JOIN tenant_roles tr ON tr.tenant_id = rp.tenant_id AND tr.role = rp.role
      WHERE rp.tenant_id = ?
      ORDER BY rp.role ASC, rp.permission_id ASC
    `,
    [tenantId],
  );
  const permissionMap = new Map<string, Array<{ permission_id: string; description: string }>>();
  for (const row of permissions) {
    const role = String(row.role || "");
    permissionMap.set(role, [...(permissionMap.get(role) || []), {
      permission_id: String(row.permission_id || ""),
      description: String(row.description || ""),
    }]);
  }
  return roles.map((row) => ({
    ...row,
    key: String(row.role || ""),
    permissions: permissionMap.get(String(row.role || "")) || [],
  })) as TenantRoleDefinition[];
}

async function getRoleAuthorizationAliases(roles: string[], tenantId = getCurrentTenantId()): Promise<string[]> {
  const normalizedRoles = [...new Set(roles.map((role) => String(role || "").trim().toLowerCase()).filter(Boolean))];
  if (normalizedRoles.length === 0) return [];
  const placeholders = normalizedRoles.map(() => "?").join(", ");
  const rows = await all(
    `
      SELECT role, base_role FROM tenant_roles
      WHERE tenant_id = ? AND is_active = 1 AND role IN (${placeholders})
    `,
    [tenantId, ...normalizedRoles],
  );
  return [...new Set([
    ...normalizedRoles,
    ...rows.map((row) => String(row.base_role || "").trim().toLowerCase()).filter(Boolean),
  ])];
}

export {
  ensureTenantRoleCatalog,
  getTenantRoleDefinition,
  getRoleAuthorizationAliases,
  listTenantRoleDefinitions,
};
