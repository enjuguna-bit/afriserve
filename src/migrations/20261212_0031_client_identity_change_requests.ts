/**
 * Migration 0031 — maker-checker corrections of client identity fields (SQLite).
 *
 * Business decisions (user, 2026-12-12): loan officers, branch managers and admins
 * can REQUEST a correction of a client's National ID, phone (the M-Pesa "AccountNo")
 * or KRA PIN; only an admin who did not make the request can APPROVE it. KYC status
 * is left as it is.
 *
 * Changes (additive): client_identity_change_requests (old and new values are kept
 * in changes_json for the audit trail); permission 'client.identity_change.request'
 * granted to admin, operations_manager and loan_officer in every tenant. Approval
 * uses the existing admin permission 'client.pii.override'.
 *
 * Rollback (down): drops the table only when it is empty. Grants are kept.
 */
type Run = (sql: string, params?: unknown[]) => Promise<unknown>;
type Get = (sql: string, params?: unknown[]) => Promise<Record<string, unknown> | null | undefined>;
type All = (sql: string, params?: unknown[]) => Promise<Array<Record<string, unknown>>>;

const PERMISSION = {
  permissionId: "client.identity_change.request",
  description: "Request a correction of a client's National ID, phone or KRA PIN (an admin approves)",
};
const GRANT_ROLES = ["admin", "operations_manager", "loan_officer"];

export default {
  id: "20261212_0031_client_identity_change_requests",

  async up({ run, all }: { run: Run; get: Get; all: All }) {
    const tableExists = async (table: string) => (await all(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
      [table],
    )).length > 0;

    await run(`
      CREATE TABLE IF NOT EXISTS "client_identity_change_requests" (
        "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
        "tenant_id" TEXT NOT NULL DEFAULT 'default',
        "client_id" INTEGER NOT NULL,
        "branch_id" INTEGER,
        "status" TEXT NOT NULL DEFAULT 'pending',
        "changes_json" TEXT NOT NULL,
        "reason" TEXT NOT NULL,
        "evidence_url" TEXT,
        "requested_by_user_id" INTEGER NOT NULL,
        "reviewed_by_user_id" INTEGER,
        "review_note" TEXT,
        "requested_at" DATETIME NOT NULL,
        "reviewed_at" DATETIME,
        "applied_at" DATETIME,
        "created_at" DATETIME NOT NULL,
        "updated_at" DATETIME NOT NULL,
        CONSTRAINT "client_identity_change_requests_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
      )
    `);
    await run('CREATE INDEX IF NOT EXISTS "idx_client_identity_change_requests_tenant_id" ON "client_identity_change_requests"("tenant_id")');
    await run('CREATE INDEX IF NOT EXISTS "idx_client_identity_change_requests_client_id" ON "client_identity_change_requests"("client_id")');
    await run('CREATE INDEX IF NOT EXISTS "idx_client_identity_change_requests_tenant_status" ON "client_identity_change_requests"("tenant_id", "status")');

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
    const rows = await all("SELECT id FROM client_identity_change_requests LIMIT 1").catch(() => []);
    if (rows.length > 0) {
      throw new Error("Refusing to roll back 0031: client_identity_change_requests holds audit records");
    }
    await run("DROP TABLE IF EXISTS client_identity_change_requests");
  },
};
