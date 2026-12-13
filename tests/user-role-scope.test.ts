import assert from "node:assert/strict";
import test from "node:test";
import { startServer, api, loginAsAdmin } from "./integration-helpers.js";

test("every supported role follows its declared branch scope and can sign in", async () => {
  const { baseUrl, stop } = await startServer();

  try {
    const adminToken = await loginAsAdmin(baseUrl);
    const roleResponse = await api(baseUrl, "/api/users/roles", { token: adminToken });
    assert.equal(roleResponse.status, 200);

    const ruleByRole = new Map(roleResponse.data.roles.map((role: Record<string, any>) => [role.key, role.branchAssignment]));
    assert.deepEqual([...ruleByRole.keys()], [
      "admin", "ceo", "finance", "investor", "partner", "operations_manager", "it", "area_manager", "loan_officer", "cashier",
    ]);
    assert.equal(ruleByRole.get("investor"), "optional_multiple");
    assert.equal(ruleByRole.get("ceo"), "prohibited");
    assert.equal(ruleByRole.get("it"), "prohibited");
    assert.equal(ruleByRole.get("loan_officer"), "required_single");
    assert.equal(ruleByRole.get("area_manager"), "required_multiple");

    const branchResponse = await api(baseUrl, "/api/branches?isActive=true&limit=500&sortBy=id&sortOrder=asc", {
      token: adminToken,
    });
    assert.equal(branchResponse.status, 200);
    const branches = branchResponse.data.data;
    assert.ok(branches.length >= 3);
    const branchA = Number(branches[0].id);
    const sameRegionBranches = branches.filter((branch: Record<string, any>) =>
      Number(branch.region_id) === Number(branches[0].region_id),
    );
    assert.ok(sameRegionBranches.length >= 2);
    const areaBranchIds = sameRegionBranches.slice(0, 2).map((branch: Record<string, any>) => Number(branch.id));

    const noBranchOperationalUser = await api(baseUrl, "/api/users", {
      method: "POST",
      token: adminToken,
      body: {
        fullName: "Missing Branch Cashier",
        email: `missing.branch.cashier.${Date.now()}@example.com`,
        password: "Password@123",
        role: "cashier",
      },
    });
    assert.equal(noBranchOperationalUser.status, 400);
    assert.match(noBranchOperationalUser.data.message, /Select one active branch/);

    const roleSetups = [
      { role: "admin", branchIds: undefined },
      { role: "ceo", branchIds: undefined },
      { role: "finance", branchIds: undefined },
      { role: "investor", branchIds: undefined },
      { role: "it", branchIds: undefined },
      { role: "partner", branchIds: [branchA] },
      { role: "operations_manager", branchId: branchA },
      { role: "area_manager", branchIds: areaBranchIds, primaryRegionId: Number(branches[0].region_id) },
      { role: "loan_officer", branchId: branchA },
      { role: "cashier", branchId: branchA },
    ];

    const createdUsers: Array<{ role: string; email: string; id: number }> = [];
    const suffix = Date.now();
    for (const [index, setup] of roleSetups.entries()) {
      const email = `scope.${setup.role}.${suffix}.${index}@example.com`;
      const created = await api(baseUrl, "/api/users", {
        method: "POST",
        token: adminToken,
        body: {
          fullName: `Scope Test ${setup.role}`,
          email,
          password: "Password@123",
          role: setup.role,
          ...(setup as Record<string, unknown>),
        },
      });
      assert.equal(created.status, 201, `${setup.role}: ${created.data.message || "creation failed"}`);
      createdUsers.push({ role: setup.role, email, id: Number(created.data.id) });

      if (setup.role === "investor") {
        assert.equal(created.data.branch_id, null);
        assert.deepEqual(created.data.assigned_branch_ids, []);
      }
      if (setup.role === "ceo" || setup.role === "finance" || setup.role === "it" || setup.role === "admin") {
        assert.equal(created.data.branch_id, null);
      }
    }

    for (const user of createdUsers) {
      const login = await api(baseUrl, "/api/auth/login", {
        method: "POST",
        body: { email: user.email, password: "Password@123" },
      });
      assert.equal(login.status, 200, `${user.role} login failed`);
      const me = await api(baseUrl, "/api/auth/me", { token: login.data.token });
      assert.equal(me.status, 200, `${user.role} session failed`);
    }

    const investor = createdUsers.find((user) => user.role === "investor");
    assert.ok(investor);
    const investorLogin = await api(baseUrl, "/api/auth/login", {
      method: "POST",
      body: { email: investor.email, password: "Password@123" },
    });
    // Ownership rule (2026-12-13): an investor with no organization and no branch
    // assignment no longer inherits tenant-wide visibility; reports are refused until
    // an administrator links it to an organization or assigns branches.
    const investorReports = await api(baseUrl, "/api/reports/portfolio", { token: investorLogin.data.token });
    assert.equal(investorReports.status, 403, JSON.stringify(investorReports.data));
    assert.match(String(investorReports.data?.message || ""), /not linked to an organization/);
    const investorClientAccess = await api(baseUrl, "/api/clients", { token: investorLogin.data.token });
    assert.equal(investorClientAccess.status, 403);

    const mixedRoleNoBranch = await api(baseUrl, "/api/users", {
      method: "POST",
      token: adminToken,
      body: {
        fullName: "Investor Cashier Mixed Role",
        email: `scope.mixed.${suffix}@example.com`,
        password: "Password@123",
        role: "investor",
        roles: ["investor", "cashier"],
      },
    });
    assert.equal(mixedRoleNoBranch.status, 400);
    assert.match(mixedRoleNoBranch.data.message, /Select one active branch/);

    const mixedRoleWithBranch = await api(baseUrl, "/api/users", {
      method: "POST",
      token: adminToken,
      body: {
        fullName: "Investor Cashier Assigned Role",
        email: `scope.mixed.assigned.${suffix}@example.com`,
        password: "Password@123",
        role: "investor",
        roles: ["investor", "cashier"],
        branchId: branchA,
      },
    });
    assert.equal(mixedRoleWithBranch.status, 201);
    assert.equal(mixedRoleWithBranch.data.role, "cashier");
    assert.deepEqual(new Set(mixedRoleWithBranch.data.roles), new Set(["investor", "cashier"]));
  } finally {
    await stop();
  }
});
