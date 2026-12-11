import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import migration from "../src/migrations/20261209_0026_recovery_officer_assignment.js";

test("recovery officer migration preserves loans and backfills only same-tenant active owners", async () => {
  const db = new Database(":memory:");
  try {
    db.exec(`
      CREATE TABLE users (
        id INTEGER PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        role TEXT NOT NULL,
        is_active INTEGER NOT NULL,
        branch_id INTEGER
      );
      CREATE TABLE loans (
        id INTEGER PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        updated_at TEXT,
        officer_id INTEGER,
        branch_id INTEGER,
        status TEXT NOT NULL
      );
      INSERT INTO users (id, tenant_id, role, is_active, branch_id) VALUES (12, 'tenant-a', 'loan_officer', 1, 3);
      INSERT INTO loans (id, tenant_id, updated_at, officer_id, branch_id, status)
      VALUES (5, 'tenant-a', '2026-01-01T00:00:00Z', 12, 3, 'active');
      INSERT INTO loans (id, tenant_id, updated_at, officer_id, branch_id, status)
      VALUES (6, 'tenant-b', '2026-01-01T00:00:00Z', 12, 3, 'active');
    `);

    const run = async (sql: string, params?: unknown[]) => db.prepare(sql).run(...(params ?? []));
    await migration.up({ run });
    await migration.up({ run });

    const column = db.prepare("PRAGMA table_info(loans)").all().find((entry: any) => entry.name === "recovery_officer_id");
    assert.ok(column, "Expected recovery officer column");
    assert.deepEqual(
      db.prepare("SELECT id, tenant_id, recovery_officer_id FROM loans WHERE id = 5").get(),
      { id: 5, tenant_id: "tenant-a", recovery_officer_id: 12 },
    );
    assert.deepEqual(
      db.prepare("SELECT id, tenant_id, recovery_officer_id FROM loans WHERE id = 6").get(),
      { id: 6, tenant_id: "tenant-b", recovery_officer_id: null },
      "Cross-tenant loan officers must not be backfilled",
    );
    assert.ok(
      db.prepare("PRAGMA index_list(loans)").all().some((entry: any) => entry.name === "idx_loans_tenant_recovery_officer_id"),
    );
  } finally {
    db.close();
  }
});

test("PostgreSQL recovery assignment migration adds tenant-indexed nullable owner reference", async () => {
  const fs = await import("node:fs/promises");
  const migrationSql = await fs.readFile(
    new URL("../prisma/postgres/migrations/20261209000004_recovery_officer_assignment/migration.sql", import.meta.url),
    "utf8",
  );

  assert.match(migrationSql, /ADD COLUMN IF NOT EXISTS recovery_officer_id INTEGER/i);
  assert.match(migrationSql, /ON loans\(tenant_id, recovery_officer_id\)/i);
  assert.match(migrationSql, /FOREIGN KEY \(recovery_officer_id\) REFERENCES users\(id\)/i);
});
