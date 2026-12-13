/**
 * Monitor Tool ownership perspectives (requirement 2026-12-13).
 *
 * Every Monitor endpoint accepts:
 *   ownership=network|hq|franchise   (default network)
 *   organizationId=<id>              (one HQ or franchise organization)
 * The filter is resolved once per request (resolveMonitorOwnership) and applied as a SQL
 * clause on the branch of every row (addOwnershipClause), together with the caller's
 * hierarchy scope, so it narrows what the user may already see and never widens it.
 *
 * Unclassified branches (ownership not yet confirmed by an administrator) are excluded
 * from HQ and franchise figures and appear as their own line in network figures.
 */
import type { createSqlWhereBuilder } from "../../utils/sqlBuilder.js";
import { getCurrentTenantId } from "../../utils/tenantStore.js";

export type MonitorPerspective = "network" | "hq" | "franchise";

export interface MonitorOwnershipFilter {
  perspective: MonitorPerspective;
  organizationId: number | null;
  organizationName: string | null;
  organizationType: "hq" | "franchise" | null;
}

type Get = (sql: string, params?: unknown[]) => Promise<Record<string, any> | null | undefined>;

const PERSPECTIVES = new Set<MonitorPerspective>(["network", "hq", "franchise"]);

export function readOwnershipFilter(res: any): MonitorOwnershipFilter {
  return res?.locals?.monitorOwnership || {
    perspective: "network",
    organizationId: null,
    organizationName: null,
    organizationType: null,
  };
}

/** Express middleware: validates ownership/organizationId and stores the filter on res.locals. */
export function createMonitorOwnershipMiddleware(deps: {
  get: Get;
  parseId: (value: unknown) => number | null;
  resolveHierarchyScope: (user: unknown) => Promise<any>;
}) {
  return async (req: any, res: any, next: any) => {
    try {
      const rawPerspective = String(req.query?.ownership || "network").trim().toLowerCase();
      const perspective = (rawPerspective === "all" ? "network" : rawPerspective) as MonitorPerspective;
      if (!PERSPECTIVES.has(perspective)) {
        res.status(400).json({ message: "Invalid ownership filter. Use network, hq or franchise." });
        return;
      }
      const rawOrganization = String(req.query?.organizationId || "").trim();
      let organizationId: number | null = null;
      let organizationName: string | null = null;
      let organizationType: "hq" | "franchise" | null = null;
      if (rawOrganization && rawOrganization.toLowerCase() !== "all") {
        organizationId = deps.parseId(rawOrganization);
        if (!organizationId) {
          res.status(400).json({ message: "Invalid organizationId filter." });
          return;
        }
        const organization = await deps.get(
          "SELECT id, name, org_type FROM organizations WHERE id = ? AND tenant_id = ?",
          [organizationId, getCurrentTenantId()],
        );
        if (!organization) {
          res.status(404).json({ message: "Organization not found." });
          return;
        }
        organizationType = organization.org_type === "hq" ? "hq" : "franchise";
        organizationName = String(organization.name || "");
        if (perspective !== "network" && perspective !== organizationType) {
          res.status(400).json({
            message: `Organization ${organizationName} is ${organizationType === "hq" ? "Head Office" : "a franchise"}; it cannot be combined with ownership=${perspective}.`,
          });
          return;
        }
        const scope = await deps.resolveHierarchyScope(req.user);
        if (scope?.organizationId && Number(scope.organizationId) !== organizationId) {
          res.status(403).json({ message: "Forbidden: organization is outside your scope." });
          return;
        }
      }
      res.locals.monitorOwnership = { perspective, organizationId, organizationName, organizationType } satisfies MonitorOwnershipFilter;
      next();
    } catch (error) {
      next(error);
    }
  };
}

/** Restricts `branchExpression` (a branch id column) to the requested ownership. */
export function addOwnershipClause(
  whereBuilder: ReturnType<typeof createSqlWhereBuilder>,
  branchExpression: string,
  res: any,
): void {
  const filter = readOwnershipFilter(res);
  const tenantId = getCurrentTenantId();
  if (filter.organizationId) {
    whereBuilder.addClause(
      `${branchExpression} IN (SELECT own_b.id FROM branches own_b WHERE own_b.organization_id = ? AND own_b.tenant_id = ?)`,
      [filter.organizationId, tenantId],
    );
    return;
  }
  if (filter.perspective === "hq" || filter.perspective === "franchise") {
    whereBuilder.addClause(
      `${branchExpression} IN (
        SELECT own_b.id FROM branches own_b
        INNER JOIN organizations own_o ON own_o.id = own_b.organization_id AND own_o.tenant_id = own_b.tenant_id
        WHERE own_o.org_type = ? AND own_b.tenant_id = ?
      )`,
      [filter.perspective, tenantId],
    );
  }
}

type Row = Record<string, any>;

function toNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

/**
 * Splits branch rows into HQ / franchise / unclassified and per-organization totals.
 * Because it only regroups the same rows, the parts always add up to the network total.
 */
export function buildOwnershipContributions(rows: Row[], metricKeys: string[]) {
  const empty = () => Object.fromEntries(metricKeys.map((key) => [key, 0])) as Record<string, number>;
  const add = (target: Record<string, number>, row: Row) => {
    metricKeys.forEach((key) => { target[key] = (target[key] || 0) + toNumber(row[key]); });
  };
  const network = empty();
  type Bucket = Record<string, number> & { branch_count: number };
  const byType: { hq: Bucket; franchise: Bucket; unclassified: Bucket } = {
    hq: { ...empty(), branch_count: 0 },
    franchise: { ...empty(), branch_count: 0 },
    unclassified: { ...empty(), branch_count: 0 },
  };
  const byOrganization = new Map<number, Row>();
  for (const row of rows) {
    const type: "hq" | "franchise" | "unclassified" = row.ownership_type === "hq" || row.ownership_type === "franchise"
      ? row.ownership_type
      : "unclassified";
    add(network, row);
    add(byType[type], row);
    byType[type].branch_count += 1;
    const organizationId = Number(row.organization_id || 0);
    if (organizationId > 0) {
      if (!byOrganization.has(organizationId)) {
        byOrganization.set(organizationId, {
          organization_id: organizationId,
          organization_name: row.organization_name || null,
          ownership_type: type,
          branch_count: 0,
          ...empty(),
        });
      }
      const entry = byOrganization.get(organizationId)!;
      entry.branch_count += 1;
      add(entry as Record<string, number>, row);
    }
  }
  // Rounds amounts only: names, types and counts pass through unchanged.
  const finish = (values: Record<string, unknown>) => Object.fromEntries(
    Object.entries(values).map(([key, value]) => [
      key,
      typeof value !== "number" || key.endsWith("_count") || key === "branch_count" || key === "organization_id" ? value : round2(value),
    ]),
  );
  return {
    network: finish(network),
    hq: finish(byType.hq),
    franchise: finish(byType.franchise),
    unclassified: finish(byType.unclassified),
    byOrganization: [...byOrganization.values()].map((entry) => finish(entry as Record<string, unknown>)),
  };
}
