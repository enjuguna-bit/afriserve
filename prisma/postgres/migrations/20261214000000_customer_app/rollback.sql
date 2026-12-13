-- Rollback for 20261214000000_customer_app.
-- Refuses when either table holds records (customer accounts and loan requests are
-- part of the audit trail). Run as the table owner, then delete the row for this
-- migration from _prisma_migrations.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM "customer_loan_requests") OR EXISTS (SELECT 1 FROM "client_app_accounts") THEN
    RAISE EXCEPTION 'Refusing to roll back 20261214000000_customer_app: tables hold records';
  END IF;
END $$;

DROP TABLE IF EXISTS "customer_loan_requests";
DROP TABLE IF EXISTS "client_app_accounts";
