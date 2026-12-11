export default {
  id: "20261209_0026_recovery_officer_assignment",
  async up({ run }: { run: (sql: string, params?: unknown[]) => Promise<unknown> }) {
    try {
      await run("ALTER TABLE loans ADD COLUMN recovery_officer_id INTEGER REFERENCES users(id) ON DELETE SET NULL");
    } catch (error) {
      const message = String(error instanceof Error ? error.message : error || "").toLowerCase();
      if (!message.includes("duplicate column name")) {
        throw error;
      }
    }
    await run("CREATE INDEX IF NOT EXISTS idx_loans_tenant_recovery_officer_id ON loans(tenant_id, recovery_officer_id)");
    await run(`
      UPDATE loans
      SET recovery_officer_id = officer_id
      WHERE recovery_officer_id IS NULL
        AND officer_id IS NOT NULL
        AND branch_id IS NOT NULL
        AND status IN ('active', 'overdue', 'restructured')
        AND EXISTS (
          SELECT 1
          FROM users u
          WHERE u.id = loans.officer_id
            AND u.tenant_id = loans.tenant_id
            AND LOWER(u.role) = 'loan_officer'
            AND COALESCE(u.is_active, 1) = 1
            AND u.branch_id = loans.branch_id
        )
    `);
  },
  async down() {
    // Forward-only runtime migration; legacy loans remain unassigned.
  },
};
