import assert from "node:assert/strict";
import Database from "better-sqlite3";
import test from "node:test";
import { registerBranchReadRoutes } from "../src/routes/modules/branchReadRouteModule.js";
import { runWithTenant } from "../src/utils/tenantStore.js";

type Handler = (req: any, res: any, next: (error?: unknown) => void) => Promise<void> | void;

test("branch list only returns branches owned by the active tenant, including for HQ scope", async () => {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE regions (id INTEGER PRIMARY KEY, name TEXT, code TEXT);
    CREATE TABLE branches (
      id INTEGER PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT, code TEXT,
      location_address TEXT, county TEXT, town TEXT, contact_phone TEXT,
      contact_email TEXT, region_id INTEGER, is_active INTEGER,
      created_at TEXT, updated_at TEXT,
      organization_id INTEGER, ownership_source TEXT, created_by_user_id INTEGER
    );
    CREATE TABLE organizations (id INTEGER PRIMARY KEY, tenant_id TEXT NOT NULL, org_type TEXT NOT NULL, name TEXT, code TEXT);
    INSERT INTO regions VALUES (1, 'Central', 'C');
    INSERT INTO organizations VALUES (10, 'tenant-a', 'hq', 'Head Office', 'HQ');
    INSERT INTO organizations VALUES (11, 'tenant-a', 'franchise', 'Nakuru Ventures', 'NV');
    INSERT INTO organizations VALUES (20, 'tenant-b', 'hq', 'Head Office', 'HQ');
    INSERT INTO branches VALUES (1, 'tenant-a', 'Tenant A branch', 'A-1', '', '', '', '', '', 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, 10, 'hq_workflow', NULL);
    INSERT INTO branches VALUES (2, 'tenant-b', 'Tenant B branch', 'B-1', '', '', '', '', '', 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, 20, 'hq_workflow', NULL);
    INSERT INTO branches VALUES (3, 'tenant-a', 'Tenant A franchise', 'A-2', '', '', '', '', '', 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, 11, 'organization_workflow', NULL);
    INSERT INTO branches VALUES (4, 'tenant-a', 'Tenant A legacy', 'A-3', '', '', '', '', '', 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP, NULL, NULL, NULL);
  `);

  const routes = new Map<string, Handler>();
  const app = {
    get: (path: string, ...handlers: Handler[]) => { routes.set(`GET ${path}`, handlers.at(-1)!); },
  };
  registerBranchReadRoutes({
    app: app as any,
    authenticate: () => undefined,
    authorize: () => () => undefined,
    parseId: (value: unknown) => Number(value) > 0 ? Number(value) : null,
    hierarchyService: {
      buildScopeCondition: () => ({ sql: "", params: [] }),
      getRegions: async () => [],
      getBranchesByIds: async () => [],
      isBranchInScope: () => true,
      getBranchById: async () => null,
    } as any,
    hierarchyEventService: null,
    run: async () => ({ changes: 0 }),
    get: async (sql: string, params: unknown[] = []) => db.prepare(sql).get(...params as any[]) as any,
    all: async (sql: string, params: unknown[] = []) => db.prepare(sql).all(...params as any[]) as any[],
    writeAuditLog: async () => undefined,
    normalizeBranchCode: (value: unknown) => String(value || ""),
    ensureUniqueBranchCode: async (value: unknown) => String(value || ""),
    getScope: async () => ({ level: "hq", branchIds: [] }),
    getBranchDeletionDependencies: async () => ({}),
    hasDeletionDependencies: () => false,
    publishHierarchyEvent: async () => undefined,
    invalidateReportCaches: async () => undefined,
  } as any);

  try {
    const handler = routes.get("GET /api/branches");
    assert.ok(handler);
    const res = {
      statusCode: 200,
      body: null as any,
      status(code: number) { this.statusCode = code; return this; },
      json(payload: unknown) { this.body = payload; return this; },
    };
    const list = async (query: Record<string, string>) => {
      const res = {
        statusCode: 200,
        body: null as any,
        status(code: number) { this.statusCode = code; return this; },
        json(payload: unknown) { this.body = payload; return this; },
      };
      await runWithTenant("tenant-a", () => handler({ query }, res, () => undefined));
      return res;
    };
    await runWithTenant("tenant-a", () => handler({ query: {} }, res, () => undefined));

    assert.equal(res.statusCode, 200);
    const names = res.body.data.map((branch: Record<string, any>) => branch.name).sort();
    assert.deepEqual(names, ["Tenant A branch", "Tenant A franchise", "Tenant A legacy"]);
    assert.equal(res.body.meta.total, 3);

    // Ownership filters (2026-12-13) stay inside the tenant too.
    const byName = (body: any) => Object.fromEntries(body.data.map((branch: Record<string, any>) => [branch.name, branch.ownership_type]));
    assert.deepEqual(byName(res.body), { "Tenant A branch": "hq", "Tenant A franchise": "franchise", "Tenant A legacy": "unclassified" });
    assert.deepEqual(Object.keys(byName((await list({ ownership: "hq" })).body)), ["Tenant A branch"]);
    assert.deepEqual(Object.keys(byName((await list({ ownership: "franchise" })).body)), ["Tenant A franchise"]);
    assert.deepEqual(Object.keys(byName((await list({ ownership: "unclassified" })).body)), ["Tenant A legacy"]);
    assert.equal((await list({ ownership: "bogus" })).statusCode, 400);
  } finally {
    db.close();
  }
});
