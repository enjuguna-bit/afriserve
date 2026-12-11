import assert from "node:assert/strict";
import test from "node:test";
import { createLoanReadRepository } from "../src/repositories/loanReadRepository.js";
import { registerLoanStatementRoutes } from "../src/routes/services/loanStatementRouteService.js";
import { runWithTenant } from "../src/utils/tenantStore.js";

type SqlCall = { sql: string; params: unknown[] };
type Handler = (req: any, res: any, next: (error?: unknown) => void) => Promise<void> | void;

function compact(sql: string): string {
  return sql.replace(/\s+/g, " ").trim().toLowerCase();
}

test("loan read repository scopes statement, repayment, schedule, and installment reads by tenant", async () => {
  const calls: SqlCall[] = [];
  const repo = createLoanReadRepository({
    get: async (sql, params = []) => { calls.push({ sql, params }); return null; },
    all: async (sql, params = []) => { calls.push({ sql, params }); return []; },
  });

  await runWithTenant("tenant-a", async () => {
    await repo.getLoanStatementDetails(42);
    await repo.listLoanAmortizationRows(42);
    await repo.listLoanRepaymentsDetailed(42);
    await repo.getLoanStatementInstallmentSummary(42);
    await repo.getLoanRepaymentSummary(42);
    await repo.getLoanScheduleDetails(42);
    await repo.getLoanScheduleTotals(42);
    await repo.listLoanInstallments({ loanId: 42 });
  });

  assert.equal(calls.length, 8);
  for (const call of calls) {
    assert.match(compact(call.sql), /tenant_id\s*=\s*\?/);
    assert.ok(call.params.includes("tenant-a"), `tenant parameter missing from ${compact(call.sql)}`);
  }
});

function createRouteHarness() {
  const routes = new Map<string, Handler>();
  const getCalls: SqlCall[] = [];
  const allCalls: SqlCall[] = [];
  const app = {
    get: (path: string, ...handlers: Handler[]) => routes.set(`GET ${path}`, handlers.at(-1)! ),
  };
  registerLoanStatementRoutes({
    app: app as any,
    authenticate: () => undefined,
    parseId: (value) => Number.isInteger(Number(value)) && Number(value) > 0 ? Number(value) : null,
    hierarchyService: {
      resolveHierarchyScope: async () => ({ level: "hq", branchIds: [] }),
      isBranchInScope: () => true,
    } as any,
    resolveJsonResponseFormat: () => "json",
    isCollectibleLoanStatus: () => false,
    refreshOverdueInstallments: async () => undefined,
    getLoanBreakdown: async () => null,
    installmentStatusValues: ["overdue", "pending", "paid"],
    get: async (sql, params = []) => {
      getCalls.push({ sql, params });
      if (compact(sql).includes("from loans")) {
        return { id: 42, client_id: 3, branch_id: 1, status: "active", created_at: null };
      }
      return null;
    },
    all: async (sql, params = []) => { allCalls.push({ sql, params }); return []; },
  });
  return { routes, getCalls, allCalls };
}

function response() {
  return {
    statusCode: 200,
    body: null as any,
    status(code: number) { this.statusCode = code; return this; },
    json(payload: unknown) { this.body = payload; return this; },
  };
}

test("repayment receipt lookup is bound to the active tenant even for HQ scope", async () => {
  const harness = createRouteHarness();
  const handler = harness.routes.get("GET /api/repayments/:id/receipt");
  assert.ok(handler);
  const res = response();

  await runWithTenant("tenant-a", () => handler({ params: { id: "8" }, query: {}, user: { sub: 1 } }, res, () => undefined));

  const receiptLookup = harness.getCalls.find((call) => compact(call.sql).includes("from repayments r"));
  assert.ok(receiptLookup);
  assert.match(compact(receiptLookup.sql), /r\.tenant_id\s*=\s*\?/);
  assert.ok(receiptLookup.params.includes("tenant-a"));
  assert.equal(res.statusCode, 404);
});

test("loan lifecycle-event lookup is bound to the active tenant before loading child records", async () => {
  const harness = createRouteHarness();
  const handler = harness.routes.get("GET /api/loans/:id/lifecycle-events");
  assert.ok(handler);
  const res = response();

  await runWithTenant("tenant-a", () => handler({ params: { id: "42" }, query: {}, user: { sub: 1 } }, res, () => undefined));

  const loanLookup = harness.getCalls.find((call) => compact(call.sql).includes("from loans"));
  assert.ok(loanLookup);
  assert.match(compact(loanLookup.sql), /tenant_id\s*=\s*\?/);
  assert.ok(loanLookup.params.includes("tenant-a"));
  for (const call of harness.allCalls.filter((entry) => /from (approval_requests|repayments)\b/i.test(compact(entry.sql)))) {
    assert.match(compact(call.sql), /tenant_id\s*=\s*\?/);
    assert.ok(call.params.includes("tenant-a"));
  }
});
