import assert from "node:assert/strict";
import Database from "better-sqlite3";
import test from "node:test";
import { registerBranchReportRoutes } from "../src/routes/modules/branchReportRouteModule.js";
import { runWithTenant } from "../src/utils/tenantStore.js";

type Call = { sql: string; params: unknown[] };
type Handler = (req: any, res: any, next: (error?: unknown) => void) => Promise<void> | void;

function compact(sql: string) {
  return sql.replace(/\s+/g, " ").trim().toLowerCase();
}

test("hierarchy performance report filters branches and clients by the active tenant", async () => {
  const calls: Call[] = [];
  const routes = new Map<string, Handler>();
  const app = {
    get: (path: string, ...handlers: Handler[]) => { routes.set(`GET ${path}`, handlers.at(-1)!); },
  };

  registerBranchReportRoutes({
    app: app as any,
    authenticate: () => undefined,
    authorize: () => () => undefined,
    hierarchyService: {
      buildScopeCondition: () => ({ sql: "", params: [] }),
    } as any,
    getScope: async () => ({ level: "all", branchIds: [] }),
    get: async (sql, params = []) => { calls.push({ sql, params }); return {}; },
    all: async (sql, params = []) => { calls.push({ sql, params }); return []; },
  } as any);

  const handler = routes.get("GET /api/reports/hierarchy/performance");
  assert.ok(handler);
  const res = {
    statusCode: 200,
    body: null as any,
    status(code: number) { this.statusCode = code; return this; },
    json(payload: unknown) { this.body = payload; return this; },
  };

  await runWithTenant("tenant-a", () => handler({ query: {}, user: { sub: 7 } }, res, () => undefined));

  assert.equal(res.statusCode, 200);
  assert.equal(calls.length, 3);
  const [summary, branches, officers] = calls.map((call) => ({ ...call, sql: compact(call.sql) }));
  assert.match(summary.sql, /left join clients c on c\.id = l\.client_id and c\.tenant_id = l\.tenant_id/);
  assert.ok(branches.sql.includes("from clients where tenant_id = ?"));
  assert.ok(branches.sql.includes("from loans where tenant_id = ?"));
  assert.ok(branches.sql.includes("left join client_counts c on c.branch_id = b.id and c.tenant_id = b.tenant_id"));
  assert.ok(branches.sql.includes("left join loan_metrics l on l.branch_id = b.id and l.tenant_id = b.tenant_id"));
  assert.ok(branches.sql.includes("where 1=1 and b.tenant_id = ?"));
  assert.deepEqual(branches.params, ["tenant-a", "tenant-a", "tenant-a"]);
  assert.match(officers.sql, /inner join branches b on b\.id = u\.branch_id and b\.tenant_id = u\.tenant_id/);
});

test("hierarchy performance report avoids cross-tenant rows and branch join multiplication", async () => {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE regions (id INTEGER PRIMARY KEY, name TEXT, code TEXT);
    CREATE TABLE branches (id INTEGER PRIMARY KEY, name TEXT, code TEXT, region_id INTEGER, tenant_id TEXT);
    CREATE TABLE clients (id INTEGER PRIMARY KEY, branch_id INTEGER, tenant_id TEXT);
    CREATE TABLE loans (
      id INTEGER PRIMARY KEY, branch_id INTEGER, tenant_id TEXT, client_id INTEGER,
      status TEXT, repaid_total REAL, balance REAL, created_by_user_id INTEGER
    );
    CREATE TABLE users (
      id INTEGER PRIMARY KEY, full_name TEXT, email TEXT, branch_id INTEGER,
      tenant_id TEXT, role TEXT
    );
    INSERT INTO regions VALUES (1, 'Central', 'C');
    INSERT INTO branches VALUES (1, 'Tenant A Branch', 'A-1', 1, 'tenant-a');
    INSERT INTO branches VALUES (2, 'Tenant B Branch', 'B-1', 1, 'tenant-b');
    INSERT INTO clients VALUES (1, 1, 'tenant-a');
    INSERT INTO clients VALUES (2, 1, 'tenant-a');
    INSERT INTO clients VALUES (3, 2, 'tenant-b');
    INSERT INTO loans VALUES (1, 1, 'tenant-a', 1, 'active', 20, 80, NULL);
    INSERT INTO loans VALUES (2, 1, 'tenant-a', 3, 'active', 10, 90, NULL);
  `);

  const routes = new Map<string, Handler>();
  const app = {
    get: (path: string, ...handlers: Handler[]) => { routes.set(`GET ${path}`, handlers.at(-1)!); },
  };
  registerBranchReportRoutes({
    app: app as any,
    authenticate: () => undefined,
    authorize: () => () => undefined,
    hierarchyService: {
      buildScopeCondition: () => ({ sql: "", params: [] }),
    } as any,
    getScope: async () => ({ level: "all", branchIds: [] }),
    get: async (sql, params = []) => db.prepare(sql).get(...params as any[]) as any,
    all: async (sql, params = []) => db.prepare(sql).all(...params as any[]) as any[],
  } as any);

  try {
    const handler = routes.get("GET /api/reports/hierarchy/performance");
    assert.ok(handler);
    const res = {
      statusCode: 200,
      body: null as any,
      status(code: number) { this.statusCode = code; return this; },
      json(payload: unknown) { this.body = payload; return this; },
    };
    await runWithTenant("tenant-a", () => handler({ query: {}, user: { sub: 7 } }, res, () => undefined));

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.summary, {
      total_loans: 2,
      total_clients: 1,
      active_loans: 2,
      repaid_total: 30,
      outstanding_balance: 170,
    });
    assert.equal(res.body.branchPerformance.length, 1);
    assert.deepEqual(
      Object.fromEntries(Object.entries(res.body.branchPerformance[0]).filter(([key]) => [
        "branch_id", "total_clients", "total_loans", "active_loans", "repaid_total", "outstanding_balance",
      ].includes(key))),
      { branch_id: 1, total_clients: 2, total_loans: 2, active_loans: 2, repaid_total: 30, outstanding_balance: 170 },
    );
  } finally {
    db.close();
  }
});
