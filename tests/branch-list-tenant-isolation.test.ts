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
      created_at TEXT, updated_at TEXT
    );
    INSERT INTO regions VALUES (1, 'Central', 'C');
    INSERT INTO branches VALUES (1, 'tenant-a', 'Tenant A branch', 'A-1', '', '', '', '', '', 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
    INSERT INTO branches VALUES (2, 'tenant-b', 'Tenant B branch', 'B-1', '', '', '', '', '', 1, 1, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP);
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
    await runWithTenant("tenant-a", () => handler({ query: {} }, res, () => undefined));

    assert.equal(res.statusCode, 200);
    assert.deepEqual(res.body.data.map((branch: Record<string, any>) => branch.name), ["Tenant A branch"]);
    assert.equal(res.body.meta.total, 1);
  } finally {
    db.close();
  }
});
