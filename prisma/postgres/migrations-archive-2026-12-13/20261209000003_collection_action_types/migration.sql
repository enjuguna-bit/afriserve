DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'collection_actions_action_type_check'
      AND conrelid = 'collection_actions'::regclass
  ) THEN
    ALTER TABLE collection_actions
      ADD CONSTRAINT collection_actions_action_type_check
      CHECK (action_type IN ('contact_attempt', 'field_visit', 'demand_notice', 'promise_to_pay', 'note', 'status_change'))
      NOT VALID;
  END IF;
END $$;
