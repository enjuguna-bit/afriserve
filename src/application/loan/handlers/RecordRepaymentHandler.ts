import type { ILoanRepository, LoanTransactionExecutor } from "../../../domain/loan/repositories/ILoanRepository.js";
import type { IEventBus } from "../../../infrastructure/events/IEventBus.js";
import type { RecordRepaymentCommand } from "../commands/LoanCommands.js";
import { LoanId } from "../../../domain/loan/value-objects/LoanId.js";
import { Money } from "../../../domain/shared/value-objects/Money.js";

export interface RecordRepaymentResult {
  loanId: number;
  remainingBalance: number;
  isFullyRepaid: boolean;
}

/**
 * Command handler: RecordRepayment
 *
 * Loads the Loan aggregate, calls recordRepayment(), persists, and publishes
 * events (RepaymentRecorded + LoanFullyRepaid when applicable).
 */
export class RecordRepaymentHandler {
  constructor(
    private readonly loanRepository: ILoanRepository,
    private readonly eventBus: IEventBus,
    private readonly executeTransaction: LoanTransactionExecutor,
  ) {}

  async handle(command: RecordRepaymentCommand): Promise<RecordRepaymentResult> {
    const committed = await this.executeTransaction(async (transaction) => {
      const loan = await this.loanRepository.findById(LoanId.fromNumber(command.loanId), transaction);
      if (!loan) {
        throw new Error(`Loan ${command.loanId} not found`);
      }

      loan.recordRepayment({
        amount: Money.fromNumber(command.amount),
        recordedByUserId: command.recordedByUserId,
        externalReference: command.externalReference ?? null,
        occurredAt: command.occurredAt,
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
      remainingBalance: committed.loan.balance.amount,
      isFullyRepaid: committed.loan.isFullyRepaid(),
    };
  }
}
