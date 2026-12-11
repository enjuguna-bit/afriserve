import assert from "node:assert/strict";
import test from "node:test";
import { getCurrentTenantId, runWithTenant } from "../src/utils/tenantStore.js";

process.env.DB_CLIENT = "sqlite";
process.env.DB_PATH = ":memory:";
process.env.DATABASE_URL = "file::memory:";

const { prisma } = await import("../src/db/prismaClient.js");

test("Prisma tenant guards cannot be overridden by model query arguments", async () => {
  try {
    await prisma.$executeRawUnsafe(`
      CREATE TABLE clients (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tenant_id TEXT NOT NULL
      )
    `);
    await prisma.$executeRawUnsafe(`
      INSERT INTO clients (id, tenant_id) VALUES (1, 'tenant-a'), (2, 'tenant-b')
    `);

    assert.equal(
      await runWithTenant("tenant-a", async () => getCurrentTenantId()),
      "tenant-a",
      "the test should establish its tenant before issuing Prisma work",
    );
    const select = { id: true, tenant_id: true } as const;
    const foreignRows = await runWithTenant("tenant-a", async () => await prisma.clients.findMany({
      where: { tenant_id: "tenant-b" },
      select,
    }));
    assert.deepEqual(foreignRows, [], "findMany must keep the active tenant predicate last");

    const foreignUnique = await runWithTenant("tenant-a", async () => await prisma.clients.findUnique({
      where: { id: 2 },
      select,
    }));
    assert.equal(foreignUnique, null, "findUnique must include the active tenant predicate");

    const foreignUpdate = await runWithTenant("tenant-a", async () => await prisma.clients.updateMany({
      where: { tenant_id: "tenant-b" },
      data: { tenant_id: "changed" },
    }));
    assert.equal(foreignUpdate.count, 0, "bulk updates must not cross tenant boundaries");
  } finally {
    await prisma.$disconnect();
  }
});
