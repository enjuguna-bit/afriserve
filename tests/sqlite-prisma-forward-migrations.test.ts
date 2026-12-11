import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import Database from "better-sqlite3";

const migrationFiles = [
  "20261209000001_product_security_policy",
  "20261209000002_collection_promise_amount",
  "20261209000003_collection_action_types",
  "20261209000004_recovery_officer_assignment",
];

test("SQLite Prisma forward migrations preserve legacy rows and enforce recovery metadata", async () => {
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
      CREATE TABLE loan_products (id INTEGER PRIMARY KEY, name TEXT NOT NULL);
      CREATE TABLE loans (
        id INTEGER PRIMARY KEY,
        tenant_id TEXT NOT NULL,
        officer_id INTEGER,
        branch_id INTEGER,
        status TEXT NOT NULL
      );
      CREATE TABLE collection_actions (id INTEGER PRIMARY KEY, action_type TEXT NOT NULL, action_note TEXT);
      CREATE TRIGGER trg_collection_action_type_insert
      BEFORE INSERT ON collection_actions
      FOR EACH ROW
      WHEN NEW.action_type NOT IN ('contact_attempt', 'promise_to_pay', 'note', 'status_change')
      BEGIN SELECT RAISE(ABORT, 'Invalid collection action type'); END;
      CREATE TRIGGER trg_collection_action_type_update
      BEFORE UPDATE OF action_type ON collection_actions
      FOR EACH ROW
      WHEN NEW.action_type NOT IN ('contact_attempt', 'promise_to_pay', 'note', 'status_change')
      BEGIN SELECT RAISE(ABORT, 'Invalid collection action type'); END;

      INSERT INTO users (id, tenant_id, role, is_active, branch_id) VALUES (12, 'tenant-a', 'loan_officer', 1, 3);
      INSERT INTO users (id, tenant_id, role, is_active, branch_id) VALUES (13, 'tenant-b', 'loan_officer', 1, 3);
      INSERT INTO loan_products (id, name) VALUES (7, 'Legacy product');
      INSERT INTO loans (id, tenant_id, officer_id, branch_id, status) VALUES (5, 'tenant-a', 12, 3, 'active');
      INSERT INTO loans (id, tenant_id, officer_id, branch_id, status) VALUES (6, 'tenant-a', 13, 3, 'active');
      INSERT INTO collection_actions (id, action_type, action_note) VALUES (9, 'promise_to_pay', 'legacy promise');
    `);

    for (const migrationName of migrationFiles) {
      const sql = await readFile(
        new URL(`../prisma/migrations/${migrationName}/migration.sql`, import.meta.url),
        "utf8",
      );
      db.exec(sql);
    }

    assert.deepEqual(
      db.prepare("SELECT id, minimum_guarantors, minimum_collaterals FROM loan_products WHERE id = 7").get(),
      { id: 7, minimum_guarantors: 1, minimum_collaterals: 2 },
    );
    assert.deepEqual(
      db.prepare("SELECT id, tenant_id, required_guarantors_snapshot, required_collaterals_snapshot, recovery_officer_id FROM loans WHERE id = 5").get(),
      { id: 5, tenant_id: "tenant-a", required_guarantors_snapshot: 1, required_collaterals_snapshot: 2, recovery_officer_id: 12 },
    );
    assert.equal(
      (db.prepare("SELECT recovery_officer_id FROM loans WHERE id = 6").get() as { recovery_officer_id: number | null }).recovery_officer_id,
      null,
      "A loan must not inherit an officer from another tenant",
    );
    assert.deepEqual(
      db.prepare("SELECT id, action_type, action_note, promise_amount FROM collection_actions WHERE id = 9").get(),
      { id: 9, action_type: "promise_to_pay", action_note: "legacy promise", promise_amount: null },
    );

    db.prepare("INSERT INTO collection_actions (id, action_type) VALUES (10, 'field_visit')").run();
    db.prepare("INSERT INTO collection_actions (id, action_type) VALUES (11, 'demand_notice')").run();
    assert.throws(
      () => db.prepare("INSERT INTO collection_actions (id, action_type) VALUES (12, 'unknown')").run(),
      /Invalid collection action type/,
    );
  } finally {
    db.close();
  }
});
