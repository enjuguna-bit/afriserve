DROP TRIGGER IF EXISTS trg_collection_action_type_insert;
DROP TRIGGER IF EXISTS trg_collection_action_type_update;

CREATE TRIGGER trg_collection_action_type_insert
BEFORE INSERT ON collection_actions
FOR EACH ROW
WHEN NEW.action_type NOT IN ('contact_attempt', 'field_visit', 'demand_notice', 'promise_to_pay', 'note', 'status_change')
BEGIN
  SELECT RAISE(ABORT, 'Invalid collection action type');
END;

CREATE TRIGGER trg_collection_action_type_update
BEFORE UPDATE OF action_type ON collection_actions
FOR EACH ROW
WHEN NEW.action_type NOT IN ('contact_attempt', 'field_visit', 'demand_notice', 'promise_to_pay', 'note', 'status_change')
BEGIN
  SELECT RAISE(ABORT, 'Invalid collection action type');
END;
