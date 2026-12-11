ALTER TABLE loans
  ADD COLUMN IF NOT EXISTS recovery_officer_id INTEGER;

CREATE INDEX IF NOT EXISTS idx_loans_tenant_recovery_officer_id
  ON loans(tenant_id, recovery_officer_id);

UPDATE loans l
SET recovery_officer_id = l.officer_id
FROM users u
WHERE l.recovery_officer_id IS NULL
  AND l.officer_id = u.id
  AND l.tenant_id = u.tenant_id
  AND l.branch_id IS NOT NULL
  AND l.branch_id = u.branch_id
  AND l.status IN ('active', 'overdue', 'restructured')
  AND LOWER(u.role) = 'loan_officer'
  AND COALESCE(u.is_active, 1) = 1;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'loans_recovery_officer_id_fkey'
      AND conrelid = 'loans'::regclass
  ) THEN
    ALTER TABLE loans
      ADD CONSTRAINT loans_recovery_officer_id_fkey
      FOREIGN KEY (recovery_officer_id) REFERENCES users(id)
      ON DELETE SET NULL ON UPDATE CASCADE;
  END IF;
END $$;
