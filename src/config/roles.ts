import type { RoleAliasMap, RoleCatalog, RoleDefinition, RoleId } from "../types/roles.js";

const roleCatalog = {
  admin: {
    label: "Administrator",
    description: "Full system access including security and user administration.",
    scopePriority: 3,
    branchAssignment: "prohibited",
    capabilities: [
      "users:create",
      "users:view",
      "users:update",
      "users:role:assign",
      "users:activate",
      "users:deactivate",
      "users:unlock",
      "users:session:revoke",
      "branches:manage",
      "hierarchy:manage",
      "reports:view",
      "loans:manage",
      "collections:manage",
    ],
  },
  ceo: {
    label: "CEO",
    description: "Executive oversight for portfolio health, performance, and governance.",
    scopePriority: 3,
    branchAssignment: "prohibited",
    capabilities: [
      "clients:view",
      "loans:view",
      "collections:view",
      "reports:view",
    ],
  },
  finance: {
    label: "Finance",
    description: "Financial operations, reconciliations, and repayment processing support.",
    scopePriority: 3,
    branchAssignment: "prohibited",
    capabilities: [
      "loans:view",
      "repayments:create",
      "collections:view",
      "reports:view",
    ],
  },
  investor: {
    label: "Investor",
    description: "Portfolio visibility for investment oversight and performance tracking.",
    scopePriority: 2,
    scopeRule: "Tenant-wide portfolio visibility, optionally limited to selected active branches.",
    branchAssignment: "optional_multiple",
    capabilities: [
      "reports:view",
    ],
  },
  partner: {
    label: "Partner",
    description: "External partner visibility for monitored program performance.",
    scopePriority: 2,
    scopeRule: "Assign one or more active branches. Assignments can be updated over time.",
    branchAssignment: "required_multiple",
    capabilities: [
      "reports:view",
    ],
  },
  operations_manager: {
    label: "Branch Manager",
    description: "Branch operations leadership for approval oversight, portfolio monitoring, and collections execution.",
    scopePriority: 1,
    scopeRule: "Must be assigned to exactly one active branch.",
    branchAssignment: "required_single",
    capabilities: [
      "clients:view",
      "loans:view",
      "collections:view",
      "collections:manage",
      "reports:view",
      "reports:view:branch",
    ],
  },
  it: {
    label: "IT",
    description: "Technical support and operational visibility for system maintenance.",
    scopePriority: 3,
    branchAssignment: "prohibited",
    capabilities: [
      "users:create",
      "users:view",
      "users:update",
      "users:role:assign",
      "users:activate",
      "users:deactivate",
      "users:unlock",
      "users:session:revoke",
      "clients:view",
      "loans:view",
      "collections:view",
      "reports:view",
    ],
  },
  area_manager: {
    label: "Area Manager",
    description: "Regional oversight of assigned branches for portfolio quality and collection activity.",
    scopePriority: 2,
    scopeRule: "Assign one region and one or more active branches in that region.",
    branchAssignment: "required_multiple",
    capabilities: [
      "clients:view",
      "loans:view",
      "collections:view",
      "collections:manage",
      "reports:view",
      "reports:view:region",
    ],
  },
  loan_officer: {
    label: "Loan Officer",
    description: "Client onboarding, loan origination, and collections operations.",
    scopePriority: 1,
    scopeRule: "Must be assigned to exactly one active branch.",
    branchAssignment: "required_single",
    capabilities: [
      "clients:create",
      "clients:view",
      "loans:create",
      "loans:view",
      "repayments:create",
      "collections:view",
      "collections:manage",
      "reports:view",
      "reports:view:branch",
    ],
  },
  cashier: {
    label: "Cashier",
    description: "Repayment posting and collection support visibility.",
    scopePriority: 1,
    scopeRule: "Must be assigned to exactly one active branch.",
    branchAssignment: "required_single",
    capabilities: [
      "clients:view",
      "loans:view",
      "repayments:create",
      "collections:view",
      "collections:manage",
      "reports:view",
    ],
  },
} satisfies RoleCatalog;

const roleAliases: RoleAliasMap = {
  investor: "investor",
  investors: "investor",
  partner: "partner",
  partners: "partner",
  branch_manager: "operations_manager",
  branch_managers: "operations_manager",
  operation_manager: "operations_manager",
  operations_manager: "operations_manager",
  operations_managers: "operations_manager",
  area_manager: "area_manager",
  area_managers: "area_manager",
  loan_officer: "loan_officer",
  loan_officers: "loan_officer",
};

/**
 * @param {unknown} role
 * @returns {unknown}
 */
function normalizeRoleInput(role: unknown): unknown {
  if (typeof role !== "string") {
    return role;
  }

  const normalized = role
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");

  if (!normalized) {
    return normalized;
  }

  return roleAliases[normalized] || normalized;
}

/**
 * @returns {RoleId[]}
 */
function getAllowedRoles(): RoleId[] {
  return Object.keys(roleCatalog) as RoleId[];
}

/**
 * @param {unknown} role
 * @returns {boolean}
 */
function isValidRole(role: unknown): boolean {
  const normalizedRole = normalizeRoleInput(role);
  return typeof normalizedRole === "string" && getAllowedRoles().includes(normalizedRole as RoleId);
}

/**
 * @returns {RoleCatalog}
 */
function getRoleCatalog(): RoleCatalog {
  return roleCatalog;
}

/**
 * @param {unknown} role
 * @returns {RoleDefinition["branchAssignment"]}
 */
function getBranchAssignmentRule(role: unknown): RoleDefinition["branchAssignment"] {
  const normalizedRole = normalizeRoleInput(role);
  if (typeof normalizedRole !== "string" || !Object.prototype.hasOwnProperty.call(roleCatalog, normalizedRole)) {
    return "prohibited";
  }
  return roleCatalog[normalizedRole as RoleId].branchAssignment;
}

export {
  getAllowedRoles,
  isValidRole,
  getRoleCatalog,
  getBranchAssignmentRule,
  normalizeRoleInput,
};
