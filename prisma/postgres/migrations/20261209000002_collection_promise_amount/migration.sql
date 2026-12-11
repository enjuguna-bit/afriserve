-- Promise amounts are optional for historical actions; new promise_to_pay actions require one.
ALTER TABLE collection_actions
  ADD COLUMN IF NOT EXISTS promise_amount DECIMAL(14, 2);
