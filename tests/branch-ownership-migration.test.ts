/**
 * Migration 0032 (HQ / franchise ownership) on a database that already has branches,
 * users and loans: nothing is classified by guesswork, nothing is deleted, the HQ
 * organization exists once per tenant, the migration is re-runnable, and rollback
 * refuses once ownership has been assigned.
 */
import test from "node:test";
import assert from "node:assert/strict";
import Database from "better-sqlite3";
import migration from "../src/migrations/20261213_0032_branch_ownership_organizations.js";

test("ownership migration keeps existing branches unclassified and is safe to re-run", async () => {
  const db = new Database(":memory:");
  try {
    db.exec(`
      CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT);
      INSERT INTO tenants (id, name) VALUES ('default', 'Default'), ('acme', 'Acme');
      CREATE TABLE branches (id INTEGER PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL, updated_at TEXT);
      INSERT INTO branches (id, tenant_id, name) VALUES (1, 'default', 'Molo'), (2, 'default', 'Nakuru'), (3, 'acme', 'Eldoret');
      CREATE TABLE users (id INTEGER PRIMARY KEY, tenant_id TEXT NOT NULL, role TEXT NOT NULL);
      INSERT INTO users (id, tenant_id, role) VALUES (1, 'default', 'investor'), (2, 'default', 'admin');
      CREATE TABLE loans (id INTEGER PRIMARY KEY, branch_id INTEGER, principal REAL);
      INSERT INTO loans (id, branch_id, principal) VALUES (10, 1, 5000), (11, 2, 7000);
    `);
    const run = async (sql: string, params?: unknown[]) => db.prepare(sql).run(...(params ?? []));
    const all = async (sql: string, params?: unknown[]) => db.prepare(sql).all(...(params ?? [])) as Array<Record<string, unknown>>;
    const get = async (sql: string, params?: unknown[]) => db.prepare(sql).get(...(params ?? [])) as Record<string, unknown> | undefined;

    await migration.up({ run, all, get });
    await migration.up({ run, all, get });

    const organizations = db.prepare("SELECT tenant_id, org_type, code FROM organizations ORDER BY tenant_id").all();
    assert.deepEqual(organizations, [
      { tenant_id: "acme", org_type: "hq", code: "HQ" },
      { tenant_id: "default", org_type: "hq", code: "HQ" },
    ], "one HQ organization per tenant, created once");

    const branches = db.prepare("SELECT id, name, organization_id FROM branches ORDER BY id").all();
    assert.deepEqual(branches, [
      { id: 1, name: "Molo", organization_id: null },
      { id: 2, name: "Nakuru", organization_id: null },
      { id: 3, name: "Eldoret", organization_id: null },
    ], "existing branches stay unclassified for review");
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM loans").get() as { n: number }).n, 2, "loans untouched");
    assert.equal((db.prepare("SELECT COUNT(*) AS n FROM users WHERE organization_id IS NOT NULL").get() as { n: number }).n, 0);

    assert.throws(
      () => db.prepare("INSERT INTO organizations (tenant_id, org_type, name, code, created_at, updated_at) VALUES ('default', 'hq', 'HQ 2', 'HQ2', 'x', 'x')").run(),
      /UNIQUE/,
      "a second HQ organization in the same tenant is refused",
    );
    assert.throws(
      () => db.prepare("INSERT INTO organizations (tenant_id, org_type, name, code, created_at, updated_at) VALUES ('default', 'other', 'X', 'X1', 'x', 'x')").run(),
      /CHECK/,
      "only hq and franchise are valid organization types",
    );

    // Rollback refuses once ownership is a business record.
    db.prepare("UPDATE branches SET organization_id = (SELECT id FROM organizations WHERE tenant_id = 'default') WHERE id = 1").run();
    await assert.rejects(() => migration.down({ run, all, get }), /Refusing to roll back 0032/);
  } finally {
    db.close();
  }
});
