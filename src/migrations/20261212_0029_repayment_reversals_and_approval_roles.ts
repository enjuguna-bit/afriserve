/**
 * Migration 0029 — repayment reversals and loan-approval roles (SQLite).
 *
 * Business decisions (user, 2026-12-12):
 *   - Repayment reversals are made by the finance role with maker-checker
 *     (requester and approver are different finance users, and neither may be
 *     the user who recorded the repayment). Reversals are allowed only while
 *     the repayment's posting date is in an open period, and a reversal that
 *     leaves a closed loan owing money reopens it.
 *   - Loans are approved by branch managers (operations_manager), admins and
 *     investors.
 *
 * Changes (additive; no existing row is changed or deleted):
 *   1. repayment_reversals table (compensating records; repayments stay intact);
 *   2. approval_requests type guard also accepts 'repayment_reversal';
 *   3. permission 'repayment.reverse' for finance; investors gain loan.view,
 *      loan.approve and loan.reject in every tenant that has the investor role.
 *
 * Rollback (down): drops repayment_reversals only when it is empty and restores
 * the previous type guard only when no 'repayment_reversal' request exists, so
 * it never deletes financial records. Permission grants are kept (removing them
 * could also remove grants a tenant administrator made by hand).
 */
type Run = (sql: string, params?: unknown[]) => Promise<unknown>;
type Get = (sql: string, params?: unknown[]) => Promise<Record<string, unknown> | null | undefined>;
type All = (sql: string, params?: unknown[]) => Promise<Array<Record<string, unknown>>>;

const PREVIOUS_REQUEST_TYPES = [
  "loan_restructure",
  "loan_write_off",
  "loan_top_up",
  "loan_refinance",
  "loan_term_extension",
];
const REQUEST_TYPES = [...PREVIOUS_REQUEST_TYPES, "repayment_reversal"];

const NEW_PERMISSIONS = [
  { permissionId: "repayment.reverse", description: "Request and approve repayment reversals (finance maker-checker)" },
];

const ROLE_GRANTS: Array<{ role: string; permissionId: string }> = [
  { role: "finance", permissionId: "repayment.reverse" },
  { role: "investor", permissionId: "loan.view" },
  { role: "investor", permissionId: "loan.approve" },
  { role: "investor", permissionId: "loan.reject" },
];

async function recreateRequestTypeGuard(run: Run, types: string[]) {
  const list = types.map((type) => `'${type}'`).join(", ");
  await run("DROP TRIGGER IF EXISTS trg_approval_request_type_insert");
  await run("DROP TRIGGER IF EXISTS trg_approval_request_type_update");
  await run(`
    CREATE TRIGGER IF NOT EXISTS trg_approval_request_type_insert
    BEFORE INSERT ON approval_requests
    FOR EACH ROW
    WHEN NEW.request_type NOT IN (${list})
    BEGIN
      SELECT RAISE(ABORT, 'Invalid approval request type');
    END
  `);
  await run(`
    CREATE TRIGGER IF NOT EXISTS trg_approval_request_type_update
    BEFORE UPDATE OF request_type ON approval_requests
    FOR EACH ROW
    WHEN NEW.request_type NOT IN (${list})
    BEGIN
      SELECT RAISE(ABORT, 'Invalid approval request type');
    END
  `);
}

export default {
  id: "20261212_0029_repayment_reversals_and_approval_roles",

  async up({ run, all }: { run: Run; get: Get; all: All }) {
    const tableExists = async (table: string) => (await all(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
      [table],
    )).length > 0;

    await run(`
      CREATE TABLE IF NOT EXISTS "repayment_reversals" (
        "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
        "tenant_id" TEXT NOT NULL DEFAULT 'default',
        "repayment_id" INTEGER NOT NULL,
        "loan_id" INTEGER NOT NULL,
        "approval_request_id" INTEGER,
        "amount" DECIMAL NOT NULL,
        "applied_amount" DECIMAL NOT NULL DEFAULT 0,
        "penalty_amount" DECIMAL NOT NULL DEFAULT 0,
        "interest_amount" DECIMAL NOT NULL DEFAULT 0,
        "principal_amount" DECIMAL NOT NULL DEFAULT 0,
        "overpayment_amount" DECIMAL NOT NULL DEFAULT 0,
        "reason" TEXT NOT NULL,
        "requested_by_user_id" INTEGER NOT NULL,
        "approved_by_user_id" INTEGER NOT NULL,
        "journal_id" INTEGER,
        "loan_status_before" TEXT NOT NULL,
        "loan_status_after" TEXT NOT NULL,
        "reversed_at" DATETIME NOT NULL,
        "created_at" DATETIME NOT NULL,
        CONSTRAINT "repayment_reversals_repayment_id_fkey" FOREIGN KEY ("repayment_id") REFERENCES "repayments" ("id") ON DELETE RESTRICT ON UPDATE CASCADE,
        CONSTRAINT "repayment_reversals_loan_id_fkey" FOREIGN KEY ("loan_id") REFERENCES "loans" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
      )
    `);
    await run('CREATE UNIQUE INDEX IF NOT EXISTS "repayment_reversals_repayment_id_key" ON "repayment_reversals"("repayment_id")');
    await run('CREATE INDEX IF NOT EXISTS "idx_repayment_reversals_tenant_id" ON "repayment_reversals"("tenant_id")');
    await run('CREATE INDEX IF NOT EXISTS "idx_repayment_reversals_loan_id" ON "repayment_reversals"("loan_id")');
    await run('CREATE INDEX IF NOT EXISTS "idx_repayment_reversals_tenant_reversed_at" ON "repayment_reversals"("tenant_id", "reversed_at")');

    if (await tableExists("approval_requests")) {
      await recreateRequestTypeGuard(run, REQUEST_TYPES);
    }

    const now = new Date().toISOString();
    if (await tableExists("permissions")) {
      for (const permission of NEW_PERMISSIONS) {
        await run(
          "INSERT INTO permissions (permission_id, description, created_at) VALUES (?, ?, ?) ON CONFLICT(permission_id) DO NOTHING",
          [permission.permissionId, permission.description, now],
        );
      }
    }
    for (const grant of ROLE_GRANTS) {
      if (await tableExists("role_permissions")) {
        await run(
          `INSERT INTO role_permissions (role, permission_id, created_at)
           SELECT ?, ?, ? WHERE EXISTS (SELECT 1 FROM permissions WHERE permission_id = ?)
           ON CONFLICT(role, permission_id) DO NOTHING`,
          [grant.role, grant.permissionId, now, grant.permissionId],
        );
      }
      if (await tableExists("tenant_role_permissions") && await tableExists("tenant_roles")) {
        await run(
          `INSERT INTO tenant_role_permissions (tenant_id, role, permission_id, created_at)
           SELECT tr.tenant_id, tr.role, ?, ?
           FROM tenant_roles tr
           WHERE tr.role = ?
             AND EXISTS (SELECT 1 FROM permissions WHERE permission_id = ?)
           ON CONFLICT(tenant_id, role, permission_id) DO NOTHING`,
          [grant.permissionId, now, grant.role, grant.permissionId],
        );
      }
    }
  },

  async down({ run, all }: { run: Run; get: Get; all: All }) {
    const reversalRows = await all("SELECT id FROM repayment_reversals LIMIT 1").catch(() => []);
    if (reversalRows.length > 0) {
      throw new Error("Refusing to roll back 0029: repayment_reversals holds financial records");
    }
    const pendingTypeRows = await all(
      "SELECT id FROM approval_requests WHERE request_type = 'repayment_reversal' LIMIT 1",
    ).catch(() => []);
    if (pendingTypeRows.length > 0) {
      throw new Error("Refusing to roll back 0029: repayment_reversal approval requests exist");
    }
    await run("DROP TABLE IF EXISTS repayment_reversals");
    await recreateRequestTypeGuard(run, PREVIOUS_REQUEST_TYPES);
  },
};
