/**
 * Migration 0028 — tenant-scoped accounting batches and period locks (SQLite).
 *
 * Audit finding (2026-12-12): gl_batch_runs, gl_period_locks,
 * gl_trial_balance_snapshots, gl_balance_snapshots and gl_accounting_batches had
 * no tenant_id and were unique per (type, date) across ALL tenants, so:
 *   - the first tenant's EOD for a date made every other tenant's EOD a no-op
 *     ("already_ran"), skipping their daily interest accrual and returning the
 *     first tenant's batch summary;
 *   - one tenant's period close locked every tenant's ledger for that date.
 *
 * Changes (additive; no row is deleted or has amounts changed):
 *   1. tenant_id TEXT NOT NULL DEFAULT 'default' on the five tables;
 *   2. existing period locks are COPIED to every other tenant so that no period
 *      that was closed for a tenant becomes open (conservative: nothing reopens);
 *   3. per-(type, date) unique indexes become per-(tenant, type, date);
 *   4. the gl_journals period-lock trigger only considers the journal's own tenant.
 *
 * Rollback: forward-only like other runtime migrations; to revert, restore the
 * pre-migration backup or the audit-baseline-2026-12-12 tag. The tenant_id
 * columns are harmless to older code, which ignores them.
 */
type Run = (sql: string, params?: unknown[]) => Promise<unknown>;
type Get = (sql: string, params?: unknown[]) => Promise<Record<string, unknown> | null | undefined>;
type All = (sql: string, params?: unknown[]) => Promise<Array<Record<string, unknown>>>;

const TABLES = [
  "gl_batch_runs",
  "gl_period_locks",
  "gl_trial_balance_snapshots",
  "gl_balance_snapshots",
  "gl_accounting_batches",
] as const;

export default {
  id: "20261212_0028_tenant_scoped_accounting_batches",

  async up({ run, all }: { run: Run; get: Get; all: All }) {
    const tableExists = async (table: string) => (await all(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?",
      [table],
    )).length > 0;
    const columnExists = async (table: string, column: string) => (await all(`PRAGMA table_info(${table})`))
      .some((row) => String(row.name || "").toLowerCase() === column);

    for (const table of TABLES) {
      if (!(await tableExists(table))) continue;
      if (!(await columnExists(table, "tenant_id"))) {
        await run(`ALTER TABLE ${table} ADD COLUMN tenant_id TEXT NOT NULL DEFAULT 'default'`);
      }
    }

    // Old global uniques (Prisma-named and runtime-named variants).
    for (const indexName of [
      "gl_batch_runs_batch_type_effective_date_key",
      "idx_gl_batch_runs_type_date",
      "gl_period_locks_lock_type_lock_date_key",
      "idx_gl_period_locks_type_date",
      "gl_balance_snapshots_snapshot_date_account_id_branch_id_currency_key",
      "idx_gl_balance_snapshot_unique",
      "uniq_gl_accounting_batches_type_effective_date",
    ]) {
      await run(`DROP INDEX IF EXISTS ${indexName}`);
    }

    if (await tableExists("gl_period_locks")) {
      // Preserve closed periods for every tenant before locks become tenant-specific.
      if (await tableExists("tenants")) {
        await run(`
          INSERT INTO gl_period_locks (
            tenant_id, batch_run_id, lock_type, lock_date, status, note, locked_by_user_id, locked_at, created_at
          )
          SELECT t.id, NULL, l.lock_type, l.lock_date, l.status,
                 COALESCE(l.note, 'Copied from pre-tenant global lock (migration 0028)'),
                 l.locked_by_user_id, l.locked_at, l.created_at
          FROM gl_period_locks l
          CROSS JOIN tenants t
          WHERE l.tenant_id = 'default'
            AND t.id <> 'default'
            AND NOT EXISTS (
              SELECT 1 FROM gl_period_locks existing
              WHERE existing.tenant_id = t.id
                AND existing.lock_type = l.lock_type
                AND existing.lock_date = l.lock_date
            )
        `);
      }
      await run("CREATE UNIQUE INDEX IF NOT EXISTS uniq_gl_period_locks_tenant_type_date ON gl_period_locks(tenant_id, lock_type, lock_date)");
      await run("CREATE INDEX IF NOT EXISTS idx_gl_period_locks_tenant_id ON gl_period_locks(tenant_id)");
    }
    if (await tableExists("gl_batch_runs")) {
      await run("CREATE UNIQUE INDEX IF NOT EXISTS uniq_gl_batch_runs_tenant_type_date ON gl_batch_runs(tenant_id, batch_type, effective_date)");
      await run("CREATE INDEX IF NOT EXISTS idx_gl_batch_runs_tenant_id ON gl_batch_runs(tenant_id)");
    }
    if (await tableExists("gl_balance_snapshots")) {
      await run("CREATE UNIQUE INDEX IF NOT EXISTS uniq_gl_balance_snapshots_tenant_date_account ON gl_balance_snapshots(tenant_id, snapshot_date, account_id, branch_id, currency)");
    }
    if (await tableExists("gl_trial_balance_snapshots")) {
      await run("CREATE INDEX IF NOT EXISTS idx_gl_trial_balance_snapshots_tenant_date ON gl_trial_balance_snapshots(tenant_id, snapshot_date)");
    }
    if (await tableExists("gl_accounting_batches")) {
      await run("CREATE UNIQUE INDEX IF NOT EXISTS uniq_gl_accounting_batches_tenant_type_date ON gl_accounting_batches(tenant_id, batch_type, effective_date)");
    }

    // The posting guard must only consider locks of the journal's own tenant.
    if (await tableExists("gl_journals")) {
      await run("DROP TRIGGER IF EXISTS trg_gl_journals_lock_guard_insert");
      await run(`
        CREATE TRIGGER IF NOT EXISTS trg_gl_journals_lock_guard_insert
        BEFORE INSERT ON gl_journals
        FOR EACH ROW
        WHEN EXISTS (
          SELECT 1
          FROM gl_period_locks pl
          WHERE LOWER(TRIM(COALESCE(pl.status, ''))) = 'locked'
            AND LOWER(TRIM(COALESCE(pl.lock_type, ''))) = 'eod'
            AND COALESCE(pl.tenant_id, 'default') = COALESCE(NEW.tenant_id, 'default')
            AND date(pl.lock_date) = date(COALESCE(NEW.posted_at, datetime('now')))
        )
        BEGIN
          SELECT RAISE(ABORT, 'GL period is locked for posting date');
        END
      `);
    }
  },

  async down() {
    // Forward-only runtime migration (see header).
  },
};
