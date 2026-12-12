import { getDefaultTenantId } from "../utils/env.js";
import { getCurrentTenantId, runWithTenant } from "../utils/tenantStore.js";
import { getUserRolesForUser, resolveAssignedRoles } from "./userRoleService.js";

type DbGet = (sql: string, params?: unknown[]) => Promise<Record<string, any> | null | undefined>;
type DbAll = (sql: string, params?: unknown[]) => Promise<Array<Record<string, any>>>;

type TenantAuthLookupResult<T extends Record<string, any>> = {
  user: T | null;
  roles: string[];
  lookupTenantId: string;
  privilegedTenantFallback: boolean;
};

const PRIVILEGED_TENANT_FALLBACK_ROLES = new Set(["admin", "it"]);

async function resolveUserRolesForLookup<T extends Record<string, any>>({
  get,
  all,
  user,
  tenantId,
}: {
  get: DbGet;
  all: DbAll;
  user: T;
  tenantId: string;
}): Promise<string[]> {
  const userId = Number(user.id || 0);
  if (!Number.isInteger(userId) || userId <= 0) {
    return [];
  }

  const assignedRoles = await getUserRolesForUser({
    all,
    get,
    userId,
    primaryRole: user.role,
    tenantId,
  });

  return resolveAssignedRoles({
    role: user.role,
    roles: assignedRoles,
    fallbackRole: user.role,
  });
}

async function loadUserWithPrivilegedTenantFallback<T extends Record<string, any>>({
  get,
  all,
  lookupByTenant,
}: {
  get: DbGet;
  all: DbAll;
  lookupByTenant: (tenantId: string) => Promise<T | null | undefined>;
}): Promise<TenantAuthLookupResult<T>> {
  const activeTenantId = getCurrentTenantId();
  const defaultTenantId = getDefaultTenantId();

  const activeTenantUser = await lookupByTenant(activeTenantId) || null;
  if (activeTenantUser) {
    return {
      user: activeTenantUser,
      roles: await resolveUserRolesForLookup({ get, all, user: activeTenantUser, tenantId: activeTenantId }),
      lookupTenantId: activeTenantId,
      privilegedTenantFallback: false,
    };
  }

  if (activeTenantId === defaultTenantId) {
    return {
      user: null,
      roles: [],
      lookupTenantId: activeTenantId,
      privilegedTenantFallback: false,
    };
  }

  const defaultTenantUser = await lookupByTenant(defaultTenantId) || null;
  if (!defaultTenantUser) {
    return {
      user: null,
      roles: [],
      lookupTenantId: activeTenantId,
      privilegedTenantFallback: false,
    };
  }

  const roles = await resolveUserRolesForLookup({ get, all, user: defaultTenantUser, tenantId: defaultTenantId });
  const isPrivilegedFallback = roles.some((role) => PRIVILEGED_TENANT_FALLBACK_ROLES.has(role));

  if (!isPrivilegedFallback) {
    return {
      user: null,
      roles: [],
      lookupTenantId: activeTenantId,
      privilegedTenantFallback: false,
    };
  }

  return {
    user: defaultTenantUser,
    roles,
    lookupTenantId: defaultTenantId,
    privilegedTenantFallback: true,
  };
}

async function loadUserForLogin<T extends Record<string, any>>({
  get,
  all,
  lookupByTenant,
  lookupAcrossActiveTenants,
  discoverAcrossActiveTenants = true,
}: {
  get: DbGet;
  all: DbAll;
  lookupByTenant: (tenantId: string) => Promise<T | null | undefined>;
  lookupAcrossActiveTenants: () => Promise<T[]>;
  discoverAcrossActiveTenants?: boolean;
}): Promise<TenantAuthLookupResult<T>> {
  const activeTenantId = getCurrentTenantId();
  const defaultTenantId = getDefaultTenantId();

  if (discoverAcrossActiveTenants) {
    const activeTenantUsers = await lookupAcrossActiveTenants();
    const discoveredUser = activeTenantUsers[0];
    if (activeTenantUsers.length !== 1 || !discoveredUser) {
      return {
        user: null,
        roles: [],
        lookupTenantId: activeTenantId,
        privilegedTenantFallback: false,
      };
    }

    const discoveredTenantId = String(discoveredUser.tenant_id || "").trim();
    if (!discoveredTenantId) {
      return {
        user: null,
        roles: [],
        lookupTenantId: activeTenantId,
        privilegedTenantFallback: false,
      };
    }

    return {
      user: discoveredUser,
      roles: await runWithTenant(discoveredTenantId, () => resolveUserRolesForLookup({
        get,
        all,
        user: discoveredUser,
        tenantId: discoveredTenantId,
      })),
      lookupTenantId: discoveredTenantId,
      privilegedTenantFallback: false,
    };
  }

  const activeTenantUser = await runWithTenant(activeTenantId, () => lookupByTenant(activeTenantId)) || null;
  if (activeTenantUser) {
    return {
      user: activeTenantUser,
      roles: await runWithTenant(activeTenantId, () => resolveUserRolesForLookup({
        get,
        all,
        user: activeTenantUser,
        tenantId: activeTenantId,
      })),
      lookupTenantId: activeTenantId,
      privilegedTenantFallback: false,
    };
  }

  if (activeTenantId !== defaultTenantId) {
    const defaultTenantUser = await runWithTenant(defaultTenantId, () => lookupByTenant(defaultTenantId)) || null;
    if (defaultTenantUser) {
      const roles = await runWithTenant(defaultTenantId, () => resolveUserRolesForLookup({
        get,
        all,
        user: defaultTenantUser,
        tenantId: defaultTenantId,
      }));
      if (roles.some((role) => PRIVILEGED_TENANT_FALLBACK_ROLES.has(role))) {
        return {
          user: defaultTenantUser,
          roles,
          lookupTenantId: defaultTenantId,
          privilegedTenantFallback: true,
        };
      }
    }
  }

  return {
    user: null,
    roles: [],
    lookupTenantId: activeTenantId,
    privilegedTenantFallback: false,
  };
}

export {
  loadUserForLogin,
  loadUserWithPrivilegedTenantFallback,
};

export type {
  TenantAuthLookupResult,
};
