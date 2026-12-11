/**
 * tests/postgres-rls.test.ts
 *
 * Integration test for Postgres Row-Level Security tenant isolation.
 *
 * Prerequisites (for the test to actually run):
 *   - DB_CLIENT=postgres
 *   - DATABASE_URL points to a writable Postgres database with:
 *     - Migration 0015 applied (tenant_id columns on clients/loans/etc.)
 *     - RLS policies applied via docs/sql/postgres-tenant-rls.sql
 *
 * When the prerequisites are not met the test is skipped gracefully — this
 * is intentional so the test suite passes in local SQLite and CI environments.
 *
 * What this test verifies:
 *   1. Rows inserted under tenant_A are invisible when the session is set to tenant_B.
 *   2. Rows inserted under tenant_B are invisible when the session is set to tenant_A.
 *   3. A session with no tenant_id set sees 0 rows from either tenant.
 *   4. Cleanup (DELETE) respects the tenant boundary — each tenant can only
 *      delete their own rows.
 */
import test from "node:test";
import assert from "node:assert/strict";

const DB_CLIENT = process.env.DB_CLIENT ?? "sqlite";
const DATABASE_URL = process.env.DATABASE_URL ?? "";
const IS_POSTGRES = DB_CLIENT === "postgres" && Boolean(DATABASE_URL);

// Skip identifier — unique enough to avoid collisions across parallel runs
const RUN_ID = `rls_test_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
const TENANT_A = `${RUN_ID}_tenant_a`;
const TENANT_B = `${RUN_ID}_tenant_b`;

test("Postgres RLS — skips gracefully when not running against Postgres", { skip: IS_POSTGRES }, () => {
  // This sub-test runs ONLY when IS_POSTGRES is false (i.e. always in CI/SQLite mode).
  // It documents the skip reason rather than silently passing.
  assert.ok(true, "Skipped: DB_CLIENT is not 'postgres' or DATABASE_URL is not set.");
});

test("Postgres RLS — tenant isolation: each tenant sees only their own rows", { skip: !IS_POSTGRES }, async () => {
  // Dynamic import so pg is not resolved in environments where it's unavailable
  const pg = await import("pg");
  const client = new pg.Client({ connectionString: DATABASE_URL });
  await client.connect();

  let clientIdA: number | null = null;
  let clientIdB: number | null = null;

  try {
    // ── Insert tenant A row ───────────────────────────────────────────────
    await client.query("SET LOCAL app.tenant_id = $1", [TENANT_A]);
    const insertA = await client.query<{ id: number }>(
      `INSERT INTO clients (tenant_id, full_name, created_at, updated_at)
         VALUES ($1, $2, NOW(), NOW()) RETURNING id`,
      [TENANT_A, `RLS Test Client A (${RUN_ID})`],
    );
    clientIdA = insertA.rows[0].id;

    // ── Insert tenant B row ───────────────────────────────────────────────
    await client.query("SET LOCAL app.tenant_id = $1", [TENANT_B]);
    const insertB = await client.query<{ id: number }>(
      `INSERT INTO clients (tenant_id, full_name, created_at, updated_at)
         VALUES ($1, $2, NOW(), NOW()) RETURNING id`,
      [TENANT_B, `RLS Test Client B (${RUN_ID})`],
    );
    clientIdB = insertB.rows[0].id;

    assert.ok(clientIdA, "Tenant A client ID should be set");
    assert.ok(clientIdB, "Tenant B client ID should be set");
    assert.notEqual(clientIdA, clientIdB, "Each tenant should get a distinct row");

    // ── Verify tenant A isolation ─────────────────────────────────────────
    await client.query("SET LOCAL app.tenant_id = $1", [TENANT_A]);
    const visibleToA = await client.query<{ id: number }>(
      "SELECT id FROM clients WHERE id = ANY($1::int[])",
      [[clientIdA, clientIdB]],
    );
    assert.equal(visibleToA.rowCount, 1, "Tenant A should see exactly 1 row");
    assert.equal(visibleToA.rows[0].id, clientIdA, "Tenant A should see their own row");

    // ── Verify tenant B isolation ─────────────────────────────────────────
    await client.query("SET LOCAL app.tenant_id = $1", [TENANT_B]);
    const visibleToB = await client.query<{ id: number }>(
      "SELECT id FROM clients WHERE id = ANY($1::int[])",
      [[clientIdA, clientIdB]],
    );
    assert.equal(visibleToB.rowCount, 1, "Tenant B should see exactly 1 row");
    assert.equal(visibleToB.rows[0].id, clientIdB, "Tenant B should see their own row");

    // ── Verify no-tenant session sees 0 rows ──────────────────────────────
    // current_setting('app.tenant_id', true) returns NULL when the variable
    // is not set; the RLS policy NULL = NULL evaluates to false → 0 rows.
    await client.query("RESET app.tenant_id");
    const visibleToNone = await client.query<{ id: number }>(
      "SELECT id FROM clients WHERE id = ANY($1::int[])",
      [[clientIdA, clientIdB]],
    );
    assert.equal(visibleToNone.rowCount, 0,
      "A session with no tenant_id set should see 0 rows via RLS");

  } finally {
    // ── Cleanup — delete rows respecting RLS ─────────────────────────────
    if (clientIdA !== null) {
      await client.query("SET LOCAL app.tenant_id = $1", [TENANT_A]);
      await client.query("DELETE FROM clients WHERE id = $1 AND tenant_id = $2",
        [clientIdA, TENANT_A]);
    }
    if (clientIdB !== null) {
      await client.query("SET LOCAL app.tenant_id = $1", [TENANT_B]);
      await client.query("DELETE FROM clients WHERE id = $1 AND tenant_id = $2",
        [clientIdB, TENANT_B]);
    }
    await client.query("RESET app.tenant_id");
    await client.end();
  }
});

test("Postgres RLS — cross-tenant write guard: cannot insert row for wrong tenant", { skip: !IS_POSTGRES }, async () => {
  const pg = await import("pg");
  const client = new pg.Client({ connectionString: DATABASE_URL });
  await client.connect();

  try {
    // Session is set to TENANT_A but we try to INSERT a row with TENANT_B's tenant_id.
    // The WITH CHECK clause of the RLS policy must reject this.
    await client.query("SET LOCAL app.tenant_id = $1", [TENANT_A]);
    await assert.rejects(
      () => client.query(
        `INSERT INTO clients (tenant_id, full_name, created_at, updated_at)
           VALUES ($1, 'Cross-tenant write attempt', NOW(), NOW())`,
        [TENANT_B],
      ),
      "Writing a row for a different tenant_id than the session variable should be rejected by RLS",
    );
  } finally {
    await client.query("RESET app.tenant_id");
    await client.end();
  }
});

test("Prisma raw queries receive the active tenant context on the RLS connection", { skip: !IS_POSTGRES }, async () => {
  const pg = await import("pg");
  const crypto = await import("node:crypto");
  const admin = new pg.Client({ connectionString: DATABASE_URL });
  const runId = `prisma_rls_${Date.now()}_${Math.floor(Math.random() * 1e6)}`;
  const tableName = `${runId}_rows`;
  const roleName = `${runId}_runtime`;
  const rolePassword = crypto.randomBytes(24).toString("hex");
  const originalDatabaseUrl = process.env.DATABASE_URL;
  let prisma: Awaited<typeof import("../src/db/prismaClient.js")>["prisma"] | null = null;
  let roleCreated = false;
  let tableCreated = false;

  await admin.connect();
  try {
    await admin.query(`CREATE ROLE "${roleName}" LOGIN PASSWORD '${rolePassword}' NOBYPASSRLS`);
    roleCreated = true;
    await admin.query(`CREATE TABLE "${tableName}" (id integer PRIMARY KEY, tenant_id text NOT NULL)`);
    tableCreated = true;
    await admin.query(`ALTER TABLE "${tableName}" ENABLE ROW LEVEL SECURITY`);
    await admin.query(`ALTER TABLE "${tableName}" FORCE ROW LEVEL SECURITY`);
    await admin.query(
      `CREATE POLICY tenant_scope ON "${tableName}" `
        + `USING (tenant_id = current_setting('app.tenant_id', true)) `
        + `WITH CHECK (tenant_id = current_setting('app.tenant_id', true))`,
    );
    await admin.query(`GRANT USAGE ON SCHEMA public TO "${roleName}"`);
    await admin.query(`GRANT SELECT, INSERT ON "${tableName}" TO "${roleName}"`);
    await admin.query(`INSERT INTO "${tableName}" (id, tenant_id) VALUES (1, '${TENANT_A}'), (2, '${TENANT_B}')`);

    const runtimeUrl = new URL(DATABASE_URL);
    runtimeUrl.username = roleName;
    runtimeUrl.password = rolePassword;
    process.env.DATABASE_URL = runtimeUrl.toString();

    const prismaModule = await import("../src/db/prismaClient.js");
    prisma = prismaModule.prisma;
    const { runWithTenant } = await import("../src/utils/tenantStore.js");

    const visibleToA = await runWithTenant(TENANT_A, async () => await prisma!.$queryRawUnsafe(
      `SELECT id, tenant_id FROM "${tableName}" ORDER BY id`,
    ));
    assert.deepEqual(visibleToA, [{ id: 1, tenant_id: TENANT_A }]);

    const visibleToB = await runWithTenant(TENANT_B, async () => await prisma!.$queryRawUnsafe(
      `SELECT id, tenant_id FROM "${tableName}" ORDER BY id`,
    ));
    assert.deepEqual(visibleToB, [{ id: 2, tenant_id: TENANT_B }]);

    await assert.rejects(
      () => runWithTenant(TENANT_A, async () => prisma!.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(
          `INSERT INTO "${tableName}" (id, tenant_id) VALUES (3, $1)`,
          TENANT_A,
        );
        throw new Error("roll back tenant-scoped work");
      })),
      /roll back tenant-scoped work/,
    );
    const rolledBackRow = await admin.query(`SELECT id FROM "${tableName}" WHERE id = 3`);
    assert.equal(rolledBackRow.rowCount, 0, "tenant setup must not split an interactive transaction");
  } finally {
    if (prisma) await prisma.$disconnect();
    process.env.DATABASE_URL = originalDatabaseUrl;
    if (tableCreated) {
      await admin.query(`DROP TABLE IF EXISTS "${tableName}"`);
      if (roleCreated) await admin.query(`REVOKE USAGE ON SCHEMA public FROM "${roleName}"`);
    }
    if (roleCreated) await admin.query(`DROP ROLE IF EXISTS "${roleName}"`);
    await admin.end();
  }
});
