import assert from "node:assert/strict";
import test from "node:test";
import { api, loginAsAdmin, startServer } from "./integration-helpers.js";

test("tenant user can sign in from the default portal without prior tenant selection", async () => {
  const { baseUrl, stop } = await startServer();

  try {
    const superAdminToken = await loginAsAdmin(baseUrl);
    const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`;
    const tenantId = `direct_login_${suffix}`;
    const email = `direct.login.${suffix}@example.com`;
    const password = "TenantLogin@123";

    const tenant = await api(baseUrl, "/api/admin/tenants", {
      method: "POST",
      token: superAdminToken,
      body: { id: tenantId, name: `Direct Login Tenant ${suffix}` },
    });
    assert.equal(tenant.status, 201, JSON.stringify(tenant.data));

    const user = await api(baseUrl, "/api/users", {
      method: "POST",
      token: superAdminToken,
      headers: { "X-Tenant-ID": tenantId },
      body: {
        fullName: `Direct Login User ${suffix}`,
        email,
        password,
        role: "investor",
      },
    });
    assert.equal(user.status, 201, JSON.stringify(user.data));

    const login = await api(baseUrl, "/api/auth/login", {
      method: "POST",
      body: { email, password },
    });
    assert.equal(login.status, 200, JSON.stringify(login.data));
    assert.equal(login.data.tenantId, tenantId, JSON.stringify({ ...login.data, token: undefined, refreshToken: undefined }));

    const session = await api(baseUrl, "/api/auth/me", {
      token: login.data.token,
      headers: { "X-Tenant-ID": tenantId },
    });
    assert.equal(session.status, 200, JSON.stringify(session.data));
    assert.equal(session.data.tenantId, tenantId);
  } finally {
    await stop();
  }
});
