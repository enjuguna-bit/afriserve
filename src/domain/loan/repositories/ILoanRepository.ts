import type { Loan } from "../entities/Loan.js";
import type { LoanId } from "../value-objects/LoanId.js";
import type { PersistenceTransaction } from "../../shared/transactions/PersistenceTransaction.js";

export type LoanTransactionExecutor = <T = unknown>(
  callback: (tx: PersistenceTransaction) => Promise<T> | T,
) => Promise<T>;

/**
 * Port: persistence contract for the Loan aggregate.
 * Implementations live in the infrastructure layer.
 */
export interface ILoanRepository {
  /** Persist a new or updated loan aggregate, optionally in a caller-owned transaction. */
  save(loan: Loan, transaction?: PersistenceTransaction): Promise<void>;

  /** Find by primary key. Returns null if not found. */
  findById(id: LoanId, transaction?: PersistenceTransaction): Promise<Loan | null>;

  /** True if any loan row exists for this ID. */
  exists(id: LoanId): Promise<boolean>;

  /** All loans for a client, newest first. */
  findByClientId(clientId: number): Promise<Loan[]>;

  /** All loans in a branch, paginated. */
  findByBranchId(branchId: number, limit: number, offset: number): Promise<Loan[]>;

  /** Count active loans for a client. */
  countActiveLoansByClientId(clientId: number): Promise<number>;
}
