export default {
  id: "20261211_0027_tenant_roles",
  async up({ run }: any) {
    await run(`
      CREATE TABLE IF NOT EXISTS tenant_roles (
        tenant_id TEXT NOT NULL,
        role TEXT NOT NULL,
        label TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        base_role TEXT NOT NULL,
        branch_assignment TEXT NOT NULL DEFAULT 'prohibited',
        scope_priority INTEGER NOT NULL DEFAULT 3,
        is_system INTEGER NOT NULL DEFAULT 0,
        is_protected INTEGER NOT NULL DEFAULT 0,
        is_active INTEGER NOT NULL DEFAULT 1,
        created_by_user_id INTEGER,
        updated_by_user_id INTEGER,
        created_at TIMESTAMPTZ NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL,
        PRIMARY KEY (tenant_id, role),
        FOREIGN KEY (created_by_user_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE,
        FOREIGN KEY (updated_by_user_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE
      )
    `);
    await run("CREATE INDEX IF NOT EXISTS idx_tenant_roles_active ON tenant_roles(tenant_id, is_active, role)");
    await run(`
      CREATE TABLE IF NOT EXISTS tenant_role_permissions (
        tenant_id TEXT NOT NULL,
        role TEXT NOT NULL,
        permission_id TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_by_user_id INTEGER,
        PRIMARY KEY (tenant_id, role, permission_id),
        FOREIGN KEY (tenant_id, role) REFERENCES tenant_roles(tenant_id, role) ON DELETE CASCADE ON UPDATE CASCADE,
        FOREIGN KEY (permission_id) REFERENCES permissions(permission_id) ON DELETE CASCADE ON UPDATE CASCADE,
        FOREIGN KEY (updated_by_user_id) REFERENCES users(id) ON DELETE SET NULL ON UPDATE CASCADE
      )
    `);
    await run("CREATE INDEX IF NOT EXISTS idx_tenant_role_permissions_lookup ON tenant_role_permissions(tenant_id, role)");
  },
  async down() {
    // Forward-only runtime migration.
  },
};
