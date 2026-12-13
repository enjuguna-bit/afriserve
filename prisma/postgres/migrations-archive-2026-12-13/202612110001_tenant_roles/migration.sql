-- Tenant-specific role metadata and effective permissions.
CREATE TABLE IF NOT EXISTS "tenant_roles" (
  "tenant_id" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  "label" TEXT NOT NULL,
  "description" TEXT NOT NULL DEFAULT '',
  "base_role" TEXT NOT NULL,
  "branch_assignment" TEXT NOT NULL DEFAULT 'prohibited',
  "scope_priority" INTEGER NOT NULL DEFAULT 3,
  "is_system" INTEGER NOT NULL DEFAULT 0,
  "is_protected" INTEGER NOT NULL DEFAULT 0,
  "is_active" INTEGER NOT NULL DEFAULT 1,
  "created_by_user_id" INTEGER,
  "updated_by_user_id" INTEGER,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT NOW(),
  "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT NOW(),
  CONSTRAINT "tenant_roles_pkey" PRIMARY KEY ("tenant_id", "role"),
  CONSTRAINT "tenant_roles_created_by_user_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE,
  CONSTRAINT "tenant_roles_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "idx_tenant_roles_active" ON "tenant_roles"("tenant_id", "is_active", "role");

CREATE TABLE IF NOT EXISTS "tenant_role_permissions" (
  "tenant_id" TEXT NOT NULL,
  "role" TEXT NOT NULL,
  "permission_id" TEXT NOT NULL,
  "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT NOW(),
  "updated_by_user_id" INTEGER,
  CONSTRAINT "tenant_role_permissions_pkey" PRIMARY KEY ("tenant_id", "role", "permission_id"),
  CONSTRAINT "tenant_role_permissions_tenant_id_role_fkey" FOREIGN KEY ("tenant_id", "role") REFERENCES "tenant_roles"("tenant_id", "role") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "tenant_role_permissions_permission_id_fkey" FOREIGN KEY ("permission_id") REFERENCES "permissions"("permission_id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "tenant_role_permissions_updated_by_user_id_fkey" FOREIGN KEY ("updated_by_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "idx_tenant_role_permissions_lookup" ON "tenant_role_permissions"("tenant_id", "role");

ALTER TABLE "tenant_roles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_roles" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation" ON "tenant_roles";
CREATE POLICY "tenant_isolation" ON "tenant_roles"
  USING ("tenant_id" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true));

ALTER TABLE "tenant_role_permissions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "tenant_role_permissions" FORCE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "tenant_isolation" ON "tenant_role_permissions";
CREATE POLICY "tenant_isolation" ON "tenant_role_permissions"
  USING ("tenant_id" = current_setting('app.tenant_id', true))
  WITH CHECK ("tenant_id" = current_setting('app.tenant_id', true));
