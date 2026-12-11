import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import migration from "../src/migrations/20261209_0025_collection_action_types.js";

test("collection action type migration preserves history and allows distinct recovery actions", async () => {
  const db = new Database(":memory:");
  try {
    db.exec(`
      CREATE TABLE collection_actions (id INTEGER PRIMARY KEY, action_type TEXT NOT NULL, action_note TEXT);
      INSERT INTO collection_actions (id, action_type, action_note) VALUES (9, 'note', 'legacy note');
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
    `);

    const run = async (sql: string, params?: unknown[]) => db.prepare(sql).run(...(params ?? []));
    await migration.up({ run });
    await migration.up({ run });

    db.prepare("INSERT INTO collection_actions (id, action_type, action_note) VALUES (?, ?, ?)").run(10, "field_visit", "Visited borrower");
    db.prepare("INSERT INTO collection_actions (id, action_type, action_note) VALUES (?, ?, ?)").run(11, "demand_notice", "Notice served");

    assert.deepEqual(
      db.prepare("SELECT id, action_type, action_note FROM collection_actions ORDER BY id").all(),
      [
        { id: 9, action_type: "note", action_note: "legacy note" },
        { id: 10, action_type: "field_visit", action_note: "Visited borrower" },
        { id: 11, action_type: "demand_notice", action_note: "Notice served" },
      ],
    );
    assert.throws(
      () => db.prepare("INSERT INTO collection_actions (id, action_type) VALUES (12, 'invalid')").run(),
      /Invalid collection action type/,
    );
  } finally {
    db.close();
  }
});

test("PostgreSQL constrains new collection action types without rewriting historical rows", async () => {
  const fs = await import("node:fs/promises");
  const migrationSql = await fs.readFile(
    new URL("../prisma/postgres/migrations/20261209000003_collection_action_types/migration.sql", import.meta.url),
    "utf8",
  );

  assert.match(migrationSql, /CHECK \(action_type IN \('contact_attempt', 'field_visit', 'demand_notice'/i);
  assert.match(migrationSql, /NOT VALID/i);
});
