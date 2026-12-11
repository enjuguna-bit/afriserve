import assert from "node:assert/strict";
import test from "node:test";
import { startServer, api, loginAsAdmin } from "./integration-helpers.js";

function uniqueSuffix() {
  return `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
}

test("investor dashboard context lists assigned branches and applies selected branch scope", async () => {
  const { baseUrl, stop } = await startServer();
  const suffix = uniqueSuffix();

  try {
    const adminToken = await loginAsAdmin(baseUrl);
    const branchResponse = await api(baseUrl, "/api/branches?isActive=true&limit=200&sortBy=id&sortOrder=asc", {
      token: adminToken,
    });
    assert.equal(branchResponse.status, 200);
    const branches = branchResponse.data.data.slice(0, 3);
    assert.equal(branches.length, 3);
    const branchIds = branches.map((branch: Record<string, unknown>) => Number(branch.id));

    for (const [index, branchId] of branchIds.entries()) {
      const client = await api(baseUrl, "/api/clients", {
        method: "POST",
        token: adminToken,
        body: {
          fullName: `Dashboard Context Borrower ${index} ${suffix}`,
          phone: `+2547${String(Date.now() + index).slice(-8)}`,
          branchId,
        },
      });
      assert.equal(client.status, 201, client.data?.message);
      const loan = await api(baseUrl, "/api/loans", {
        method: "POST",
        token: adminToken,
        body: { clientId: Number(client.data.id), principal: 1000 + index * 1000, termWeeks: 8 },
      });
      assert.equal(loan.status, 201, loan.data?.message);
    }

    const investor = await api(baseUrl, "/api/users", {
      method: "POST",
      token: adminToken,
      body: {
        fullName: `Dashboard Context Investor ${suffix}`,
        email: `dashboard.context.investor.${suffix}@example.com`,
        password: "Password@123",
        role: "investor",
        branchIds,
      },
    });
    assert.equal(investor.status, 201, investor.data?.message);
    const login = await api(baseUrl, "/api/auth/login", {
      method: "POST",
      body: { email: investor.data.email, password: "Password@123" },
    });
    assert.equal(login.status, 200);
    const token = String(login.data.token);

    const context = await api(baseUrl, "/api/reports/filter-options?agentRole=loan_officer", { token });
    assert.equal(context.status, 200);
    assert.deepEqual(
      new Set(context.data.offices.map((office: Record<string, unknown>) => Number(office.id))),
      new Set(branchIds),
    );

    const aggregate = await api(baseUrl, "/api/reports/portfolio", { token });
    assert.equal(aggregate.status, 200);
    assert.equal(Number(aggregate.data.total_loans), 3);
    for (const branchId of branchIds) {
      const selected = await api(baseUrl, `/api/reports/portfolio?branchId=${branchId}`, { token });
      assert.equal(selected.status, 200, selected.data?.message);
      assert.equal(Number(selected.data.total_loans), 1);
    }
    const unassigned = await api(baseUrl, `/api/reports/portfolio?branchId=${Number(branches[3]?.id)}`, { token });
    if (branches[3]) assert.equal(unassigned.status, 403);
  } finally {
    await stop();
  }
});

test("branch managers cannot request a loan officer dashboard outside their branch", async () => {
  const { baseUrl, stop } = await startServer();
  const suffix = uniqueSuffix();

  try {
    const adminToken = await loginAsAdmin(baseUrl);
    const branches = await api(baseUrl, "/api/branches?isActive=true&limit=200&sortBy=id&sortOrder=asc", { token: adminToken });
    assert.equal(branches.status, 200);
    const branchA = Number(branches.data.data[0].id);
    const branchB = Number(branches.data.data[1].id);
    const manager = await api(baseUrl, "/api/users", {
      method: "POST",
      token: adminToken,
      body: {
        fullName: `Context Branch Manager ${suffix}`,
        email: `context.manager.${suffix}@example.com`,
        password: "Password@123",
        role: "operations_manager",
        branchId: branchA,
      },
    });
    assert.equal(manager.status, 201);
    const foreignOfficer = await api(baseUrl, "/api/users", {
      method: "POST",
      token: adminToken,
      body: {
        fullName: `Foreign Context Officer ${suffix}`,
        email: `context.foreign.officer.${suffix}@example.com`,
        password: "Password@123",
        role: "loan_officer",
        branchId: branchB,
      },
    });
    assert.equal(foreignOfficer.status, 201);
    const inBranchOfficer = await api(baseUrl, "/api/users", {
      method: "POST",
      token: adminToken,
      body: {
        fullName: `Local Context Officer ${suffix}`,
        email: `context.local.officer.${suffix}@example.com`,
        password: "Password@123",
        role: "loan_officer",
        branchId: branchA,
      },
    });
    assert.equal(inBranchOfficer.status, 201);
    const managerLogin = await api(baseUrl, "/api/auth/login", {
      method: "POST",
      body: { email: manager.data.email, password: "Password@123" },
    });
    assert.equal(managerLogin.status, 200);

    const options = await api(baseUrl, "/api/reports/filter-options?agentRole=loan_officer", { token: managerLogin.data.token });
    assert.equal(options.status, 200);
    assert.ok(!options.data.agents.some((entry: Record<string, unknown>) => Number(entry.id) === Number(foreignOfficer.data.id)));
    assert.ok(options.data.agents.some((entry: Record<string, unknown>) => Number(entry.id) === Number(inBranchOfficer.data.id)));
    const officerView = await api(baseUrl, `/api/reports/portfolio?officerId=${Number(inBranchOfficer.data.id)}`, {
      token: managerLogin.data.token,
    });
    assert.equal(officerView.status, 200, officerView.data?.message);

    const transferred = await api(baseUrl, `/api/users/${Number(inBranchOfficer.data.id)}/profile`, {
      method: "PATCH",
      token: adminToken,
      body: { branchId: branchB },
    });
    assert.equal(transferred.status, 200, transferred.data?.message);
    const refreshedOptions = await api(baseUrl, "/api/reports/filter-options?agentRole=loan_officer", { token: managerLogin.data.token });
    assert.equal(refreshedOptions.status, 200);
    assert.ok(!refreshedOptions.data.agents.some((entry: Record<string, unknown>) => Number(entry.id) === Number(inBranchOfficer.data.id)));
    const transferredOfficerAttempt = await api(baseUrl, `/api/reports/portfolio?officerId=${Number(inBranchOfficer.data.id)}`, {
      token: managerLogin.data.token,
    });
    assert.equal(transferredOfficerAttempt.status, 403);
    const attempted = await api(baseUrl, `/api/reports/portfolio?officerId=${Number(foreignOfficer.data.id)}`, {
      token: managerLogin.data.token,
    });
    assert.equal(attempted.status, 403);
  } finally {
    await stop();
  }
});

test("tenant role changes refresh active sessions and enforce permissions on report APIs", async () => {
  const { baseUrl, stop } = await startServer();
  const suffix = uniqueSuffix();

  try {
    const adminToken = await loginAsAdmin(baseUrl);
    const branches = await api(baseUrl, "/api/branches?isActive=true&limit=200", { token: adminToken });
    assert.equal(branches.status, 200);
    const branchId = Number(branches.data.data[0]?.id);
    assert.ok(branchId > 0);

    const createdRole = await api(baseUrl, "/api/access/roles", {
      method: "POST",
      token: adminToken,
      body: {
        name: `Field Reviewer ${suffix}`,
        description: "Can inspect reports for an assigned branch.",
        baseRole: "loan_officer",
        permissions: ["report.view", "user.view"],
      },
    });
    assert.equal(createdRole.status, 201, createdRole.data?.message);
    const roleKey = String(createdRole.data.role.key);

    const roleUser = await api(baseUrl, "/api/users", {
      method: "POST",
      token: adminToken,
      body: {
        fullName: `Field Reviewer User ${suffix}`,
        email: `field.reviewer.${suffix}@example.com`,
        password: "Password@123",
        role: roleKey,
        branchId,
      },
    });
    assert.equal(roleUser.status, 201, roleUser.data?.message);
    const roleLogin = await api(baseUrl, "/api/auth/login", {
      method: "POST",
      body: { email: roleUser.data.email, password: "Password@123" },
    });
    assert.equal(roleLogin.status, 200);
    const token = String(roleLogin.data.token);
    const session = await api(baseUrl, "/api/auth/me", { token });
    assert.equal(session.status, 200);
    assert.ok(session.data.authorization_roles.includes("loan_officer"));
    assert.deepEqual(session.data.permissions, ["report.view", "user.view"]);
    const reportBefore = await api(baseUrl, "/api/reports/portfolio", { token });
    assert.equal(reportBefore.status, 200);
    const usersBefore = await api(baseUrl, "/api/users?limit=1", { token });
    assert.equal(usersBefore.status, 200);

    const updated = await api(baseUrl, `/api/access/roles/${encodeURIComponent(roleKey)}`, {
      method: "PATCH",
      token: adminToken,
      body: { permissions: ["loan.view"], description: "Report access removed." },
    });
    assert.equal(updated.status, 200, updated.data?.message);
    const usersAfter = await api(baseUrl, "/api/users?limit=1", { token });
    assert.equal(usersAfter.status, 403);
    const updatedSession = await api(baseUrl, "/api/auth/me", { token });
    assert.deepEqual(updatedSession.data.permissions, ["loan.view"]);
    const reportAfter = await api(baseUrl, "/api/reports/portfolio", { token });
    assert.equal(reportAfter.status, 403);

    const history = await api(baseUrl, `/api/access/roles/${encodeURIComponent(roleKey)}/history`, { token: adminToken });
    assert.equal(history.status, 200);
    assert.ok(history.data.entries.some((entry: Record<string, unknown>) => String(entry.action).startsWith("role.")));

    const protectedEdit = await api(baseUrl, "/api/access/roles/admin", {
      method: "PATCH",
      token: adminToken,
      body: { permissions: ["report.view"] },
    });
    assert.equal(protectedEdit.status, 403);
  } finally {
    await stop();
  }
});
