import type { ILoanRepository, LoanTransactionExecutor } from "../../../domain/loan/repositories/ILoanRepository.js";
import type { IEventBus } from "../../../infrastructure/events/IEventBus.js";
import type { DisburseLoanCommand } from "../commands/LoanCommands.js";
import { LoanId } from "../../../domain/loan/value-objects/LoanId.js";

export interface DisburseLoanResult {
  loanId: number;
  disbursedAt: string;
  externalReference: string | null;
}

/**
 * Command handler: DisburseLoan
 *
 * Loads the Loan aggregate, calls disburse(), persists, and publishes events.
 * Mobile money and GL side-effects are handled by event subscribers
 * (see LoanDisbursementSaga) so this handler stays lean.
 */
export class DisburseLoanHandler {
  constructor(
    private readonly loanRepository: ILoanRepository,
    private readonly eventBus: IEventBus,
    private readonly executeTransaction: LoanTransactionExecutor,
  ) {}

  async handle(command: DisburseLoanCommand): Promise<DisburseLoanResult> {
    const committed = await this.executeTransaction(async (transaction) => {
      const loan = await this.loanRepository.findById(LoanId.fromNumber(command.loanId), transaction);
      if (!loan) {
        throw new Error(`Loan ${command.loanId} not found`);
      }

      loan.disburse({
        disbursedByUserId: command.disbursedByUserId,
        disbursedAt: command.disbursedAt,
        disbursementNote: command.disbursementNote ?? null,
        externalReference: command.externalReference ?? null,
      });

      const events = loan.getUncommittedEvents();
      await this.loanRepository.save(loan, transaction);
      await this.eventBus.persistAll(events, transaction);
      return { loan, events };
    });

    await this.eventBus.dispatchAll(committed.events);
    committed.loan.clearEvents();
    return {
      loanId: committed.loan.id.value,
      disbursedAt: committed.loan.disbursedAt!.toISOString(),
      externalReference: command.externalReference ?? null,
    };
  }
}
