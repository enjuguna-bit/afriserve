import type { RequestHandler } from "express";
import { getCurrentTenantId } from "../utils/tenantStore.js";

type TenantRegistryGet = (
  sql: string,
  params?: unknown[],
) => Promise<Record<string, unknown> | null | undefined>;

function createTenantRegistryMiddleware(get: TenantRegistryGet): RequestHandler {
  return (_req, res, next) => {
    const tenantId = getCurrentTenantId();

    void get("SELECT status FROM tenants WHERE id = ? LIMIT 1", [tenantId])
      .then((tenant) => {
        if (!tenant) {
          res.status(403).json({ message: "Tenant is not registered." });
          return;
        }

        if (String(tenant.status || "").trim().toLowerCase() !== "active") {
          res.status(403).json({ message: "Tenant is not active." });
          return;
        }

        next();
      })
      .catch(next);
  };
}

export { createTenantRegistryMiddleware };
