export default {
  id: "20261209_0024_collection_promise_amount",
  async up({ run }: { run: (sql: string, params?: unknown[]) => Promise<unknown> }) {
    try {
      await run("ALTER TABLE collection_actions ADD COLUMN promise_amount DECIMAL(14, 2)");
    } catch (error) {
      const message = String(error instanceof Error ? error.message : error || "").toLowerCase();
      if (!message.includes("duplicate column name")) {
        throw error;
      }
    }
  },
  async down() {
    // Forward-only runtime migration for SQLite compatibility mode.
  },
};
