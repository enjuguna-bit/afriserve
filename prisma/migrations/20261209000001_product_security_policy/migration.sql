ALTER TABLE loan_products
  ADD COLUMN minimum_guarantors INTEGER NOT NULL DEFAULT 1;

ALTER TABLE loan_products
  ADD COLUMN minimum_collaterals INTEGER NOT NULL DEFAULT 2;

ALTER TABLE loans
  ADD COLUMN required_guarantors_snapshot INTEGER NOT NULL DEFAULT 1;

ALTER TABLE loans
  ADD COLUMN required_collaterals_snapshot INTEGER NOT NULL DEFAULT 2;
