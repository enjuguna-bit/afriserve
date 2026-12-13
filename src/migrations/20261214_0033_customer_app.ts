/**
 * Migration 0033 — customer app accounts and customer repeat-loan requests (SQLite).
 *
 * Business decisions (user, 2026-12-14):
 *  - Customers get into the app with a one-time activation code issued by staff
 *    (valid 24 hours), then set a PIN. Only hashes are stored.
 *  - A customer may request a repeat loan when a previous loan is fully repaid,
 *    nothing is active, overdue or pending, and KYC is verified; the amount is
 *    capped at 1.5x the last repaid principal and the product maximum.
 *  - The officer in charge recommends (creating the loan through the normal staff
 *    workflow) or declines; the branch manager approves and disburses.
 *
 * Changes (additive): client_app_accounts, customer_loan_requests.
 * Rollback (down): drops each table only when it is empty.
 */
type Run = (sql: string, params?: unknown[]) => Promise<unknown>;
type Get = (sql: string, params?: unknown[]) => Promise<Record<string, unknown> | null | undefined>;
type All = (sql: string, params?: unknown[]) => Promise<Array<Record<string, unknown>>>;

export default {
  id: "20261214_0033_customer_app",

  async up({ run }: { run: Run; get: Get; all: All }) {
    await run(`
      CREATE TABLE IF NOT EXISTS "client_app_accounts" (
        "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
        "tenant_id" TEXT NOT NULL DEFAULT 'default',
        "client_id" INTEGER NOT NULL,
        "phone" TEXT NOT NULL,
        "pin_hash" TEXT,
        "status" TEXT NOT NULL DEFAULT 'invited',
        "activation_code_hash" TEXT,
        "activation_expires_at" DATETIME,
        "failed_attempts" INTEGER NOT NULL DEFAULT 0,
        "locked_until" DATETIME,
        "token_version" INTEGER NOT NULL DEFAULT 0,
        "invited_by_user_id" INTEGER NOT NULL,
        "activated_at" DATETIME,
        "last_login_at" DATETIME,
        "created_at" DATETIME NOT NULL,
        "updated_at" DATETIME NOT NULL,
        CONSTRAINT "client_app_accounts_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
      )
    `);
    await run('CREATE UNIQUE INDEX IF NOT EXISTS "uq_client_app_accounts_tenant_client" ON "client_app_accounts"("tenant_id", "client_id")');
    await run('CREATE UNIQUE INDEX IF NOT EXISTS "uq_client_app_accounts_tenant_phone" ON "client_app_accounts"("tenant_id", "phone")');

    await run(`
      CREATE TABLE IF NOT EXISTS "customer_loan_requests" (
        "id" INTEGER NOT NULL PRIMARY KEY AUTOINCREMENT,
        "tenant_id" TEXT NOT NULL DEFAULT 'default',
        "client_id" INTEGER NOT NULL,
        "branch_id" INTEGER,
        "officer_id" INTEGER,
        "product_id" INTEGER,
        "requested_principal" DECIMAL NOT NULL,
        "requested_term_weeks" INTEGER NOT NULL,
        "max_eligible_principal" DECIMAL NOT NULL,
        "purpose" TEXT,
        "status" TEXT NOT NULL DEFAULT 'submitted',
        "reviewed_by_user_id" INTEGER,
        "review_note" TEXT,
        "reviewed_at" DATETIME,
        "loan_id" INTEGER,
        "created_at" DATETIME NOT NULL,
        "updated_at" DATETIME NOT NULL,
        CONSTRAINT "customer_loan_requests_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "clients" ("id") ON DELETE RESTRICT ON UPDATE CASCADE
      )
    `);
    await run('CREATE INDEX IF NOT EXISTS "idx_customer_loan_requests_tenant_status" ON "customer_loan_requests"("tenant_id", "status")');
    await run('CREATE INDEX IF NOT EXISTS "idx_customer_loan_requests_client_id" ON "customer_loan_requests"("client_id")');
    await run('CREATE INDEX IF NOT EXISTS "idx_customer_loan_requests_tenant_officer" ON "customer_loan_requests"("tenant_id", "officer_id")');
  },

  async down({ run, all }: { run: Run; get: Get; all: All }) {
    for (const table of ["customer_loan_requests", "client_app_accounts"]) {
      const rows = await all(`SELECT id FROM ${table} LIMIT 1`).catch(() => []);
      if (rows.length > 0) {
        throw new Error(`Refusing to roll back 0033: ${table} holds records`);
      }
    }
    await run("DROP TABLE IF EXISTS customer_loan_requests");
    await run("DROP TABLE IF EXISTS client_app_accounts");
  },
};
