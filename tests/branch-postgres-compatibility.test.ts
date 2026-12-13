import test from "node:test";
import assert from "node:assert/strict";
import { registerBranchMutationRoutes } from "../src/routes/modules/branchMutationRouteModule.js";
import { createBranchSchema, updateBranchSchema } from "../src/validators/branchSchemas.js";
import { runWithTenant } from "../src/utils/tenantStore.js";

type SqlCall = {
  sql: string;
  params: unknown[];
};

type Handler = (req: any, res: any, next: (error?: unknown) => void) => unknown;

function compactSql(sql: string): string {
  return sql.replace(/\s+/g, " ").trim();
}

function createResponse() {
  const res: any = {
    statusCode: 200,
    body: undefined,
    status(code: number) {
      this.statusCode = code;
      return this;
    },
    json(payload: unknown) {
      this.body = payload;
      return this;
    },
  };
  return res;
}

function assertIsoTimestamp(value: unknown) {
  assert.equal(typeof value, "string");
  assert.match(String(value), /^\d{4}-\d{2}-\d{2}T/);
  assert.ok(!Number.isNaN(Date.parse(String(value))));
}

function createHarness() {
  const routes = {
    get: new Map<string, Handler[]>(),
    post: new Map<string, Handler[]>(),
    patch: new Map<string, Handler[]>(),
    put: new Map<string, Handler[]>(),
    delete: new Map<string, Handler[]>(),
  };

  const app = {
    get: (path: string, ...handlers: Handler[]) => routes.get.set(path, handlers),
    post: (path: string, ...handlers: Handler[]) => routes.post.set(path, handlers),
    patch: (path: string, ...handlers: Handler[]) => routes.patch.set(path, handlers),
    put: (path: string, ...handlers: Handler[]) => routes.put.set(path, handlers),
    delete: (path: string, ...handlers: Handler[]) => routes.delete.set(path, handlers),
  };

  return { app, routes };
}

async function invokeRoute(routes: Map<string, Handler[]>, path: string, req: Record<string, unknown>) {
  const handlers = routes.get(path);
  assert.ok(handlers, `Expected ${path} to be registered`);
  const handler = handlers[handlers.length - 1];
  assert.equal(typeof handler, "function");
  const res = createResponse();
  await handler(req, res, (error?: unknown) => {
    if (error) {
      throw error;
    }
  });
  return res;
}

function registerBranchRoutesForTest(runCalls: SqlCall[], getCalls: SqlCall[] = []) {
  const { app, routes } = createHarness();

  registerBranchMutationRoutes({
    app: app as any,
    authenticate: (_req: any, _res: any, next: () => void) => next(),
    authorize: () => (_req: any, _res: any, next: () => void) => next(),
    parseId: (value: unknown) => {
      const parsed = Number(value);
      return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
    },
    createBranchSchema,
    updateBranchSchema,
    hierarchyService: {
      getRegionById: async (regionId: number) => ({ id: regionId, is_active: 1 }),
      getBranchById: async (branchId: number) => ({
        id: branchId,
        name: "Live AWS Branch",
        code: "LIVE-AWS",
        location_address: "10 Live Road",
        county: "Nairobi",
        town: "Nairobi",
        contact_phone: null,
        contact_email: null,
        region_id: 4,
        is_active: 1,
      }),
      invalidateHierarchyCaches: () => {},
    } as any,
    hierarchyEventService: null,
    run: async (sql: string, params: unknown[] = []) => {
      runCalls.push({ sql, params });
      return { lastID: 55, changes: 1 };
    },
    executeTransaction: async <T>(callback: () => Promise<T>) => callback(),
    get: async (sql: string, params: unknown[] = []) => {
      getCalls.push({ sql, params });
      if (compactSql(sql).includes("COUNT(*) AS total FROM users")) {
        return { total: 0 };
      }
      if (compactSql(sql).startsWith("SELECT * FROM organizations WHERE tenant_id = ? AND org_type = 'hq'")) {
        return { id: 9, tenant_id: params[0], org_type: "hq", name: "Head Office", code: "HQ", is_active: 1 };
      }
      return null;
    },
    all: async () => [],
    writeAuditLog: async () => {},
    normalizeBranchCode: (code: unknown) => String(code || "").trim().toUpperCase(),
    ensureUniqueBranchCode: async () => "LIVE-AWS",
    getScope: async () => ({ level: "all", branchIds: [] }),
    getBranchDeletionDependencies: async () => ({}),
    hasDeletionDependencies: () => false,
    publishHierarchyEvent: async () => {},
    invalidateReportCaches: async () => {},
  });

  return routes;
}

test("branch create uses query-parameter timestamps so it remains Postgres compatible on AWS", async () => {
  const runCalls: SqlCall[] = [];
  const routes = registerBranchRoutesForTest(runCalls);

  const res = await runWithTenant("tenant-live", () => invokeRoute(routes.post, "/api/branches", {
    body: {
      name: "Live AWS Branch",
      locationAddress: "10 Live Road",
      county: "Nairobi",
      town: "Nairobi",
      regionId: 4,
      branchCode: "LIVE-AWS",
    },
    user: { sub: 7 },
    ip: "127.0.0.1",
  }));

  assert.equal(res.statusCode, 201);
  const insertBranch = runCalls.find((call) => compactSql(call.sql).startsWith("INSERT INTO branches"));
  assert.ok(insertBranch);
  assert.doesNotMatch(insertBranch.sql, /strftime/i);
  assert.match(compactSql(insertBranch.sql), /VALUES \(\?, \?, \?, \?, \?, \?, \?, \?, \?, 1, \?, \?, \?, \?, \?\)/);
  assert.equal(insertBranch.params[0], "tenant-live");
  assert.equal(insertBranch.params.length, 14);
  // Ownership (2026-12-13): a branch created through the HQ workflow belongs to the
  // tenant's Head Office organization and records who created it.
  assert.deepEqual(insertBranch.params.slice(9, 12), [9, "hq_workflow", 7]);
  assert.equal(insertBranch.params[12], insertBranch.params[13]);
  assertIsoTimestamp(insertBranch.params[12]);
  const ownershipEvent = runCalls.find((call) => compactSql(call.sql).startsWith("INSERT INTO branch_ownership_events"));
  assert.ok(ownershipEvent, "branch creation writes an ownership history row");
  assert.doesNotMatch(ownershipEvent.sql, /strftime/i);
});

test("branch update and deactivation also avoid SQLite-only timestamp SQL", async () => {
  const runCalls: SqlCall[] = [];
  const routes = registerBranchRoutesForTest(runCalls);

  const patchRes = await runWithTenant("tenant-live", () => invokeRoute(routes.patch, "/api/branches/:id", {
    params: { id: "55" },
    body: { town: "Westlands" },
    user: { sub: 7 },
    ip: "127.0.0.1",
  }));
  assert.equal(patchRes.statusCode, 200);

  const updateBranch = runCalls.find((call) => compactSql(call.sql).startsWith("UPDATE branches SET town = ?"));
  assert.ok(updateBranch);
  assert.doesNotMatch(updateBranch.sql, /strftime/i);
  assert.match(compactSql(updateBranch.sql), /updated_at = \? WHERE id = \?/);
  assert.deepEqual([updateBranch.params[0], updateBranch.params[2]], ["Westlands", 55]);
  assertIsoTimestamp(updateBranch.params[1]);

  const deleteRes = await runWithTenant("tenant-live", () => invokeRoute(routes.delete, "/api/branches/:id", {
    params: { id: "55" },
    body: {},
    user: { sub: 7 },
    ip: "127.0.0.1",
  }));
  assert.equal(deleteRes.statusCode, 200);

  const deactivateBranch = runCalls.find((call) => compactSql(call.sql).startsWith("UPDATE branches SET is_active = 0"));
  assert.ok(deactivateBranch);
  assert.doesNotMatch(deactivateBranch.sql, /strftime/i);
  assert.match(compactSql(deactivateBranch.sql), /updated_at = \? WHERE id = \? AND tenant_id = \?/);
  assertIsoTimestamp(deactivateBranch.params[0]);
  assert.deepEqual([deactivateBranch.params[1], deactivateBranch.params[2]], [55, "tenant-live"]);
});
