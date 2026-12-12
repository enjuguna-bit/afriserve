import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import { createReportQueryService } from "../src/services/reportQueryService.js";
import { businessDateSql, resolveBusinessDateParam } from "../src/domain/businessDate.js";

// Decision 2026-12-12: days past due use the Kenya business day (UTC+3), the same
// rule as the portfolio and arrears reports. An installment stored at 22:00 UTC on
// 30 Nov is due on 1 Dec in Kenya, so on 30 Dec it is 29 days past due (not PAR30).
function buildService() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE loans (
      id INTEGER PRIMARY KEY, tenant_id TEXT NOT NULL, branch_id INTEGER,
      principal REAL, balance REAL, status TEXT, disbursed_at TEXT
    );
    CREATE TABLE loan_installments (
      id INTEGER PRIMARY KEY, loan_id INTEGER, due_date TEXT, status TEXT,
      amount_due REAL, amount_paid REAL
    );
    INSERT INTO loans VALUES (1, 'default', 1, 1000, 800, 'active', '2026-11-01T08:00:00.000Z');
    INSERT INTO loans VALUES (2, 'other-tenant', 1, 1000, 900, 'active', '2026-11-01T08:00:00.000Z');
    INSERT INTO loan_installments VALUES (1, 1, '2026-11-30T22:00:00.000Z', 'pending', 200, 0);
    INSERT INTO loan_installments VALUES (2, 2, '2026-11-01T00:00:00.000Z', 'pending', 200, 0);
  `);
  const service = createReportQueryService({
    get: async (sql: string, params: unknown[] = []) => db.prepare(sql).get(...(params as any[])) as any,
    all: async (sql: string, params: unknown[] = []) => db.prepare(sql).all(...(params as any[])) as any[],
    hierarchyService: {
      buildScopeCondition: () => ({ sql: "", params: [] }),
      isBranchInScope: () => true,
    },
    resolveCachedReport: async ({ compute }: { compute: () => Promise<any> }) => compute(),
  } as any);
  return { db, service };
}

test("capital adequacy measures days past due on the Kenya business day", async () => {
  const { db, service } = buildService();
  const scope = { level: "hq", branchIds: [] };

  const dec30 = await service.getCapitalAdequacyReport({ user: { sub: 1 }, scope, overdueAsOf: "2026-12-30" }) as any;
  assert.equal(dec30.par1_balance, 800, "overdue loan counts in PAR1");
  assert.equal(dec30.par30_balance, 0, "29 Kenya days past due is not PAR30 (UTC counting would say 30)");

  const dec31 = await service.getCapitalAdequacyReport({ user: { sub: 1 }, scope, overdueAsOf: "2026-12-31" }) as any;
  assert.equal(dec31.par30_balance, 800, "30 Kenya days past due is PAR30");

  // Same business-date rule the portfolio/arrears reports use.
  const row = db.prepare(`SELECT ${businessDateSql("due_date")} AS d FROM loan_installments WHERE id = 1`).get() as { d: string };
  assert.equal(row.d, "2026-12-01");
  assert.equal(resolveBusinessDateParam("2026-12-30T23:59:59.999Z"), "2026-12-30");
  assert.equal(resolveBusinessDateParam("2026-12-30T22:30:00.000Z"), "2026-12-31");

  // Other tenant's loan never leaks into the default tenant's figures.
  assert.equal(dec31.par30_balance, 800);
  db.close();
});
