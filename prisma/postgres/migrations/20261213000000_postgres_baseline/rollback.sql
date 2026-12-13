-- Rollback for 20261213000000_postgres_baseline.
--
-- A baseline has no earlier state to return to: undoing it means removing every
-- object it created. This script only does that on a database that holds no
-- business data, and refuses otherwise. With data present, restore a backup
-- instead and redeploy the previous release (git tag pre-postgres-rebaseline-2026-12-13).

DO $$
DECLARE
  business_rows BIGINT;
BEGIN
  SELECT
    (SELECT COUNT(*) FROM clients)
    + (SELECT COUNT(*) FROM loans)
    + (SELECT COUNT(*) FROM repayments)
    + (SELECT COUNT(*) FROM transactions)
    + (SELECT COUNT(*) FROM gl_journals)
    + (SELECT COUNT(*) FROM capital_transactions)
  INTO business_rows;

  IF business_rows > 0 THEN
    RAISE EXCEPTION 'Refusing to roll back the Postgres baseline: % business rows exist (clients, loans, repayments, transactions, journals, capital). Restore a backup instead.', business_rows;
  END IF;
END $$;

DROP SCHEMA public CASCADE;
CREATE SCHEMA public;
