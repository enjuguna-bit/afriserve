/**
 * Migration 0032 — HQ / franchise branch ownership (SQLite).
 *
 * Requirement (user, 2026-12-13): every branch belongs either to Head Office (HQ) or to
 * one investor's franchise organization, and the ownership drives scoping, dashboards
 * and the Monitor Tool. Ownership is a property of the branch, not of a user role.
 *
 * Changes (additive only, nothing is deleted or rewritten):
 *  - organizations: one 'hq' organization per tenant (enforced by a partial unique
 *    index) plus any number of 'franchise' organizations;
 *  - branches.organization_id / ownership_source / created_by_user_id;
 *  - users.organization_id: links investor and partner accounts to their organization;
 *  - branch_ownership_events: history of every ownership assignment or transfer;
 *  - permissions monitor.view, organization.manage, branch.ownership.manage and
 *    organization.branch.create with their default role grants.
 *
 * Existing branches are NOT classified: no existing record says reliably who owns a
 * branch, so they stay unclassified (organization_id NULL) and are listed for an
 * administrator to review. Unclassified branches are excluded from HQ-only and
 * franchise-only figures and shown as a separate line in network figures.
 *
 * Rollback (down): refuses when any branch or user has been linked or any ownership
 * event exists; otherwise drops the new table/indexes. SQLite cannot drop the added
 * columns on older versions, so they are left in place (NULL, unused).
 */
type Run = (sql: string, params?: unknown[]) => Promise<unknown>;
type Get = (sql: string, params?: unknown[]) => Promise<Record<string, unknown> | null | undefined>;
type All = (sql: string, params?: unknown[]) => Promise<Array<Record<string, unknown>>>;

const PERMISSIONS: Array<{ permissionId: string; description: string; roles: string[] }> = [
  {
    permissionId: "monitor.view",
    description: "Open the Monitor Tool (HQ, franchise and network performance) within the user's scope",
    roles: ["admin", "ceo", "finance", "operations_manager", "area_manager", "partner"],
  },
  {
    permissionId: "organization.manage",
    description: "Create and edit franchise organizations and link users to an organization",
    roles: ["admin"],
  },
  {
    permissionId: "branch.ownership.manage",
    description: "Assign or transfer branch ownership between HQ and franchise organizations",
    roles: ["admin"],
  },
  {
    permissionId: "organization.branch.create",
    description: "Create a branch inside an organization the user belongs to",
    roles: ["admin"],
  },
];

export default {
  id: "20261213_0032_branch_ownership_organizations",

  async up({ run, all }: { run: Run; get: Get; all: All }) {
    const tableExists = async (table: string) => (await all(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
      [table],
    )).length > 0;
    const columnExists = async (table: string, column: string) => (await all(`PRAGMA table_info(${table})`))
      .some((row) => String(row.name) === column);

    await run(`
      CREATE TABLE IF NOT EXISTS "organizations" (
        "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
        "tenant_id" TEXT NOT NULL DEFAULT 'default',
        "org_type" TEXT NOT NULL CHECK ("org_type" IN ('hq', 'franchise')),
        "name" TEXT NOT NULL,
        "code" TEXT NOT NULL,
        "investor_name" TEXT,
        "contact_phone" TEXT,
        "contact_email" TEXT,
        "is_active" INTEGER NOT NULL DEFAULT 1,
        "created_by_user_id" INTEGER,
        "created_at" DATETIME NOT NULL,
        "updated_at" DATETIME NOT NULL
      )
    `);
    await run('CREATE UNIQUE INDEX IF NOT EXISTS "organizations_tenant_code_key" ON "organizations"("tenant_id", "code")');
    await run(`CREATE UNIQUE INDEX IF NOT EXISTS "organizations_one_hq_per_tenant" ON "organizations"("tenant_id") WHERE "org_type" = 'hq'`);
    await run('CREATE INDEX IF NOT EXISTS "idx_organizations_tenant_type" ON "organizations"("tenant_id", "org_type")');

    if (await tableExists("branches")) {
      if (!(await columnExists("branches", "organization_id"))) {
        await run('ALTER TABLE "branches" ADD COLUMN "organization_id" INTEGER REFERENCES "organizations"("id") ON DELETE RESTRICT');
      }
      if (!(await columnExists("branches", "ownership_source"))) {
        await run('ALTER TABLE "branches" ADD COLUMN "ownership_source" TEXT');
      }
      if (!(await columnExists("branches", "created_by_user_id"))) {
        await run('ALTER TABLE "branches" ADD COLUMN "created_by_user_id" INTEGER');
      }
      await run('CREATE INDEX IF NOT EXISTS "idx_branches_organization_id" ON "branches"("organization_id")');
    }

    if (await tableExists("users") && !(await columnExists("users", "organization_id"))) {
      await run('ALTER TABLE "users" ADD COLUMN "organization_id" INTEGER REFERENCES "organizations"("id") ON DELETE SET NULL');
      await run('CREATE INDEX IF NOT EXISTS "idx_users_organization_id" ON "users"("organization_id")');
    }

    await run(`
      CREATE TABLE IF NOT EXISTS "branch_ownership_events" (
        "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
        "tenant_id" TEXT NOT NULL DEFAULT 'default',
        "branch_id" INTEGER NOT NULL,
        "from_organization_id" INTEGER,
        "to_organization_id" INTEGER NOT NULL,
        "source" TEXT NOT NULL,
        "reason" TEXT,
        "actor_user_id" INTEGER,
        "created_at" DATETIME NOT NULL,
        CONSTRAINT "branch_ownership_events_branch_id_fkey" FOREIGN KEY ("branch_id") REFERENCES "branches" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
      )
    `);
    await run('CREATE INDEX IF NOT EXISTS "idx_branch_ownership_events_branch" ON "branch_ownership_events"("tenant_id", "branch_id")');

    // One HQ organization per known tenant. Branches are deliberately left unclassified.
    const now = new Date().toISOString();
    const tenantIds = new Set<string>(["default"]);
    if (await tableExists("tenants")) {
      for (const row of await all("SELECT id FROM tenants")) tenantIds.add(String(row.id));
    }
    if (await tableExists("branches")) {
      for (const row of await all("SELECT DISTINCT tenant_id FROM branches")) tenantIds.add(String(row.tenant_id));
    }
    for (const tenantId of tenantIds) {
      await run(
        `INSERT INTO organizations (tenant_id, org_type, name, code, is_active, created_at, updated_at)
         VALUES (?, 'hq', 'Head Office', 'HQ', 1, ?, ?) ON CONFLICT DO NOTHING`,
        [tenantId, now, now],
      );
    }

    if (!(await tableExists("permissions"))) return;
    for (const permission of PERMISSIONS) {
      await run(
        "INSERT INTO permissions (permission_id, description, created_at) VALUES (?, ?, ?) ON CONFLICT(permission_id) DO NOTHING",
        [permission.permissionId, permission.description, now],
      );
      for (const role of permission.roles) {
        if (await tableExists("role_permissions")) {
          await run(
            "INSERT INTO role_permissions (role, permission_id, created_at) VALUES (?, ?, ?) ON CONFLICT(role, permission_id) DO NOTHING",
            [role, permission.permissionId, now],
          );
        }
        if (await tableExists("tenant_role_permissions") && await tableExists("tenant_roles")) {
          await run(
            `INSERT INTO tenant_role_permissions (tenant_id, role, permission_id, created_at)
             SELECT tr.tenant_id, tr.role, ?, ? FROM tenant_roles tr WHERE tr.role = ?
             ON CONFLICT(tenant_id, role, permission_id) DO NOTHING`,
            [permission.permissionId, now, role],
          );
        }
      }
    }
  },

  async down({ run, all }: { run: Run; get: Get; all: All }) {
    const linkedBranches = await all("SELECT id FROM branches WHERE organization_id IS NOT NULL LIMIT 1").catch(() => []);
    const linkedUsers = await all("SELECT id FROM users WHERE organization_id IS NOT NULL LIMIT 1").catch(() => []);
    const events = await all("SELECT id FROM branch_ownership_events LIMIT 1").catch(() => []);
    if (linkedBranches.length > 0 || linkedUsers.length > 0 || events.length > 0) {
      throw new Error("Refusing to roll back 0032: branch ownership has been assigned; unassign it deliberately first");
    }
    await run("DROP TABLE IF EXISTS branch_ownership_events");
    await run("DROP INDEX IF EXISTS idx_branches_organization_id");
    await run("DROP INDEX IF EXISTS idx_users_organization_id");
    // organizations stays: SQLite keeps the FK columns that reference it.
  },
};
