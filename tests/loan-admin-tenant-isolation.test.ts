import assert from "node:assert/strict";
import test from "node:test";
import { createLoanApprovalRequestReadRepository } from "../src/repositories/loanApprovalRequestReadRepository.js";
import { registerLoanApprovalRequestRoutes } from "../src/routes/services/loanApprovalRequestRouteService.js";
import { registerLoanLifecycleAdminRoutes } from "../src/routes/services/loanLifecycleAdminRouteService.js";
import { runWithTenant } from "../src/utils/tenantStore.js";

type Call = { sql: string; params: unknown[] };
type Handler = (req: any, res: any, next: (error?: unknown) => void) => Promise<void> | void;

function compact(sql: string) {
  return sql.replace(/\s+/g, " ").trim().toLowerCase();
}

function response() {
  return {
    statusCode: 200,
    body: null as any,
    status(code: number) { this.statusCode = code; return this; },
    json(payload: unknown) { this.body = payload; return this; },
  };
}

test("approval-request list repository binds raw SQL reads to the active tenant", async () => {
  const calls: Call[] = [];
  const repo = createLoanApprovalRequestReadRepository({
    all: async (sql, params = []) => { calls.push({ sql, params }); return []; },
  });

  await runWithTenant("tenant-a", () => repo.listApprovalRequests({ status: "pending" }));

  assert.equal(calls.length, 1);
  assert.match(compact(calls[0]!.sql), /ar\.tenant_id\s*=\s*\?/);
  assert.ok(calls[0]!.params.includes("tenant-a"));
});

test("approval-request detail lookup is tenant-bound even when HQ scope includes every branch", async () => {
  const calls: Call[] = [];
  const routes = new Map<string, Handler>();
  const app = {
    get: (path: string, ...handlers: Handler[]) => { routes.set(`GET ${path}`, handlers.at(-1)!); },
    post: () => undefined,
  };
  registerLoanApprovalRequestRoutes({
    app: app as any,
    authenticate: () => undefined,
    authorize: () => () => undefined,
    parseId: (value) => Number(value) > 0 ? Number(value) : null,
    hierarchyService: {
      resolveHierarchyScope: async () => ({ level: "hq", branchIds: [] }),
      isBranchInScope: () => true,
    } as any,
    all: async (sql, params = []) => { calls.push({ sql, params }); return []; },
    loanLifecycleService: {},
    mapDomainErrorToHttpError: (error) => error,
  });
  const handler = routes.get("GET /api/approval-requests/:id");
  assert.ok(handler);
  const res = response();

  await runWithTenant("tenant-a", () => handler({ params: { id: "12" }, query: {}, user: { sub: 1 } }, res, () => undefined));

  assert.equal(res.statusCode, 404);
  assert.equal(calls.length, 1);
  assert.match(compact(calls[0]!.sql), /ar\.tenant_id\s*=\s*\?/);
  assert.ok(calls[0]!.params.includes("tenant-a"));
});

function makeArchiveHarness(get: (sql: string, params: unknown[]) => Promise<Record<string, any> | null>, run: (sql: string, params: unknown[]) => Promise<{ changes?: number }>) {
  const routes = new Map<string, Handler>();
  const app = {
    post: (path: string, ...handlers: Handler[]) => { routes.set(`POST ${path}`, handlers.at(-1)!); },
  };
  registerLoanLifecycleAdminRoutes({
    app: app as any,
    authenticate: () => undefined,
    authorize: () => () => undefined,
    parseId: (value) => Number(value) > 0 ? Number(value) : null,
    loanLifecycleActionSchema: { parse: (value) => value },
    rejectLoanSchema: { parse: (value) => value },
    loanLifecycleService: {},
    hierarchyService: {
      resolveHierarchyScope: async () => ({ level: "hq", branchIds: [] }),
      isBranchInScope: () => true,
    } as any,
    get,
    run,
    writeAuditLog: async () => undefined,
    mapDomainErrorToHttpError: (error) => error,
    invalidateReportCaches: async () => undefined,
  });
  return routes.get("POST /api/loans/:id/archive");
}

test("loan archive does not read or mutate another tenant's loan by ID", async () => {
  const getCalls: Call[] = [];
  const runCalls: Call[] = [];
  const handler = makeArchiveHarness(
    async (sql, params) => {
      getCalls.push({ sql, params });
      if (compact(sql).includes("from loans") && !compact(sql).includes("tenant_id = ?")) {
        return { id: 55, branch_id: 4, status: "closed", archived_at: null };
      }
      return null;
    },
    async (sql, params) => { runCalls.push({ sql, params }); return { changes: 1 }; },
  );
  assert.ok(handler);
  const res = response();

  await runWithTenant("tenant-a", () => handler({ params: { id: "55" }, body: {}, user: { sub: 1 }, ip: "127.0.0.1" }, res, () => undefined));

  assert.equal(res.statusCode, 404);
  assert.equal(runCalls.length, 0);
  assert.match(compact(getCalls[0]!.sql), /tenant_id\s*=\s*\?/);
  assert.ok(getCalls[0]!.params.includes("tenant-a"));
});

test("loan archive applies a tenant-guarded update for the current tenant", async () => {
  const getCalls: Call[] = [];
  const runCalls: Call[] = [];
  const handler = makeArchiveHarness(
    async (sql, params) => {
      getCalls.push({ sql, params });
      if (compact(sql).includes("select id, branch_id, status, archived_at")) {
        return { id: 55, branch_id: 4, status: "closed", archived_at: null };
      }
      return { id: 55, tenant_id: "tenant-a", archived_at: "2026-12-09T00:00:00.000Z" };
    },
    async (sql, params) => { runCalls.push({ sql, params }); return { changes: 1 }; },
  );
  assert.ok(handler);
  const res = response();

  await runWithTenant("tenant-a", () => handler({ params: { id: "55" }, body: {}, user: { sub: 1 }, ip: "127.0.0.1" }, res, () => undefined));

  assert.equal(res.statusCode, 200);
  const update = runCalls[0];
  assert.ok(update);
  assert.match(compact(update.sql), /where id = \? and tenant_id = \?/);
  assert.deepEqual(update.params, [55, "tenant-a"]);
});
