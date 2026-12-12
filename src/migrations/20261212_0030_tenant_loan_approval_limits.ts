/**
 * Migration 0030 — tenant-wide loan approval limits (SQLite).
 *
 * Business decisions (user, 2026-12-12): investors approve loans of any amount;
 * admins, area managers and investors can set one tenant-wide maximum principal
 * that branch managers may approve. Admins stay unlimited.
 *
 * Changes (additive): tenant_loan_approval_limits table; permission
 * 'loan.approval_limit.manage' granted to admin, area_manager and investor in
 * every tenant that has those roles.
 *
 * Rollback (down): drops the table only when it is empty. Grants are kept.
 */
type Run = (sql: string, params?: unknown[]) => Promise<unknown>;
type Get = (sql: string, params?: unknown[]) => Promise<Record<string, unknown> | null | undefined>;
type All = (sql: string, params?: unknown[]) => Promise<Array<Record<string, unknown>>>;

const PERMISSION = {
  permissionId: "loan.approval_limit.manage",
  description: "Set the tenant-wide maximum loan amount branch managers may approve",
};
const GRANT_ROLES = ["admin", "area_manager", "investor"];

export default {
  id: "20261212_0030_tenant_loan_approval_limits",

  async up({ run, all }: { run: Run; get: Get; all: All }) {
    const tableExists = async (table: string) => (await all(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
      [table],
    )).length > 0;

    await run(`
      CREATE TABLE IF NOT EXISTS "tenant_loan_approval_limits" (
        "tenant_id" TEXT NOT NULL,
        "role" TEXT NOT NULL,
        "max_principal" DECIMAL NOT NULL,
        "updated_by_user_id" INTEGER,
        "updated_at" DATETIME NOT NULL,
        PRIMARY KEY ("tenant_id", "role")
      )
    `);

    const now = new Date().toISOString();
    if (!(await tableExists("permissions"))) return;
    await run(
      "INSERT INTO permissions (permission_id, description, created_at) VALUES (?, ?, ?) ON CONFLICT(permission_id) DO NOTHING",
      [PERMISSION.permissionId, PERMISSION.description, now],
    );
    for (const role of GRANT_ROLES) {
      if (await tableExists("role_permissions")) {
        await run(
          "INSERT INTO role_permissions (role, permission_id, created_at) VALUES (?, ?, ?) ON CONFLICT(role, permission_id) DO NOTHING",
          [role, PERMISSION.permissionId, now],
        );
      }
      if (await tableExists("tenant_role_permissions") && await tableExists("tenant_roles")) {
        await run(
          `INSERT INTO tenant_role_permissions (tenant_id, role, permission_id, created_at)
           SELECT tr.tenant_id, tr.role, ?, ? FROM tenant_roles tr WHERE tr.role = ?
           ON CONFLICT(tenant_id, role, permission_id) DO NOTHING`,
          [PERMISSION.permissionId, now, role],
        );
      }
    }
  },

  async down({ run, all }: { run: Run; get: Get; all: All }) {
    const rows = await all("SELECT tenant_id FROM tenant_loan_approval_limits LIMIT 1").catch(() => []);
    if (rows.length > 0) {
      throw new Error("Refusing to roll back 0030: tenant_loan_approval_limits holds configured limits");
    }
    await run("DROP TABLE IF EXISTS tenant_loan_approval_limits");
  },
};
