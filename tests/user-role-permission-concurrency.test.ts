import assert from "node:assert/strict";
import Database from "better-sqlite3";
import test from "node:test";
import { startServer, api, loginAsAdmin, isPostgresTestMode } from "./integration-helpers.js";

test("concurrent role and permission updates both persist atomically", { skip: isPostgresTestMode }, async () => {
  const { baseUrl, stop, dbFilePath } = await startServer();
  assert.ok(dbFilePath);
  const suffix = Date.now().toString();

  try {
    const adminToken = await loginAsAdmin(baseUrl);
    const branches = await api(baseUrl, "/api/branches?isActive=true&limit=200", { token: adminToken });
    assert.equal(branches.status, 200);
    const branchId = Number(branches.data.data[0]?.id || 0);
    assert.ok(branchId > 0);

    const target = await api(baseUrl, "/api/users", {
      method: "POST",
      token: adminToken,
      body: {
        fullName: "Concurrent RBAC Target " + suffix,
        email: "concurrent.rbac.target." + suffix + "@example.com",
        password: "Password@123",
        role: "loan_officer",
        branchId,
      },
    });
    assert.equal(target.status, 201, target.data?.message);
    const targetUserId = Number(target.data.id);
    assert.ok(targetUserId > 0);

    const permissionAdmin = await api(baseUrl, "/api/users", {
      method: "POST",
      token: adminToken,
      body: {
        fullName: "Concurrent Permission Admin " + suffix,
        email: "concurrent.permission.admin." + suffix + "@example.com",
        password: "Password@123",
        role: "it",
      },
    });
    assert.equal(permissionAdmin.status, 201, permissionAdmin.data?.message);

    const permissionAdminLogin = await api(baseUrl, "/api/auth/login", {
      method: "POST",
      body: {
        email: "concurrent.permission.admin." + suffix + "@example.com",
        password: "Password@123",
      },
    });
    assert.equal(permissionAdminLogin.status, 200);
    const permissionToken = String(permissionAdminLogin.data.token || "");
    assert.ok(permissionToken);

    const database = new Database(dbFilePath);
    let tokenVersionBefore = 0;
    try {
      const row = database.prepare(
        "SELECT token_version FROM users WHERE id = ? AND tenant_id = 'default'",
      ).get(targetUserId) as { token_version: number } | undefined;
      assert.ok(row);
      tokenVersionBefore = Number(row.token_version);
    } finally {
      database.close();
    }

    const [roleUpdate, permissionGrant] = await Promise.all([
      api(baseUrl, "/api/users/" + targetUserId + "/role", {
        method: "PATCH",
        token: adminToken,
        body: { role: "cashier", branchId },
      }),
      api(baseUrl, "/api/users/" + targetUserId + "/permissions", {
        method: "POST",
        token: permissionToken,
        body: { permissionId: "audit.view" },
      }),
    ]);

    assert.equal(roleUpdate.status, 200, roleUpdate.data?.message);
    assert.equal(permissionGrant.status, 201, permissionGrant.data?.message);

    const integrityDb = new Database(dbFilePath);
    try {
      const updatedUser = integrityDb.prepare(
        "SELECT role, token_version FROM users WHERE id = ? AND tenant_id = 'default'",
      ).get(targetUserId) as { role: string; token_version: number } | undefined;
      assert.ok(updatedUser);
      assert.equal(updatedUser.role, "cashier");
      assert.equal(Number(updatedUser.token_version), tokenVersionBefore + 2);

      const roles = integrityDb.prepare(
        "SELECT role FROM user_roles WHERE user_id = ? ORDER BY role",
      ).all(targetUserId) as Array<{ role: string }>;
      assert.deepEqual(roles.map((row) => row.role), ["cashier"]);

      const permissions = integrityDb.prepare(
        "SELECT permission_id FROM user_custom_permissions WHERE user_id = ?",
      ).all(targetUserId) as Array<{ permission_id: string }>;
      assert.deepEqual(permissions.map((row) => row.permission_id), ["audit.view"]);

      const auditActions = integrityDb.prepare(
        "SELECT action FROM audit_logs WHERE tenant_id = 'default' AND target_type = 'user' AND target_id = ? AND action IN ('user.role.allocated', 'user.permission.granted') ORDER BY action",
      ).all(targetUserId) as Array<{ action: string }>;
      assert.deepEqual(
        auditActions.map((row) => row.action),
        ["user.permission.granted", "user.role.allocated"],
      );

      assert.equal(integrityDb.pragma("foreign_key_check").length, 0);
      assert.equal(integrityDb.pragma("integrity_check")[0]?.integrity_check, "ok");
    } finally {
      integrityDb.close();
    }
  } finally {
    await stop();
  }
});
