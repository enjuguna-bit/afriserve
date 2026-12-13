import assert from "node:assert/strict";
import Database from "better-sqlite3";
import test from "node:test";
import { startServer, api, loginAsAdmin } from "./integration-helpers.js";

test("branch creation, tenant isolation, assignment, archival, and reactivation stay consistent", async () => {
  const { baseUrl, stop, dbFilePath } = await startServer();

  try {
    const adminToken = await loginAsAdmin(baseUrl);
    const initialBranches = await api(baseUrl, "/api/branches?isActive=true&limit=500", { token: adminToken });
    assert.equal(initialBranches.status, 200);
    const initialBranch = initialBranches.data.data[0];
    assert.ok(initialBranch);

    const tenantBSuffix = Date.now().toString(36).toLowerCase();
    const tenantBId = `branch_test_${tenantBSuffix}`;
    const tenantBBranchName = `Tenant B private branch ${tenantBSuffix}`;
    const tenantBBranchCode = `TB-${tenantBSuffix.toUpperCase()}`;
    const tenantB = await api(baseUrl, "/api/admin/tenants", {
      method: "POST",
      token: adminToken,
      body: { id: tenantBId, name: `Branch Test Tenant ${tenantBSuffix}` },
    });
    assert.equal(tenantB.status, 201);

    const tenantBAdminEmail = `tenant.admin.${tenantBSuffix}@example.com`;
    const createdTenantAdmin = await api(baseUrl, "/api/users", {
      method: "POST",
      token: adminToken,
      headers: { "X-Tenant-ID": tenantBId },
      body: {
        fullName: `Tenant Admin ${tenantBSuffix}`,
        email: tenantBAdminEmail,
        password: "Password@123",
        role: "admin",
      },
    });
    assert.equal(createdTenantAdmin.status, 201);
    assert.equal(createdTenantAdmin.data.branch_id, null);

    const tenantBAdminLogin = await api(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "X-Tenant-ID": tenantBId },
      body: { email: tenantBAdminEmail, password: "Password@123" },
    });
    assert.equal(tenantBAdminLogin.status, 200);
    const tenantBToken = tenantBAdminLogin.data.token;

    const createdTenantBBranch = await api(baseUrl, "/api/branches", {
      method: "POST",
      token: tenantBToken,
      headers: { "X-Tenant-ID": tenantBId },
      body: {
        name: tenantBBranchName,
        locationAddress: "Test address",
        county: "Nairobi",
        town: "Nairobi",
        regionId: Number(initialBranch.region_id),
        branchCode: tenantBBranchCode,
      },
    });
    assert.equal(createdTenantBBranch.status, 201);
    const tenantBBranchId = Number(createdTenantBBranch.data.id);

    const visibleBranches = await api(baseUrl, "/api/branches?isActive=true&limit=500", { token: adminToken });
    assert.equal(visibleBranches.status, 200);
    assert.ok(!visibleBranches.data.data.some((branch: Record<string, any>) => Number(branch.id) === tenantBBranchId));

    const foreignAssignment = await api(baseUrl, "/api/users", {
      method: "POST",
      token: adminToken,
      body: {
        fullName: "Foreign Branch Investor",
        email: "foreign.branch.investor@example.com",
        password: "Password@123",
        role: "investor",
        branchIds: [tenantBBranchId],
      },
    });
    assert.equal(foreignAssignment.status, 400);
    assert.match(foreignAssignment.data.message, new RegExp(`Branch #${tenantBBranchId} is unavailable in this tenant`));

    const branchListForTenantB = await api(baseUrl, "/api/branches?isActive=true", {
      token: tenantBToken,
      headers: { "X-Tenant-ID": tenantBId },
    });
    assert.equal(branchListForTenantB.status, 200);
    assert.ok(branchListForTenantB.data.data.some((branch: Record<string, any>) => Number(branch.id) === tenantBBranchId));
    assert.ok(!branchListForTenantB.data.data.some((branch: Record<string, any>) => Number(branch.id) === Number(initialBranch.id)));

    const duplicateForeignCode = await api(baseUrl, `/api/branches/${initialBranch.id}`, {
      method: "PATCH",
      token: adminToken,
      body: { branchCode: tenantBBranchCode },
    });
    assert.equal(duplicateForeignCode.status, 409);
    assert.match(duplicateForeignCode.data.message, /Branch code already exists/);

    const hierarchyTree = await api(baseUrl, "/api/hierarchy/tree", { token: adminToken });
    const regionId = Number(initialBranch.region_id || hierarchyTree.data.regions[0]?.id || 0);
    assert.ok(regionId > 0);

    const suffix = Date.now().toString(36).toUpperCase();
    const createdBranch = await api(baseUrl, "/api/branches", {
      method: "POST",
      token: adminToken,
      body: {
        name: `Lifecycle Branch ${suffix}`,
        locationAddress: "14 Test Avenue",
        county: "Nairobi",
        town: "Nairobi",
        regionId,
        branchCode: `LC-${suffix}`,
      },
    });
    assert.equal(createdBranch.status, 201);
    const branchId = Number(createdBranch.data.id);

    const visibleImmediately = await api(baseUrl, "/api/branches?isActive=true&limit=500", { token: adminToken });
    assert.ok(visibleImmediately.data.data.some((branch: Record<string, any>) => Number(branch.id) === branchId));

    const investor = await api(baseUrl, "/api/users", {
      method: "POST",
      token: adminToken,
      body: {
        fullName: "Multi Branch Investor",
        email: `lifecycle.investor.${suffix}@example.com`,
        password: "Password@123",
        role: "investor",
        branchIds: [branchId, Number(initialBranch.id)],
      },
    });
    assert.equal(investor.status, 201);
    assert.equal(investor.data.branch_id, null);
    assert.deepEqual(new Set(investor.data.assigned_branch_ids), new Set([branchId, Number(initialBranch.id)]));

    const client = await api(baseUrl, "/api/clients", {
      method: "POST",
      token: adminToken,
      body: {
        fullName: `Lifecycle Test Customer ${suffix}`,
        phone: `+2547${String(Date.now()).slice(-8)}`,
        nationalId: `LC-${suffix}`,
        branchId,
      },
    });
    assert.equal(client.status, 201);
    const clientId = Number(client.data.id);

    const permanentDeleteDenied = await api(baseUrl, `/api/branches/${branchId}/permanent`, {
      method: "DELETE",
      token: adminToken,
    });
    assert.equal(permanentDeleteDenied.status, 409, JSON.stringify(permanentDeleteDenied.data));
    assert.equal(Number(permanentDeleteDenied.data.dependencies.clients_assigned), 1);
    assert.equal(Number(permanentDeleteDenied.data.dependencies.branch_assignments), 1);

    const updatedBranch = await api(baseUrl, `/api/branches/${branchId}`, {
      method: "PATCH",
      token: adminToken,
      body: { town: "Westlands" },
    });
    assert.equal(updatedBranch.status, 200);
    assert.equal(updatedBranch.data.branch.town, "Westlands");

    const deactivated = await api(baseUrl, `/api/branches/${branchId}`, {
      method: "PATCH",
      token: adminToken,
      body: { isActive: false },
    });
    assert.equal(deactivated.status, 200);

    const visibleAfterDeactivation = await api(baseUrl, "/api/branches?isActive=true&limit=500", { token: adminToken });
    assert.ok(!visibleAfterDeactivation.data.data.some((branch: Record<string, any>) => Number(branch.id) === branchId));

    const historicalBranch = await api(baseUrl, `/api/branches/${branchId}`, { token: adminToken });
    assert.equal(historicalBranch.status, 200);
    assert.equal(Number(historicalBranch.data.is_active), 0);
    assert.equal(Number(historicalBranch.data.stats.total_clients), 1);
    const historicalClient = await api(baseUrl, `/api/clients/${clientId}`, { token: adminToken });
    assert.equal(historicalClient.status, 200);
    assert.equal(Number(historicalClient.data.branch_id), branchId);

    const inactiveAssignment = await api(baseUrl, "/api/users", {
      method: "POST",
      token: adminToken,
      body: {
        fullName: "Inactive Branch Cashier",
        email: `inactive.cashier.${suffix}@example.com`,
        password: "Password@123",
        role: "cashier",
        branchId,
      },
    });
    assert.equal(inactiveAssignment.status, 400);
    assert.match(inactiveAssignment.data.message, /Lifecycle Branch .* is inactive/);

    const investorLogin = await api(baseUrl, "/api/auth/login", {
      method: "POST",
      body: { email: investor.data.email, password: "Password@123" },
    });
    assert.equal(investorLogin.status, 200);
    const investorBranches = await api(baseUrl, "/api/branches", { token: investorLogin.data.token });
    assert.equal(investorBranches.status, 200);
    assert.deepEqual(
      new Set(investorBranches.data.data.map((branch: Record<string, any>) => Number(branch.id))),
      new Set([Number(initialBranch.id)]),
    );

    const reactivated = await api(baseUrl, `/api/branches/${branchId}`, {
      method: "PATCH",
      token: adminToken,
      body: { isActive: true },
    });
    assert.equal(reactivated.status, 200);
    assert.equal(Number(reactivated.data.branch.is_active), 1);

    const manager = await api(baseUrl, "/api/users", {
      method: "POST",
      token: adminToken,
      body: {
        fullName: "Transferable Branch Manager",
        email: `lifecycle.manager.${suffix}@example.com`,
        password: "Password@123",
        role: "operations_manager",
        branchId,
      },
    });
    assert.equal(manager.status, 201);
    const transferredManager = await api(baseUrl, `/api/users/${manager.data.id}/profile`, {
      method: "PATCH",
      token: adminToken,
      body: { branchId: Number(initialBranch.id) },
    });
    assert.equal(transferredManager.status, 200);
    assert.equal(Number(transferredManager.data.user.branch_id), Number(initialBranch.id));

    const hiddenForeignBranch = await api(baseUrl, `/api/branches/${tenantBBranchId}`, { token: adminToken });
    assert.equal(hiddenForeignBranch.status, 404);

    // Direct SQLite integrity checks: only when the run uses a SQLite file (DB_PATH).
    if (dbFilePath) {
      const integrityDb = new Database(dbFilePath);
      try {
        const integrityErrors = integrityDb.pragma("foreign_key_check");
        assert.equal(integrityErrors.length, 0);
        const partialUser = integrityDb.prepare(
          "SELECT id FROM users WHERE email = ? AND tenant_id = 'default'",
        ).get("foreign.branch.investor@example.com");
        assert.equal(partialUser, undefined);
        const auditRows = integrityDb.prepare(`
          SELECT action FROM audit_logs
          WHERE tenant_id = 'default' AND target_type = 'branch' AND target_id = ?
        `).all(branchId) as Array<{ action: string }>;
        assert.ok(auditRows.some((row) => row.action === "branch.created"));
        assert.ok(auditRows.some((row) => row.action === "branch.updated"));
        assert.ok(auditRows.some((row) => row.action === "branch.activated"));
        const branchUpdateDetails = integrityDb.prepare(`
          SELECT details FROM audit_logs
          WHERE tenant_id = 'default' AND target_type = 'branch' AND target_id = ? AND action = 'branch.updated'
        `).all(branchId) as Array<{ details: string }>;
        const townUpdate = branchUpdateDetails
          .map((row) => JSON.parse(row.details || "{}"))
          .find((details) => details.town === "Westlands");
        assert.equal(townUpdate?.previousValues?.town, "Nairobi");
        const rejectedAssignmentDetails = integrityDb.prepare(`
          SELECT details FROM audit_logs WHERE tenant_id = 'default' AND action = 'user.branch_assignment.rejected'
        `).all() as Array<{ details: string }>;
        assert.ok(rejectedAssignmentDetails.some((row) => row.details.includes(String(tenantBBranchId))));
        const tenantAudit = integrityDb.prepare(`
          SELECT details FROM audit_logs WHERE tenant_id = 'default' AND action = 'tenant.created'
        `).all() as Array<{ details: string }>;
        assert.ok(tenantAudit.some((row) => row.details.includes(tenantBId)));
      } finally {
        integrityDb.close();
      }
    }
  } finally {
    await stop();
  }
});
