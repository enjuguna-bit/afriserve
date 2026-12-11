export type RoleId =
  | "admin"
  | "ceo"
  | "finance"
  | "investor"
  | "partner"
  | "operations_manager"
  | "it"
  | "area_manager"
  | "loan_officer"
  | "cashier";

export type BranchAssignmentRule = "prohibited" | "optional_multiple" | "required_single" | "required_multiple";

export interface RoleDefinition {
  label: string;
  description: string;
  scopePriority: number;
  scopeRule?: string;
  branchAssignment: BranchAssignmentRule;
  capabilities: string[];
}

export type RoleCatalog = Record<RoleId, RoleDefinition>;
export type RoleAliasMap = Record<string, RoleId>;
