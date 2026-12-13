-- Product security requirements are configurable for new applications.
-- Existing products and loans retain the legacy 1-guarantor/2-collateral policy.
ALTER TABLE loan_products
  ADD COLUMN IF NOT EXISTS minimum_guarantors INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS minimum_collaterals INTEGER NOT NULL DEFAULT 2;

ALTER TABLE loans
  ADD COLUMN IF NOT EXISTS required_guarantors_snapshot INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS required_collaterals_snapshot INTEGER NOT NULL DEFAULT 2;
