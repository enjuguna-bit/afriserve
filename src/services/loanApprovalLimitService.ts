/**
 * Loan approval limits (business decisions, user 2026-12-12).
 *
 *   - Investors and admins approve loans of any amount; they are never limited,
 *     even if server configuration lists them.
 *   - Admins, area managers and investors can set one tenant-wide maximum principal
 *     that branch managers (operations_manager) may approve. Stored per tenant.
 *   - LOAN_APPROVAL_LIMITS_JSON stays as the server-level fallback for branch
 *     managers when the tenant has not set a limit.
 */
import { prisma } from "../db/prismaClient.js";
import { DomainValidationError } from "../domain/errors.js";
import { getLoanApprovalLimits, resolveLoanApprovalLimit } from "../utils/env.js";

const UNLIMITED_ROLES = ["admin", "investor"] as const;
const BRANCH_MANAGER_ROLE = "operations_manager";
const BRANCH_MANAGER_ALIASES = ["operations_manager", "branch_manager"];
const MAX_CONFIGURABLE_LIMIT = 1_000_000_000_000;

type AuditWriter = (payload: {
  userId?: number | null;
  action: string;
  targetType?: string | null;
  targetId?: number | null;
  details?: string | null;
  ipAddress?: string | null;
}) => Promise<void> | void;

async function readTenantBranchManagerLimit() {
  const row = await prisma.tenant_loan_approval_limits.findFirst({ where: { role: BRANCH_MANAGER_ROLE } });
  return row
    ? { maxPrincipal: Number(row.max_principal), updatedAt: row.updated_at, updatedByUserId: row.updated_by_user_id }
    : null;
}

/** Maximum principal the given roles may approve in the current tenant, or null when unlimited. */
async function getEffectiveLoanApprovalLimit(roles: unknown[]): Promise<number | null> {
  const limits = new Map(getLoanApprovalLimits());
  for (const role of UNLIMITED_ROLES) limits.delete(role);
  const tenantLimit = await readTenantBranchManagerLimit();
  if (tenantLimit) {
    for (const alias of BRANCH_MANAGER_ALIASES) limits.set(alias, tenantLimit.maxPrincipal);
  }
  return resolveLoanApprovalLimit(roles, limits);
}

async function getLoanApprovalLimitSettings() {
  const tenantLimit = await readTenantBranchManagerLimit();
  const serverLimits = getLoanApprovalLimits();
  const serverBranchManagerLimit = BRANCH_MANAGER_ALIASES
    .map((alias) => serverLimits.get(alias))
    .find((value) => value !== undefined) ?? null;
  return {
    branchManagerMaxPrincipal: tenantLimit?.maxPrincipal ?? serverBranchManagerLimit,
    source: tenantLimit ? "tenant" : (serverBranchManagerLimit !== null ? "server_config" : "none"),
    updatedAt: tenantLimit?.updatedAt ?? null,
    updatedByUserId: tenantLimit?.updatedByUserId ?? null,
    unlimitedRoles: [...UNLIMITED_ROLES],
  };
}

async function setBranchManagerApprovalLimit({
  maxPrincipal,
  userId,
  ipAddress,
  writeAuditLog,
}: {
  maxPrincipal: unknown;
  userId: number;
  ipAddress?: string | null;
  writeAuditLog: AuditWriter;
}) {
  const previous = await readTenantBranchManagerLimit();
  const now = new Date().toISOString();
  if (maxPrincipal === null) {
    await prisma.tenant_loan_approval_limits.deleteMany({ where: { role: BRANCH_MANAGER_ROLE } });
  } else {
    const amount = Number(maxPrincipal);
    if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_CONFIGURABLE_LIMIT) {
      throw new DomainValidationError("maxPrincipal must be a positive amount, or null to remove the limit");
    }
    const rounded = Math.round(amount * 100) / 100;
    const updated = await prisma.tenant_loan_approval_limits.updateMany({
      where: { role: BRANCH_MANAGER_ROLE },
      data: { max_principal: rounded, updated_by_user_id: userId, updated_at: now },
    });
    if (Number(updated.count || 0) === 0) {
      await prisma.tenant_loan_approval_limits.create({
        data: { role: BRANCH_MANAGER_ROLE, max_principal: rounded, updated_by_user_id: userId, updated_at: now } as any,
      });
    }
  }
  await writeAuditLog({
    userId,
    action: "loan.approval_limit.updated",
    targetType: "loan_approval_limit",
    details: JSON.stringify({
      role: BRANCH_MANAGER_ROLE,
      previous: previous?.maxPrincipal ?? null,
      next: maxPrincipal === null ? null : Math.round(Number(maxPrincipal) * 100) / 100,
    }),
    ipAddress: ipAddress || null,
  });
  return getLoanApprovalLimitSettings();
}

export {
  getEffectiveLoanApprovalLimit,
  getLoanApprovalLimitSettings,
  setBranchManagerApprovalLimit,
};
