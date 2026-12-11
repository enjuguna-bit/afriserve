export default {
  id: "20261209_0023_product_security_policy",
  async up({ run }: { run: (sql: string, params?: unknown[]) => Promise<unknown> }) {
    async function addColumn(sql: string) {
      try {
        await run(sql);
      } catch (error) {
        const message = String(error instanceof Error ? error.message : error || "").toLowerCase();
        if (!message.includes("duplicate column name")) {
          throw error;
        }
      }
    }

    // Defaults preserve the existing global requirements for old products and loans.
    await addColumn(
      "ALTER TABLE loan_products ADD COLUMN minimum_guarantors INTEGER NOT NULL DEFAULT 1",
    );
    await addColumn(
      "ALTER TABLE loan_products ADD COLUMN minimum_collaterals INTEGER NOT NULL DEFAULT 2",
    );
    await addColumn(
      "ALTER TABLE loans ADD COLUMN required_guarantors_snapshot INTEGER NOT NULL DEFAULT 1",
    );
    await addColumn(
      "ALTER TABLE loans ADD COLUMN required_collaterals_snapshot INTEGER NOT NULL DEFAULT 2",
    );
  },
  async down() {
    // Forward-only runtime migration for SQLite compatibility mode.
  },
};
