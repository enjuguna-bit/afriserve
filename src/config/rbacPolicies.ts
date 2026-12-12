import type { PermissionCode } from "../services/permissionService.js";
import type { RoleId } from "../types/roles.js";

type RbacPolicyDefinition = {
  description: string;
  roles: RoleId[];
  permissions: PermissionCode[];
  capabilities?: string[];
  constraints?: string[];
};

const RBAC_POLICIES = {
  "clients.read": {
    description: "View clients and client history",
    // Role audit 2026-12-12: cashiers open client records to take payments (they
    // already hold client.view). IT is listed because the role catalog gives it
    // clients:view, but IT holds no client.view permission, so it is still refused
    // (outstanding decision, see the audit report).
    roles: ["admin", "ceo", "finance", "operations_manager", "it", "area_manager", "loan_officer", "cashier"],
    permissions: ["client.view"],
    capabilities: ["clients:view"],
  },
  "clients.create": {
    description: "Register a new client",
    roles: ["admin", "loan_officer"],
    permissions: ["client.create"],
    capabilities: ["clients:create"],
  },
  "clients.update": {
    description: "Directly update active client profile fields",
    roles: ["admin", "loan_officer"],
    permissions: ["client.update"],
    capabilities: ["clients:update"],
  },
  "clients.kyc.manage": {
    description: "Update client KYC status",
    roles: ["admin", "loan_officer"],
    permissions: ["client.kyc.update"],
    capabilities: ["clients:kyc:manage"],
  },
  "clients.assignment.manage": {
    description: "Reassign clients between officers / reallocate portfolios",
    roles: ["admin", "operations_manager", "area_manager"],
    permissions: ["client.assign"],
    capabilities: ["clients:assign"],
  },
  "clients.profile_refresh.request": {
    description: "Create and assign client profile refresh drafts",
    roles: ["admin", "operations_manager", "loan_officer"],
    permissions: ["client.profile_refresh.request"],
    capabilities: ["clients:profile-refresh:request"],
  },
  "clients.profile_refresh.update": {
    description: "Update assigned client profile refresh drafts",
    roles: ["admin", "loan_officer"],
    permissions: ["client.profile_refresh.update"],
    capabilities: ["clients:profile-refresh:update"],
  },
  "clients.profile_refresh.review": {
    description: "Review and approve client profile refresh drafts",
    roles: ["admin", "operations_manager"],
    permissions: ["client.profile_refresh.review"],
    capabilities: ["clients:profile-refresh:review"],
    constraints: ["maker_checker"],
  },
  // Decision 2026-12-12: loan officers, branch managers and admins request identity
  // corrections; only an admin (clients.pii.override) who is not the requester approves.
  "clients.identity_change.request": {
    description: "Request a correction of a client's National ID, phone or KRA PIN",
    roles: ["admin", "operations_manager", "loan_officer"],
    permissions: ["client.identity_change.request"],
    capabilities: ["clients:identity-change:request"],
    constraints: ["maker_checker"],
  },
  "clients.pii.override": {
    description: "Override locked client PII fields on approved admin actions",
    roles: ["admin"],
    permissions: ["client.pii.override"],
    capabilities: ["clients:pii:override"],
  },
  "loans.create": {
    description: "Submit a new loan application",
    roles: ["admin", "loan_officer"],
    permissions: ["loan.create"],
    capabilities: ["loans:create"],
  },
  "users.create": {
    description: "Create platform users",
    roles: ["admin", "it"],
    permissions: ["user.create"],
    capabilities: ["users:create"],
  },
  "users.profile.update": {
    description: "Update user profile and assignment",
    roles: ["admin", "it"],
    permissions: ["user.profile.update"],
    capabilities: ["users:update"],
  },
  "users.role.assign": {
    description: "Allocate roles and hierarchy assignment to users",
    roles: ["admin", "it"],
    permissions: ["user.role.assign"],
    capabilities: ["users:role:assign"],
  },
  "users.permission.manage": {
    description: "Grant and revoke custom user permissions",
    roles: ["admin", "it"],
    permissions: ["user.permission.manage"],
    capabilities: ["users:permission:manage"],
  },
  // Role audit 2026-12-12: IT holds audit.view and reviews logs (decision 2026-12-12).
  "audit.logs.read": {
    description: "Read audit logs",
    roles: ["admin", "it"],
    permissions: ["audit.view"],
  },
  "audit.trail.read": {
    description: "Read system audit trail",
    roles: ["admin", "ceo", "operations_manager", "it"],
    permissions: ["audit.view"],
  },
  // Business decision 2026-12-12: loans are approved (and declined) by branch
  // managers, admins and investors. Maker-checker: nobody approves their own loan.
  "loan.approve.standard": {
    description: "Approve standard pending loans",
    roles: ["admin", "operations_manager", "investor"],
    permissions: ["loan.approve"],
    constraints: ["maker_checker"],
  },
  "loan.pending_approval.view": {
    description: "View the pending loan approval queue (read-only; approving is loan.approve.standard)",
    roles: ["admin", "operations_manager", "finance", "area_manager", "investor"],
    permissions: [],
    constraints: [],
  },
  "loan.reject.standard": {
    description: "Reject standard pending loans",
    roles: ["admin", "operations_manager", "investor"],
    permissions: ["loan.reject"],
    constraints: ["maker_checker"],
  },
  "loan.approval_request.review": {
    description: "Review queued high-risk loan lifecycle requests",
    roles: ["admin", "finance", "operations_manager", "area_manager"],
    permissions: ["loan.approve"],
    constraints: ["maker_checker"],
  },
  "loan.lifecycle.write_off": {
    description: "Write off a loan",
    roles: ["admin", "finance"],
    permissions: ["loan.write_off"],
    constraints: ["high_impact_action", "branch_scope"],
  },
  "loan.lifecycle.restructure": {
    description: "Restructure a loan",
    roles: ["admin", "finance", "operations_manager"],
    permissions: ["loan.restructure"],
    constraints: ["high_impact_action", "branch_scope"],
  },
  "loan.lifecycle.top_up": {
    description: "Top up a loan",
    roles: ["admin", "finance", "operations_manager"],
    permissions: ["loan.top_up"],
    constraints: ["high_impact_action", "branch_scope"],
  },
  "loan.lifecycle.refinance": {
    description: "Refinance a loan",
    roles: ["admin", "finance", "operations_manager"],
    permissions: ["loan.refinance"],
    constraints: ["high_impact_action", "branch_scope"],
  },
  "loan.lifecycle.extend_term": {
    description: "Extend a loan term",
    roles: ["admin", "finance", "operations_manager"],
    permissions: ["loan.term_extension"],
    constraints: ["high_impact_action", "branch_scope"],
  },
  // Business decision 2026-12-12: admins, area managers and investors set the
  // tenant-wide maximum loan amount branch managers may approve.
  "loan.approval_limit.manage": {
    description: "Set the branch manager loan approval limit",
    roles: ["admin", "area_manager", "investor"],
    permissions: ["loan.approval_limit.manage"],
    constraints: ["high_impact_action"],
  },
  "loan.approval_limit.read": {
    description: "Read loan approval limits",
    roles: ["admin", "area_manager", "investor", "operations_manager"],
    permissions: [],
  },
  // Business decision 2026-12-12: repayment reversals are requested and approved
  // by finance users (two different people; neither may have recorded the repayment).
  "repayment.reversal.request": {
    description: "Request reversal of a repayment",
    roles: ["finance"],
    permissions: ["repayment.reverse"],
    constraints: ["maker_checker", "high_impact_action"],
  },
  "repayment.reversal.review": {
    description: "Approve or reject a pending repayment reversal",
    roles: ["finance"],
    permissions: ["repayment.reverse"],
    constraints: ["maker_checker", "high_impact_action"],
  },
  "reports.gl.legacy_redirect": {
    description: "Access deprecated GL redirect endpoints that point to reports module",
    roles: ["admin", "ceo", "finance", "investor", "partner", "it", "operations_manager", "area_manager", "loan_officer", "cashier"],
    permissions: ["report.view"],
    capabilities: ["reports:view"],
  },
} as const satisfies Record<string, RbacPolicyDefinition>;

type RbacPolicyId = keyof typeof RBAC_POLICIES;

function getRbacPolicy(policyId: RbacPolicyId): RbacPolicyDefinition {
  return RBAC_POLICIES[policyId];
}

function getRbacPolicyIds(): RbacPolicyId[] {
  return Object.keys(RBAC_POLICIES) as RbacPolicyId[];
}

export type {
  RbacPolicyId,
  RbacPolicyDefinition,
};

export {
  RBAC_POLICIES,
  getRbacPolicy,
  getRbacPolicyIds,
};
