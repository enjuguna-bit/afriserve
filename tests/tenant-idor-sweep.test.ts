/**
 * tests/tenant-idor-sweep.test.ts
 *
 * Audit 2026-12-12 — end-to-end tenant isolation sweep with manipulated IDs.
 *
 * Tenant A (the default tenant) gets real records whose names/notes carry a
 * unique marker. A full admin of tenant B then:
 *   1. calls EVERY parameterised GET route registered under src/ (discovered
 *      from source, so new routes are covered automatically) with tenant A's IDs;
 *   2. attempts state-changing calls against tenant A's IDs.
 * Tenant A's marker must never appear in any tenant B response, record-detail
 * routes must answer 403/404, and tenant A's data must be unchanged afterwards.
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { api, ensureClientLoanOnboarding, loginAsAdmin, startServer } from "./integration-helpers.js";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function discoverParameterisedGetRoutes(): string[] {
  const routes = new Set<string>();
  const walk = (dir: string) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      if (!full.endsWith(".ts")) continue;
      const source = fs.readFileSync(full, "utf8");
      for (const match of source.matchAll(/\.get\(\s*["'`](\/api\/[^"'`]*:[^"'`]*)["'`]/g)) {
        routes.add(match[1]!);
      }
    }
  };
  walk(path.join(repoRoot, "src"));
  return [...routes].sort();
}

test("tenant B admin cannot read or mutate tenant A records by manipulating IDs", async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const adminA = await loginAsAdmin(baseUrl);
    const suffix = `${Date.now()}${Math.floor(Math.random() * 10000)}`;
    const marker = `IDORMARK${suffix}`;
    const phone = `+2547${String(suffix).slice(-8).padStart(8, "1")}`;

    // ── Tenant A data ─────────────────────────────────────────────────────────
    const client = await api(baseUrl, "/api/clients", {
      method: "POST", token: adminA, body: { fullName: `Client ${marker}`, phone },
    });
    assert.equal(client.status, 201, JSON.stringify(client.data));
    const clientId = Number(client.data.id);
    const branchId = Number(client.data.branch_id || client.data.branchId || 0);
    await ensureClientLoanOnboarding(baseUrl, clientId, adminA);

    const loan = await api(baseUrl, "/api/loans", {
      method: "POST", token: adminA, body: { clientId, principal: 1000, termWeeks: 4 },
    });
    assert.equal(loan.status, 201, JSON.stringify(loan.data));
    const loanId = Number(loan.data.id);
    const approve = await api(baseUrl, `/api/loans/${loanId}/approve`, { method: "POST", token: adminA, body: { notes: marker } });
    assert.equal(approve.status, 200, JSON.stringify(approve.data));
    const disburse = await api(baseUrl, `/api/loans/${loanId}/disburse`, { method: "POST", token: adminA, body: { notes: marker } });
    assert.equal(disburse.status, 200, JSON.stringify(disburse.data));
    const repayment = await api(baseUrl, `/api/loans/${loanId}/repayments`, {
      method: "POST", token: adminA, body: { amount: 100, note: `Repayment ${marker}`, clientIdempotencyKey: `idor-${suffix}` },
    });
    assert.equal(repayment.status, 201, JSON.stringify(repayment.data));
    const repaymentId = Number(repayment.data?.repayment?.id || repayment.data?.repaymentId || 0);
    assert.ok(repaymentId > 0, JSON.stringify(repayment.data));

    const userA = await api(baseUrl, "/api/users", {
      method: "POST", token: adminA,
      body: { fullName: `Officer ${marker}`, email: `officer.${suffix}@example.com`, password: "OfficerA@12345", role: "loan_officer", branchId: branchId || undefined },
    });
    assert.equal(userA.status, 201, JSON.stringify(userA.data));
    const userIdA = Number(userA.data.id);

    const before = await api(baseUrl, `/api/loans/${loanId}`, { token: adminA });
    assert.equal(before.status, 200);

    // ── Tenant B admin ────────────────────────────────────────────────────────
    const tenantB = `idor_b_${suffix}`;
    const createdTenant = await api(baseUrl, "/api/admin/tenants", {
      method: "POST", token: adminA, body: { id: tenantB, name: `IDOR Tenant ${suffix}` },
    });
    assert.equal(createdTenant.status, 201, JSON.stringify(createdTenant.data));
    const emailB = `admin.b.${suffix}@example.com`;
    const createdB = await api(baseUrl, "/api/users", {
      method: "POST", token: adminA, headers: { "X-Tenant-ID": tenantB },
      body: { fullName: `Tenant B Admin ${suffix}`, email: emailB, password: "TenantBAdmin@123", role: "admin" },
    });
    assert.equal(createdB.status, 201, JSON.stringify(createdB.data));
    const loginB = await api(baseUrl, "/api/auth/login", {
      method: "POST", headers: { "X-Tenant-ID": tenantB }, body: { email: emailB, password: "TenantBAdmin@123" },
    });
    assert.equal(loginB.status, 200, JSON.stringify(loginB.data));
    const asB = { token: loginB.data.token as string, headers: { "X-Tenant-ID": tenantB } };

    // Positive controls: tenant B is a working admin session inside its own tenant,
    // so 403/404 below come from isolation, not from a broken session.
    const meB = await api(baseUrl, "/api/auth/me", asB);
    assert.equal(meB.status, 200, JSON.stringify(meB.data));
    assert.equal(meB.data.tenantId, tenantB);
    const treeB = await api(baseUrl, "/api/hierarchy/tree", asB);
    assert.equal(treeB.status, 200, JSON.stringify(treeB.data));
    const regionIdB = Number(treeB.data.regions?.[0]?.id || 0);
    assert.ok(regionIdB > 0, `tenant B needs a region: ${JSON.stringify(treeB.data).slice(0, 200)}`);
    const codeB = Date.now().toString(36).toUpperCase().slice(-6);
    const branchB = await api(baseUrl, "/api/branches", {
      ...asB, method: "POST",
      body: { name: `IDOR B Branch ${codeB}`, locationAddress: "1 B Road", county: "Nairobi", town: "Nairobi", regionId: regionIdB, branchCode: `IB-${codeB}` },
    });
    assert.equal(branchB.status, 201, JSON.stringify(branchB.data));
    const ownClient = await api(baseUrl, "/api/clients", { ...asB, method: "POST", body: { fullName: `Own Client ${suffix}`, phone: "+254711000222" } });
    assert.equal(ownClient.status, 201, JSON.stringify(ownClient.data));
    const ownRead = await api(baseUrl, `/api/clients/${Number(ownClient.data.id)}`, asB);
    assert.equal(ownRead.status, 200, "tenant B must be able to read its own client");

    // ── 1. Read sweep ─────────────────────────────────────────────────────────
    const idFor = (route: string): string => {
      if (route.startsWith("/api/clients/")) return String(clientId);
      if (route.startsWith("/api/loans/")) return String(loanId);
      if (route.startsWith("/api/repayments/")) return String(repaymentId);
      if (route.startsWith("/api/users/")) return String(userIdA);
      if (route.startsWith("/api/branches/")) return String(branchId || 1);
      if (route.startsWith("/api/admin/tenants/")) return "default";
      return "1";
    };
    const routes = discoverParameterisedGetRoutes();
    assert.ok(routes.length >= 30, `expected to discover parameterised routes, found ${routes.length}`);

    const statusCounts: Record<string, number> = {};
    const leaks: string[] = [];
    const detailExposed: string[] = [];
    // Customer-app routes (/api/customer/...) accept only customer tokens, so a staff
    // session must get 401 there; they are checked apart from the staff sweep below.
    // Customer-to-customer isolation is covered in tests/customer-app.test.ts.
    const customerRoutes = routes.filter((route) => route.startsWith("/api/customer/"));
    for (const route of customerRoutes) {
      const res = await api(baseUrl, route.replace(":id", idFor(route)), asB);
      assert.equal(res.status, 401, `customer route ${route} must refuse a staff token, got ${res.status}`);
    }

    for (const route of routes.filter((candidate) => !candidate.startsWith("/api/customer/"))) {
      const url = route
        .replace(":roleKey", "admin")
        .replace(/:(refreshId|versionId)/g, "1")
        .replace(":id", idFor(route));
      const res = await api(baseUrl, url, asB);
      statusCounts[res.status] = (statusCounts[res.status] || 0) + 1;
      const body = JSON.stringify(res.data ?? "");
      if (body.includes(marker) || body.includes(phone)) {
        leaks.push(`${res.status} GET ${url}`);
      }
      // A record-detail route answering 200 for another tenant's id is an IDOR even without the marker.
      const isOwnedRecordDetail = /^\/api\/(clients|loans|repayments|users|branches)\/:id(\/|$)/.test(route);
      if (isOwnedRecordDetail && res.status >= 200 && res.status < 300) {
        const payload = res.data;
        const isEmptyCollection = Array.isArray(payload) ? payload.length === 0
          : payload && typeof payload === "object" && Array.isArray(payload.data) && payload.data.length === 0;
        if (!isEmptyCollection) detailExposed.push(`${res.status} GET ${url}`);
      }
    }
    console.log("IDOR sweep status distribution", JSON.stringify(statusCounts), "routes", routes.length);
    assert.ok((statusCounts["401"] || 0) === 0, `tenant B session was rejected during sweep: ${JSON.stringify(statusCounts)}`);
    assert.deepEqual(leaks, [], `tenant A data leaked to tenant B:\n${leaks.join("\n")}`);
    assert.deepEqual(detailExposed, [], `tenant B received 2xx with data for tenant A record ids:\n${detailExposed.join("\n")}`);

    // ── 2. Mutation attempts ─────────────────────────────────────────────────
    const mutations: Array<[string, string, Record<string, unknown>]> = [
      ["POST", `/api/loans/${loanId}/repayments`, { amount: 50, clientIdempotencyKey: `idor-b-${suffix}` }],
      ["PATCH", `/api/clients/${clientId}`, { fullName: "Hijacked By B" }],
      ["POST", `/api/loans/${loanId}/approve`, { notes: "cross-tenant" }],
      ["POST", `/api/loans/${loanId}/disburse`, { notes: "cross-tenant" }],
      ["POST", `/api/loans/${loanId}/write-off`, { note: "cross-tenant" }],
      ["PATCH", `/api/users/${userIdA}`, { fullName: "Hijacked By B" }],
      ["POST", `/api/users/${userIdA}/deactivate`, {}],
    ];
    const accepted: string[] = [];
    for (const [method, url, body] of mutations) {
      const res = await api(baseUrl, url, { ...asB, method, body });
      if (res.status >= 200 && res.status < 300) accepted.push(`${res.status} ${method} ${url} ${JSON.stringify(res.data).slice(0, 160)}`);
    }
    assert.deepEqual(accepted, [], `tenant B mutated tenant A records:\n${accepted.join("\n")}`);

    // Tenant A state is unchanged.
    const after = await api(baseUrl, `/api/loans/${loanId}`, { token: adminA });
    assert.equal(after.status, 200);
    assert.equal(String(after.data.balance), String(before.data.balance), "loan balance changed after tenant B attempts");
    assert.equal(after.data.status, before.data.status);
    const clientAfter = await api(baseUrl, `/api/clients/${clientId}`, { token: adminA });
    assert.equal(clientAfter.data.full_name, `Client ${marker}`);
    const userAfter = await api(baseUrl, `/api/users/${userIdA}`, { token: adminA });
    assert.equal(Number(userAfter.data.is_active ?? userAfter.data.isActive ?? 1), 1);
  } finally {
    await stop();
  }
});
