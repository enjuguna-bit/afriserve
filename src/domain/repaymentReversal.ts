/**
 * Reversed repayments (audit 2026-12-12) keep their original repayments row and
 * gain a repayment_reversals row. Every collection, income and portfolio figure
 * must exclude them; statements and repayment lists show them flagged instead.
 */
export function notReversedRepaymentSql(repaymentAlias = "r"): string {
  return `NOT EXISTS (SELECT 1 FROM repayment_reversals rr_x WHERE rr_x.repayment_id = ${repaymentAlias}.id)`;
}

/** Columns that flag a reversed repayment in list views (null when not reversed). */
export function reversalColumnsSql(repaymentAlias = "r"): string {
  return `(SELECT rv_x.id FROM repayment_reversals rv_x WHERE rv_x.repayment_id = ${repaymentAlias}.id) AS reversal_id, `
    + `(SELECT rv_x.reversed_at FROM repayment_reversals rv_x WHERE rv_x.repayment_id = ${repaymentAlias}.id) AS reversed_at`;
}
