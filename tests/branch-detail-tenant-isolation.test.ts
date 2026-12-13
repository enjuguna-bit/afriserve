import assert from "node:assert/strict";
import test from "node:test";
import { registerBranchReadRoutes } from "../src/routes/modules/branchReadRouteModule.js";
import { runWithTenant } from "../src/utils/tenantStore.js";

type Call = { sql: string; params: unknown[] };
type Handler = (req: any, res: any, next: (error?: unknown) => void) => Promise<void> | void;

function compact(sql: string) {
  return sql.replace(/\s+/g, " ").trim().toLowerCase();
}

test("branch detail statistics keep loan, client, and arrears counts in the active tenant", async () => {
  const calls: Call[] = [];
  const routes = new Map<string, Handler>();
  const app = {
    get: (path: string, ...handlers: Handler[]) => { routes.set(`GET ${path}`, handlers.at(-1)!); },
  };
  registerBranchReadRoutes({
    app: app as any,
    authenticate: () => undefined,
    authorize: () => () => undefined,
    parseId: (value) => Number(value) > 0 ? Number(value) : null,
    createBranchSchema: { parse: (value) => value },
    updateBranchSchema: { parse: (value) => value },
    hierarchyService: {
      isBranchInScope: () => true,
      getBranchById: async (id: number) => ({ id, name: "Tenant A branch", code: "TA" }),
    } as any,
    hierarchyEventService: null,
    run: async () => ({ changes: 0 }),
    get: async (sql, params = []) => { calls.push({ sql, params }); return {}; },
    all: async () => [],
    writeAuditLog: async () => undefined,
    normalizeBranchCode: (value) => String(value || ""),
    ensureUniqueBranchCode: async (value) => String(value || ""),
    getScope: async () => ({ level: "hq", branchIds: [] }),
    getBranchDeletionDependencies: async () => ({}),
    hasDeletionDependencies: () => false,
    publishHierarchyEvent: async () => undefined,
    invalidateReportCaches: async () => undefined,
  });

  const handler = routes.get("GET /api/branches/:id");
  assert.ok(handler);
  const res = {
    statusCode: 200,
    body: null as any,
    status(code: number) { this.statusCode = code; return this; },
    json(payload: unknown) { this.body = payload; return this; },
  };
  await runWithTenant("tenant-a", () => handler({ params: { id: "4" }, user: { sub: 1 } }, res, () => undefined));

  assert.equal(res.statusCode, 200);
  // Three statistics queries plus the ownership lookup (2026-12-13); every one is tenant-scoped.
  assert.equal(calls.length, 4);
  assert.ok(calls.some((call) => /left join organizations/.test(compact(call.sql))));
  for (const call of calls) {
    assert.match(compact(call.sql), /tenant_id\s*=\s*\?/);
    assert.ok(call.params.includes("tenant-a"));
  }
});
