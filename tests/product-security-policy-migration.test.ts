import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import migration from "../src/migrations/20261209_0023_product_security_policy.js";

test("product security policy migration preserves rows and applies legacy defaults idempotently", async () => {
  const db = new Database(":memory:");
  try {
    db.exec(`
      CREATE TABLE loan_products (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE loans (id INTEGER PRIMARY KEY, product_id INTEGER NOT NULL);
      INSERT INTO loan_products (id, name) VALUES (7, 'Existing product');
      INSERT INTO loans (id, product_id) VALUES (11, 7);
    `);

    const run = async (sql: string, params?: unknown[]) => db.prepare(sql).run(...(params ?? []));
    await migration.up({ run });
    await migration.up({ run });

    assert.deepEqual(
      db.prepare("SELECT id, name, minimum_guarantors, minimum_collaterals FROM loan_products WHERE id = 7").get(),
      { id: 7, name: "Existing product", minimum_guarantors: 1, minimum_collaterals: 2 },
    );
    assert.deepEqual(
      db.prepare("SELECT id, product_id, required_guarantors_snapshot, required_collaterals_snapshot FROM loans WHERE id = 11").get(),
      { id: 11, product_id: 7, required_guarantors_snapshot: 1, required_collaterals_snapshot: 2 },
    );

    db.exec(`
      INSERT INTO loan_products (id, name) VALUES (8, 'New product');
      INSERT INTO loans (id, product_id) VALUES (12, 8);
    `);
    assert.deepEqual(
      db.prepare("SELECT minimum_guarantors, minimum_collaterals FROM loan_products WHERE id = 8").get(),
      { minimum_guarantors: 1, minimum_collaterals: 2 },
    );
    assert.deepEqual(
      db.prepare("SELECT required_guarantors_snapshot, required_collaterals_snapshot FROM loans WHERE id = 12").get(),
      { required_guarantors_snapshot: 1, required_collaterals_snapshot: 2 },
    );
  } finally {
    db.close();
  }
});

test("PostgreSQL product security migration adds all four backward-compatible defaults", async () => {
  const fs = await import("node:fs/promises");
  const migrationSql = await fs.readFile(
    new URL("../prisma/postgres/migrations/20261209000001_product_security_policy/migration.sql", import.meta.url),
    "utf8",
  );

  for (const [column, defaultValue] of [
    ["minimum_guarantors", 1],
    ["minimum_collaterals", 2],
    ["required_guarantors_snapshot", 1],
    ["required_collaterals_snapshot", 2],
  ] as const) {
    assert.match(migrationSql, new RegExp(`ADD COLUMN IF NOT EXISTS \\"?${column}\\"? INTEGER NOT NULL DEFAULT ${defaultValue}`));
  }
});
