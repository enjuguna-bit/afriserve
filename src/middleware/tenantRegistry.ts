import type { RequestHandler } from "express";
import { getCurrentTenantId } from "../utils/tenantStore.js";
import { DEFAULT_TENANT, sanitizeTenantId } from "./tenantContext.js";

type TenantRegistryGet = (
  sql: string,
  params?: unknown[],
) => Promise<Record<string, unknown> | null | undefined>;

function createTenantRegistryMiddleware(get: TenantRegistryGet): RequestHandler {
  return (req, res, next) => {
    const isLoginPath = req.path === "/auth/login" || req.path === "/v1/auth/login";
    const rawTenantHeader = req.headers["x-tenant-id"];
    const tenantHeader = typeof rawTenantHeader === "string" ? rawTenantHeader.trim() : "";
    if (req.method === "POST" && isLoginPath && (!tenantHeader || sanitizeTenantId(tenantHeader) === DEFAULT_TENANT)) {
      next();
      return;
    }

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
