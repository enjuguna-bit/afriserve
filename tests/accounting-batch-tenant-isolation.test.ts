/**
 * tests/accounting-batch-tenant-isolation.test.ts
 *
 * Audit 2026-12-12: the accounting batch subsystem (gl_batch_runs,
 * gl_period_locks, gl_trial_balance_snapshots) must be tenant-scoped.
 *   - tenant B's EOD must run (not be skipped) after tenant A's EOD for the same date
 *   - tenant A's period close must not lock tenant B's ledger
 *   - each tenant only sees its own batch runs and period locks
 */
import assert from "node:assert/strict";
import test from "node:test";
import { api, loginAsAdmin, startServer } from "./integration-helpers.js";

test("EOD batches and period locks are isolated per tenant", async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const adminA = await loginAsAdmin(baseUrl);
    const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const tenantB = `batch_b_${suffix}`;
    assert.equal((await api(baseUrl, "/api/admin/tenants", { method: "POST", token: adminA, body: { id: tenantB, name: `Batch B ${suffix}` } })).status, 201);
    const emailB = `batch.admin.${suffix}@example.com`;
    const createdB = await api(baseUrl, "/api/users", {
      method: "POST", token: adminA, headers: { "X-Tenant-ID": tenantB },
      body: { fullName: "Batch B Admin", email: emailB, password: "BatchAdmin@123", role: "admin" },
    });
    assert.equal(createdB.status, 201, JSON.stringify(createdB.data));
    const loginB = await api(baseUrl, "/api/auth/login", { method: "POST", body: { email: emailB, password: "BatchAdmin@123" } });
    assert.equal(loginB.status, 200, JSON.stringify(loginB.data));
    const asB = { token: loginB.data.token as string, headers: { "X-Tenant-ID": tenantB } };

    // Pick a date no background job will have closed for either tenant.
    const effectiveDate = "2031-06-15";

    const eodA = await api(baseUrl, "/api/reports/gl/batch/eod", { method: "POST", token: adminA, body: { effectiveDate, note: "tenant A close" } });
    assert.equal(eodA.status, 200, JSON.stringify(eodA.data));
    assert.equal(eodA.data.already_ran, false, `tenant A EOD should run: ${JSON.stringify(eodA.data)}`);

    const eodB = await api(baseUrl, "/api/reports/gl/batch/eod", { method: "POST", ...asB, body: { effectiveDate, note: "tenant B close" } });
    assert.equal(eodB.status, 200, JSON.stringify(eodB.data));
    assert.equal(eodB.data.already_ran, false, `tenant B EOD must run independently of tenant A: ${JSON.stringify(eodB.data)}`);
    assert.notEqual(Number(eodB.data.id), Number(eodA.data.id), "tenants must get distinct batch runs");

    const locksA = await api(baseUrl, "/api/reports/gl/period-locks", { token: adminA });
    const locksB = await api(baseUrl, "/api/reports/gl/period-locks", asB);
    assert.equal(locksA.status, 200);
    assert.equal(locksB.status, 200);
    const lockIdsA = new Set((locksA.data as any[]).filter((lock) => lock.lock_date === effectiveDate).map((lock) => Number(lock.id)));
    const lockIdsB = new Set((locksB.data as any[]).filter((lock) => lock.lock_date === effectiveDate).map((lock) => Number(lock.id)));
    assert.equal(lockIdsA.size, 1, `tenant A should see exactly its own lock: ${JSON.stringify(locksA.data)}`);
    assert.equal(lockIdsB.size, 1, `tenant B should see exactly its own lock: ${JSON.stringify(locksB.data)}`);
    for (const id of lockIdsA) assert.ok(!lockIdsB.has(id), "tenants must not share period-lock rows");

    const batchesB = await api(baseUrl, "/api/reports/gl/batches", asB);
    assert.equal(batchesB.status, 200, JSON.stringify(batchesB.data));
    const rowsB: any[] = Array.isArray(batchesB.data) ? batchesB.data : (batchesB.data?.rows || []);
    assert.ok(rowsB.every((row) => Number(row.id) !== Number(eodA.data.id)), "tenant B must not see tenant A batch runs");

    // Re-running for the same tenant/date is still idempotent.
    const eodBAgain = await api(baseUrl, "/api/reports/gl/batch/eod", { method: "POST", ...asB, body: { effectiveDate } });
    assert.equal(eodBAgain.status, 200, JSON.stringify(eodBAgain.data));
    assert.equal(eodBAgain.data.already_ran, true, "second EOD for the same tenant and date must be a no-op");
  } finally {
    await stop();
  }
});

test("one tenant's period close does not block another tenant's postings", async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const adminA = await loginAsAdmin(baseUrl);
    const suffix = `${Date.now()}${Math.floor(Math.random() * 1000)}`;
    const tenantB = `lock_b_${suffix}`;
    assert.equal((await api(baseUrl, "/api/admin/tenants", { method: "POST", token: adminA, body: { id: tenantB, name: `Lock B ${suffix}` } })).status, 201);
    const emailB = `lock.admin.${suffix}@example.com`;
    assert.equal((await api(baseUrl, "/api/users", {
      method: "POST", token: adminA, headers: { "X-Tenant-ID": tenantB },
      body: { fullName: "Lock B Admin", email: emailB, password: "LockAdmin@1234", role: "admin" },
    })).status, 201);
    const loginB = await api(baseUrl, "/api/auth/login", { method: "POST", body: { email: emailB, password: "LockAdmin@1234" } });
    const asB = { token: loginB.data.token as string, headers: { "X-Tenant-ID": tenantB } };

    // Tenant B gets an approved loan ready to disburse today.
    const tree = await api(baseUrl, "/api/hierarchy/tree", asB);
    const regionId = Number(tree.data.regions?.[0]?.id || 0);
    const code = suffix.slice(-6);
    const branch = await api(baseUrl, "/api/branches", { ...asB, method: "POST", body: { name: `Lock B ${code}`, locationAddress: "2 B St", county: "Nairobi", town: "Nairobi", regionId, branchCode: `LB-${code}` } });
    assert.equal(branch.status, 201, JSON.stringify(branch.data));
    const client = await api(baseUrl, "/api/clients", { ...asB, method: "POST", body: { fullName: `Lock B Client ${suffix}`, phone: `+2547${suffix.slice(-8)}` } });
    assert.equal(client.status, 201, JSON.stringify(client.data));
    const loan = await api(baseUrl, "/api/loans", { ...asB, method: "POST", body: { clientId: Number(client.data.id), principal: 1000, termWeeks: 4 } });
    assert.equal(loan.status, 201, JSON.stringify(loan.data));
    assert.equal((await api(baseUrl, `/api/loans/${loan.data.id}/approve`, { ...asB, method: "POST", body: { notes: "ok" } })).status, 200);

    // Tenant A closes today.
    const today = new Date().toISOString().slice(0, 10);
    const eodA = await api(baseUrl, "/api/reports/gl/batch/eod", { method: "POST", token: adminA, body: { effectiveDate: today } });
    assert.equal(eodA.status, 200, JSON.stringify(eodA.data));

    // Tenant B can still post today.
    const disburseB = await api(baseUrl, `/api/loans/${loan.data.id}/disburse`, { ...asB, method: "POST", body: { notes: "tenant B still open" } });
    assert.equal(disburseB.status, 200, `tenant A's close must not lock tenant B: ${JSON.stringify(disburseB.data)}`);
  } finally {
    await stop();
  }
});
