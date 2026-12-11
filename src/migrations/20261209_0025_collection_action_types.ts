const createActionTypeInsertGuard = `
  CREATE TRIGGER trg_collection_action_type_insert
  BEFORE INSERT ON collection_actions
  FOR EACH ROW
  WHEN NEW.action_type NOT IN ('contact_attempt', 'field_visit', 'demand_notice', 'promise_to_pay', 'note', 'status_change')
  BEGIN
    SELECT RAISE(ABORT, 'Invalid collection action type');
  END
`;

const createActionTypeUpdateGuard = `
  CREATE TRIGGER trg_collection_action_type_update
  BEFORE UPDATE OF action_type ON collection_actions
  FOR EACH ROW
  WHEN NEW.action_type NOT IN ('contact_attempt', 'field_visit', 'demand_notice', 'promise_to_pay', 'note', 'status_change')
  BEGIN
    SELECT RAISE(ABORT, 'Invalid collection action type');
  END
`;

export default {
  id: "20261209_0025_collection_action_types",
  async up({ run }: { run: (sql: string, params?: unknown[]) => Promise<unknown> }) {
    await run("DROP TRIGGER IF EXISTS trg_collection_action_type_insert");
    await run("DROP TRIGGER IF EXISTS trg_collection_action_type_update");
    await run(createActionTypeInsertGuard);
    await run(createActionTypeUpdateGuard);
  },
  async down() {
    // Forward-only runtime migration; historical collection actions stay unchanged.
  },
};
