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

// The app connects as a role that is neither superuser nor BYPASSRLS; CI's
// DATABASE_URL is the postgres superuser, which RLS never applies to. Run the
// checks as a temporary restricted role, with app.tenant_id set per session.
async function withRestrictedClient(
  work: (client: import("pg").Client) => Promise<void>,
): Promise<void> {
  const pg = await import("pg");
  const crypto = await import("node:crypto");
  const admin = new pg.Client({ connectionString: DATABASE_URL });
  const roleName = `${RUN_ID}_${crypto.randomBytes(3).toString("hex")}_app`;
  const rolePassword = crypto.randomBytes(24).toString("hex");
  let roleCreated = false;
  await admin.connect();
  try {
    await admin.query(`CREATE ROLE "${roleName}" LOGIN PASSWORD '${rolePassword}' NOSUPERUSER NOBYPASSRLS`);
    roleCreated = true;
    await admin.query(`GRANT USAGE ON SCHEMA public TO "${roleName}"`);
    await admin.query(`GRANT SELECT, INSERT, DELETE ON clients TO "${roleName}"`);
    await admin.query(`GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO "${roleName}"`);

    const url = new URL(DATABASE_URL);
    url.username = roleName;
    url.password = rolePassword;
    const client = new pg.Client({ connectionString: url.toString() });
    await client.connect();
    try {
      await work(client);
    } finally {
      await client.end();
    }
  } finally {
    // Remove any rows left by a failed run, then the role (superuser bypasses RLS here).
    await admin.query("DELETE FROM clients WHERE tenant_id IN ($1, $2)", [TENANT_A, TENANT_B]);
    if (roleCreated) {
      await admin.query(`REVOKE ALL ON clients FROM "${roleName}"`);
      await admin.query(`REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM "${roleName}"`);
      await admin.query(`REVOKE USAGE ON SCHEMA public FROM "${roleName}"`);
      await admin.query(`DROP ROLE IF EXISTS "${roleName}"`);
    }
    await admin.end();
  }
}

const setTenant = (client: import("pg").Client, tenantId: string) =>
  client.query("SELECT set_config('app.tenant_id', $1, false)", [tenantId]);

test("Postgres RLS — tenant isolation: each tenant sees only their own rows", { skip: !IS_POSTGRES }, async () => {
  await withRestrictedClient(async (client) => {
    await setTenant(client, TENANT_A);
    const insertA = await client.query<{ id: number }>(
      `INSERT INTO clients (tenant_id, full_name, created_at, updated_at)
         VALUES ($1, $2, NOW(), NOW()) RETURNING id`,
      [TENANT_A, `RLS Test Client A (${RUN_ID})`],
    );
    const clientIdA = insertA.rows[0].id;

    await setTenant(client, TENANT_B);
    const insertB = await client.query<{ id: number }>(
      `INSERT INTO clients (tenant_id, full_name, created_at, updated_at)
         VALUES ($1, $2, NOW(), NOW()) RETURNING id`,
      [TENANT_B, `RLS Test Client B (${RUN_ID})`],
    );
    const clientIdB = insertB.rows[0].id;
    assert.notEqual(clientIdA, clientIdB, "Each tenant should get a distinct row");

    const ids = [clientIdA, clientIdB];
    await setTenant(client, TENANT_A);
    const visibleToA = await client.query<{ id: number }>("SELECT id FROM clients WHERE id = ANY($1::int[])", [ids]);
    assert.deepEqual(visibleToA.rows.map((row) => row.id), [clientIdA], "Tenant A should see only its own row");

    await setTenant(client, TENANT_B);
    const visibleToB = await client.query<{ id: number }>("SELECT id FROM clients WHERE id = ANY($1::int[])", [ids]);
    assert.deepEqual(visibleToB.rows.map((row) => row.id), [clientIdB], "Tenant B should see only its own row");

    // No tenant set: current_setting('app.tenant_id', true) is NULL or '' and
    // matches no row.
    await client.query("RESET app.tenant_id");
    const visibleToNone = await client.query("SELECT id FROM clients WHERE id = ANY($1::int[])", [ids]);
    assert.equal(visibleToNone.rowCount, 0, "A session with no tenant_id set should see 0 rows via RLS");

    // Deletes respect the boundary too: tenant A cannot remove tenant B's row.
    await setTenant(client, TENANT_A);
    const crossDelete = await client.query("DELETE FROM clients WHERE id = $1", [clientIdB]);
    assert.equal(crossDelete.rowCount, 0, "Tenant A must not delete tenant B's row");
  });
});

test("Postgres RLS — cross-tenant write guard: cannot insert row for wrong tenant", { skip: !IS_POSTGRES }, async () => {
  await withRestrictedClient(async (client) => {
    // Session is TENANT_A; inserting a TENANT_B row must fail the policy's WITH CHECK.
    await setTenant(client, TENANT_A);
    await assert.rejects(
      () => client.query(
        `INSERT INTO clients (tenant_id, full_name, created_at, updated_at)
           VALUES ($1, 'Cross-tenant write attempt', NOW(), NOW())`,
        [TENANT_B],
      ),
      /row-level security/,
      "Writing a row for a different tenant_id than the session variable should be rejected by RLS",
    );
  });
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
