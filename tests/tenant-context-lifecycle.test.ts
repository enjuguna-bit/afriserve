import test from "node:test";
import assert from "node:assert/strict";
import { api, loginAsAdmin, startServer } from "./integration-helpers.js";

test("unregistered and suspended tenants cannot use tenant-scoped APIs", async () => {
  const { baseUrl, stop } = await startServer();

  try {
    const adminToken = await loginAsAdmin(baseUrl);
    const tenantId = `audit_${Date.now()}_${Math.floor(Math.random() * 10000)}`;
    const created = await api(baseUrl, "/api/admin/tenants", {
      method: "POST",
      token: adminToken,
      body: { id: tenantId, name: "Lifecycle Audit Tenant" },
    });
    assert.equal(created.status, 201);

    const activeTenantLogin = await api(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "X-Tenant-ID": tenantId },
      body: { email: "admin@afriserve.local", password: "Admin@123" },
    });
    assert.equal(activeTenantLogin.status, 200);

    const suspended = await api(baseUrl, `/api/admin/tenants/${tenantId}`, {
      method: "PATCH",
      token: adminToken,
      body: { status: "suspended" },
    });
    assert.equal(suspended.status, 200);

    const suspendedTenantLogin = await api(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "X-Tenant-ID": tenantId },
      body: { email: "admin@afriserve.local", password: "Admin@123" },
    });
    assert.equal(suspendedTenantLogin.status, 403);

    const unregisteredTenantLogin = await api(baseUrl, "/api/auth/login", {
      method: "POST",
      headers: { "X-Tenant-ID": `${tenantId}_unknown` },
      body: { email: "admin@afriserve.local", password: "Admin@123" },
    });
    assert.equal(unregisteredTenantLogin.status, 403);
  } finally {
    await stop();
  }
});
