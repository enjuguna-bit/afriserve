import test from "node:test";
import assert from "node:assert/strict";
import { api, loginAsAdmin, startServer } from "./integration-helpers.js";

// Audit item 21 (2026-12-12): an admin must be able to onboard a client end to end
// (create it, then add a guarantor and collateral). Ownership checks apply to loan
// officers only.
test("admin can create a client and add its guarantor and collateral", async () => {
  const { baseUrl, stop } = await startServer();
  try {
    const adminToken = await loginAsAdmin(baseUrl);
    const client = await api(baseUrl, "/api/clients", {
      method: "POST",
      token: adminToken,
      body: { fullName: "Admin Onboarded Client", phone: "+254700777001" },
    });
    assert.equal(client.status, 201);

    const guarantor = await api(baseUrl, `/api/clients/${client.data.id}/guarantors`, {
      method: "POST",
      token: adminToken,
      body: { fullName: "Admin Path Guarantor", phone: "+254700777002", guaranteeAmount: 1000 },
    });
    assert.equal(guarantor.status, 201);

    const collateral = await api(baseUrl, `/api/clients/${client.data.id}/collaterals`, {
      method: "POST",
      token: adminToken,
      body: { assetType: "chattel", description: "Television set", estimatedValue: 5000 },
    });
    assert.equal(collateral.status, 201);
  } finally {
    await stop();
  }
});
