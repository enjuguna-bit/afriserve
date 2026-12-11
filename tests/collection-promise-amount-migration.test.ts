import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import migration from "../src/migrations/20261209_0024_collection_promise_amount.js";

test("collection promise amount migration preserves existing actions and is idempotent", async () => {
  const db = new Database(":memory:");
  try {
    db.exec(`
      CREATE TABLE collection_actions (id INTEGER PRIMARY KEY, action_type TEXT NOT NULL, action_note TEXT);
      INSERT INTO collection_actions (id, action_type, action_note) VALUES (9, 'promise_to_pay', 'legacy promise');
    `);

    const run = async (sql: string, params?: unknown[]) => db.prepare(sql).run(...(params ?? []));
    await migration.up({ run });
    await migration.up({ run });

    assert.deepEqual(
      db.prepare("SELECT id, action_type, action_note, promise_amount FROM collection_actions WHERE id = 9").get(),
      { id: 9, action_type: "promise_to_pay", action_note: "legacy promise", promise_amount: null },
    );
  } finally {
    db.close();
  }
});

test("PostgreSQL collection promise migration adds an optional decimal amount", async () => {
  const fs = await import("node:fs/promises");
  const migrationSql = await fs.readFile(
    new URL("../prisma/postgres/migrations/20261209000002_collection_promise_amount/migration.sql", import.meta.url),
    "utf8",
  );

  assert.match(migrationSql, /ADD COLUMN IF NOT EXISTS promise_amount DECIMAL\(14, 2\)/i);
});
