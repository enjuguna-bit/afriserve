import assert from "node:assert/strict";
import Database from "better-sqlite3";
import test from "node:test";
import { startServer, api, loginAsAdmin, isPostgresTestMode } from "./integration-helpers.js";

test("concurrent branch and staff administration preserves tenant hierarchy integrity", { skip: isPostgresTestMode }, async () => {
  const { baseUrl, stop, dbFilePath } = await startServer();
  assert.ok(dbFilePath);

  try {
    const token = await loginAsAdmin(baseUrl);
    const tree = await api(baseUrl, "/api/hierarchy/tree", { token });
    const regionId = Number(tree.data.regions[0]?.id || 0);
    assert.ok(regionId > 0);

    const suffix = Date.now().toString(36).toUpperCase();
    const branchPayload = (label: string, code: string) => ({
      name: `Concurrent ${label} ${suffix}`,
      locationAddress: "Concurrent test address",
      county: "Nairobi",
      town: "Nairobi",
      regionId,
      branchCode: code,
    });
    const [createdA, createdB] = await Promise.all([
      api(baseUrl, "/api/branches", { method: "POST", token, body: branchPayload("A", `CA-${suffix}`) }),
      api(baseUrl, "/api/branches", { method: "POST", token, body: branchPayload("B", `CB-${suffix}`) }),
    ]);
    assert.equal(createdA.status, 201);
    assert.equal(createdB.status, 201);

    const branchId = Number(createdA.data.id);
    const [editTown, editCounty] = await Promise.all([
      api(baseUrl, `/api/branches/${branchId}`, { method: "PATCH", token, body: { town: "Concurrent Town" } }),
      api(baseUrl, `/api/branches/${branchId}`, { method: "PATCH", token, body: { county: "Concurrent County" } }),
    ]);
    assert.equal(editTown.status, 200);
    assert.equal(editCounty.status, 200);
    const edited = await api(baseUrl, `/api/branches/${branchId}`, { token });
    assert.equal(edited.status, 200);
    assert.equal(edited.data.town, "Concurrent Town");
    assert.equal(edited.data.county, "Concurrent County");

    const userPayload = (name: string) => ({
      fullName: name,
      email: `${name.toLowerCase().replaceAll(" ", ".")}.${suffix}@example.com`,
      password: "Password@123",
      role: "loan_officer",
      branchId,
    });
    const [staffA, staffB] = await Promise.all([
      api(baseUrl, "/api/users", { method: "POST", token, body: userPayload(`Concurrent Staff A ${suffix}`) }),
      api(baseUrl, "/api/users", { method: "POST", token, body: userPayload(`Concurrent Staff B ${suffix}`) }),
    ]);
    assert.equal(staffA.status, 201);
    assert.equal(staffB.status, 201);

    const raceBranch = await api(baseUrl, "/api/branches", {
      method: "POST",
      token,
      body: branchPayload("Race", `CR-${suffix}`),
    });
    assert.equal(raceBranch.status, 201);
    const raceBranchId = Number(raceBranch.data.id);
    const [deactivation, assignment] = await Promise.all([
      api(baseUrl, `/api/branches/${raceBranchId}`, { method: "PATCH", token, body: { isActive: false } }),
      api(baseUrl, "/api/users", {
        method: "POST",
        token,
        body: {
          fullName: `Race Staff ${suffix}`,
          email: `race.staff.${suffix}@example.com`,
          password: "Password@123",
          role: "loan_officer",
          branchId: raceBranchId,
        },
      }),
    ]);

    const raceBranchState = await api(baseUrl, `/api/branches/${raceBranchId}`, { token });
    const integrityDb = new Database(dbFilePath);
    try {
      const attachedActiveUsers = Number(integrityDb.prepare(
        "SELECT COUNT(*) AS total FROM users WHERE branch_id = ? AND tenant_id = 'default' AND is_active = 1",
      ).get(raceBranchId)?.total || 0);
      const foreignKeyErrors = integrityDb.pragma("foreign_key_check");
      assert.equal(foreignKeyErrors.length, 0);

      if (assignment.status === 201) {
        assert.equal(deactivation.status, 409);
        assert.equal(Number(raceBranchState.data.is_active), 1);
        assert.equal(attachedActiveUsers, 1);
      } else {
        assert.ok([400, 409].includes(assignment.status));
        assert.equal(deactivation.status, 200);
        assert.equal(Number(raceBranchState.data.is_active), 0);
        assert.equal(attachedActiveUsers, 0);
      }
    } finally {
      integrityDb.close();
    }
  } finally {
    await stop();
  }
});
