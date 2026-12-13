import test from "node:test";
import assert from "node:assert/strict";
import { registerMonitorReports } from "../src/routes/reports/monitorReports.js";

function createResponseCapture() {
  const capture: { statusCode: number | null; payload: any } = { statusCode: null, payload: null };
  const res = {
    status: (code: number) => {
      capture.statusCode = code;
      return {
        json: (payload: any) => {
          capture.payload = payload;
        },
      };
    },
    setHeader: () => undefined,
  };
  return { capture, res };
}

function createMonitorContext(overrides: Record<string, any> = {}) {
  return {
    get: async () => null,
    all: async () => [],
    authenticate: () => undefined,
    authorize: () => undefined,
    reportRoles: ["admin"],
    applyScopeAndBranchFilter: () => true,
    parseId: (value: unknown) => {
      const parsed = Number(value);
      return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
    },
    parseDateParam: (value: unknown) => String(value || "2026-05-05T00:00:00.000Z"),
    resolveFormat: () => "json",
    sendTabularExport: () => true,
    hierarchyService: {
      resolveHierarchyScope: async () => ({ level: "hq" }),
      buildScopeCondition: () => ({ sql: "", params: [] }),
      isBranchInScope: () => true,
      getAreaManagerBranchIds: async () => [],
      invalidateHierarchyCaches: () => undefined,
      replaceAreaManagerAssignments: async () => undefined,
      normalizeIds: (ids: unknown[]) => ids.map(Number).filter(Number.isFinite),
    },
    ...overrides,
  };
}

test("monitor report routes register the independent dashboard API surface", () => {
  const registeredGetRoutes: string[] = [];
  const app = {
    get: (path: string) => {
      registeredGetRoutes.push(path);
    },
    post: () => undefined,
    put: () => undefined,
    patch: () => undefined,
    delete: () => undefined,
  };

  registerMonitorReports(app, createMonitorContext() as any);

  assert.deepEqual(registeredGetRoutes, [
    "/api/reports/monitor/disbursements",
    "/api/reports/monitor/collection-rate",
    "/api/reports/monitor/income",
    "/api/reports/monitor/transactions",
    "/api/reports/monitor/crb-status",
    "/api/reports/monitor/branches",
    "/api/reports/monitor/access",
    "/api/reports/monitor/ownership-overview",
  ]);
});

test("monitor directory only exposes active structurally complete branches and officers", async () => {
  const routes = new Map<string, any[]>();
  const app = {
    get: (path: string, ...handlers: any[]) => {
      routes.set(path, handlers);
    },
  };

  registerMonitorReports(app as any, createMonitorContext({
    all: async (sql: string) => {
      const normalized = sql.replace(/\s+/g, " ");
      if (normalized.includes("FROM branches b")) {
        const hasActiveStructureFilter = normalized.includes("b.is_active = 1")
          && normalized.includes("r.is_active = 1")
          && normalized.includes("TRIM(COALESCE(b.name, '')) <> ''")
          && normalized.includes("INNER JOIN regions r ON r.id = b.region_id")
          && normalized.includes("FROM users monitor_user")
          && normalized.includes("FROM clients monitor_client")
          && normalized.includes("FROM loans monitor_loan");
        return hasActiveStructureFilter
          ? [{ id: 1, label: "Nairobi Branch", branch_id: 1, branch_name: "Nairobi Branch", branch_code: "NRB", region_name: "Nairobi" }]
          : [
            { id: 1, label: "Nairobi Branch", branch_id: 1, branch_name: "Nairobi Branch", branch_code: "NRB", region_name: "Nairobi" },
            { id: 2, label: "Inactive Branch", branch_id: 2, branch_name: "Inactive Branch", branch_code: "OLD", region_name: "Nairobi" },
            { id: 3, label: "", branch_id: 3, branch_name: "", branch_code: "", region_name: null },
          ];
      }
      if (normalized.includes("FROM users u")) {
        const hasActiveStructureFilter = normalized.includes("u.is_active = 1")
          && normalized.includes("b.is_active = 1")
          && normalized.includes("r.is_active = 1")
          && normalized.includes("INNER JOIN branches b ON b.id = u.branch_id AND b.tenant_id = u.tenant_id")
          && normalized.includes("FROM users monitor_user")
          && normalized.includes("FROM clients monitor_client")
          && normalized.includes("FROM loans monitor_loan");
        return hasActiveStructureFilter
          ? [{ id: 10, label: "Officer One", officer_id: 10, officer_name: "Officer One", branch_id: 1, branch_name: "Nairobi Branch" }]
          : [
            { id: 10, label: "Officer One", officer_id: 10, officer_name: "Officer One", branch_id: 1, branch_name: "Nairobi Branch" },
            { id: 11, label: "Unassigned Officer", officer_id: 11, officer_name: "Unassigned Officer", branch_id: null, branch_name: null },
          ];
      }
      return [];
    },
  }) as any);

  const handler = routes.get("/api/reports/monitor/branches")?.at(-1);
  assert.equal(typeof handler, "function");

  const { capture, res } = createResponseCapture();
  await handler({ query: {}, user: { sub: 1, role: "admin" } }, res, (error: unknown) => {
    if (error) throw error;
  });

  assert.equal(capture.statusCode, 200);
  assert.deepEqual(capture.payload.branches.map((branch: any) => branch.id), [1]);
  assert.deepEqual(capture.payload.officers.map((officer: any) => officer.id), [10]);
});

test("monitor grouped reports do not surface aggregates outside the visible branch dimension", async () => {
  const routes = new Map<string, any[]>();
  const app = {
    get: (path: string, ...handlers: any[]) => {
      routes.set(path, handlers);
    },
  };

  registerMonitorReports(app as any, createMonitorContext({
    all: async (sql: string) => {
      const normalized = sql.replace(/\s+/g, " ");
      if (normalized.includes("FROM branches b")) {
        return [{ id: 1, label: "Nairobi Branch", branch_id: 1, branch_name: "Nairobi Branch", branch_code: "NRB", region_name: "Nairobi" }];
      }
      if (normalized.includes("FROM loans l")) {
        return [
          { group_id: 1, group_label: "Nairobi Branch", loan_count: 3, borrower_count: 3, total_disbursed: 3000, average_ticket: 1000, expected_total: 3600, outstanding_balance: 3000 },
          { group_id: 2, group_label: "Inactive Branch", loan_count: 9, borrower_count: 9, total_disbursed: 9000, average_ticket: 1000, expected_total: 10800, outstanding_balance: 9000 },
        ];
      }
      return [];
    },
  }) as any);

  const handler = routes.get("/api/reports/monitor/disbursements")?.at(-1);
  assert.equal(typeof handler, "function");

  const { capture, res } = createResponseCapture();
  await handler({
    query: {
      period: "daily",
      groupBy: "branch",
      dateFrom: "2026-05-05T00:00:00.000Z",
      dateTo: "2026-05-05T23:59:59.999Z",
    },
    user: { sub: 1, role: "admin" },
  }, res, (error: unknown) => {
    if (error) throw error;
  });

  assert.equal(capture.statusCode, 200);
  assert.deepEqual(capture.payload.rows.map((row: any) => row.id), [1]);
  assert.equal(capture.payload.rows[0].total_disbursed, 3000);
});
