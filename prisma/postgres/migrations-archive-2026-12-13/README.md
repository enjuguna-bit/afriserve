# Archived Postgres migrations (before 2026-12-13)

These are the original Postgres migrations, kept unchanged for reference. They
are **not run**. Several contain SQLite SQL (`AUTOINCREMENT`, `datetime('now')`,
SQLite table rebuilds, `RAISE(ABORT)` triggers), so this history could not be
applied to a fresh Postgres database.

They were replaced by `../migrations/20261213000000_postgres_baseline`, which is
the schema generated from `schema.prisma` plus every statement from these files
that Postgres accepts, replayed in order (row-level security, check
constraints, seed rows). See `docs/audit/2026-12-13-postgres-baseline.md`.
